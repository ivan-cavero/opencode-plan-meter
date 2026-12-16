import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { failed, isoDate, num, ok, type CollectOptions } from "./types.ts";
import type { UsageAccount, UsageWindow } from "../../rpc.ts";

const HOME = homedir();
const ENDPOINT = "https://api.anthropic.com/api/oauth/usage";

/** After a 429 the endpoint is left alone until this time (Retry-After, else five minutes). */
let blockedUntil = 0;

interface Credentials {
  accessToken: string;
  expiresAt: number | null;
  subscription: string | null;
}

const configDirs = (options: CollectOptions): string[] => {
  if (options.anthropicConfigDir) return [options.anthropicConfigDir];
  const dirs = [join(HOME, ".claude")];
  const override = process.env.CLAUDE_CONFIG_DIR;
  if (override && override !== dirs[0]) dirs.push(override);
  return dirs;
};

/** Claude Code keeps the OAuth token in the config dir; the file name differs by version. */
function readCredentials(configDir: string): Credentials | null {
  for (const name of [".credentials.json", "credentials.json"]) {
    const path = join(configDir, name);
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
      const oauth = raw.claudeAiOauth ?? raw.oauth ?? raw;
      const accessToken = String(oauth?.accessToken ?? oauth?.access_token ?? "");
      if (!accessToken) continue;
      const expiresRaw = oauth?.expiresAt ?? oauth?.expires_at ?? null;
      const expiresAt =
        typeof expiresRaw === "number" ? expiresRaw : expiresRaw ? Date.parse(String(expiresRaw)) : null;
      const subscription = String(oauth?.subscriptionType ?? raw?.subscriptionType ?? "") || null;
      return {
        accessToken,
        expiresAt: Number.isFinite(expiresAt as number) ? (expiresAt as number) : null,
        subscription,
      };
    } catch {
      continue;
    }
  }
  return null;
}

const titleCase = (value: string | null): string | undefined => {
  if (!value) return undefined;
  return value.charAt(0).toUpperCase() + value.slice(1);
};

/** The plan name, from the account block Claude Code stores beside its credentials. */
function planLabel(configDir: string): string | undefined {
  for (const path of [join(configDir, ".claude.json"), join(HOME, ".claude.json")]) {
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
      const oauth = raw?.oauthAccount;
      if (!oauth) continue;
      const named = String(oauth?.planDisplayName ?? "");
      if (named) return named;
      const tier = String(oauth?.organizationRateLimitTier ?? oauth?.userRateLimitTier ?? "");
      if (tier.includes("max")) return "Claude Max";
      if (tier.includes("pro")) return "Claude Pro";
      if (tier.includes("team")) return "Claude Team";
    } catch {
      continue;
    }
  }
  return undefined;
}

const NAMED: Array<[string, string, string, number]> = [
  ["five_hour", "5-hour limit", "5h", 18_000],
  ["seven_day", "Weekly limit", "wk", 604_800],
  ["seven_day_opus", "Weekly · Opus", "wk", 604_800],
  ["seven_day_sonnet", "Weekly · Sonnet", "wk", 604_800],
];

/**
 * Turns the usage body into windows. Exported so the parse can be tested without a network or
 * a credential: the parse is the part a vendor changing its shape would break.
 */
export function parseAnthropicUsage(body: Record<string, any>): UsageWindow[] {
  const windows: UsageWindow[] = [];
  for (const [id, label, shortLabel, durationSeconds] of NAMED) {
    const entry = body?.[id] as { utilization?: unknown; resets_at?: unknown } | undefined;
    if (!entry || typeof entry.utilization !== "number") continue;
    windows.push({
      id,
      label,
      shortLabel,
      usedPct: Math.max(0, Math.min(entry.utilization, 100)),
      resetsAt: isoDate(entry.resets_at),
      durationSeconds,
    });
  }
  for (const limit of Array.isArray(body?.limits) ? (body.limits as Array<Record<string, any>>) : []) {
    if (limit?.kind !== "weekly_scoped" || typeof limit.percent !== "number") continue;
    const name = String(limit?.scope?.model?.display_name ?? limit?.scope?.surface?.display_name ?? "");
    if (!name) continue;
    const id = "weekly_" + name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    if (windows.some((window) => window.id === id)) continue;
    windows.push({
      id,
      label: "Weekly · " + name,
      shortLabel: "wk",
      usedPct: Math.max(0, Math.min(limit.percent, 100)),
      resetsAt: isoDate(limit.resets_at),
      durationSeconds: 604_800,
    });
  }
  return windows;
}

/** Extra-usage credits Anthropic reports in minor units, when the plan has them on. */
export function parseAnthropicCredits(body: Record<string, any>) {
  const usage = body?.extra_usage as Record<string, unknown> | undefined;
  if (!usage) return undefined;
  if (usage.is_enabled === false) return undefined;
  const spend = num(usage.spend ?? usage.used_credits);
  const limit = num(usage.monthly_limit ?? usage.limit);
  if (spend === null && limit === null) return undefined;
  const minor = (value: number | null) => (value === null ? undefined : value / 100);
  const usedUsd = minor(spend) ?? 0;
  const limitUsd = minor(limit);
  return {
    available: limitUsd !== undefined ? Math.max(0, limitUsd - usedUsd) : 0,
    unit: "usd" as const,
    ...(limitUsd !== undefined ? { limit: limitUsd } : {}),
  };
}

export async function readAnthropic(options: CollectOptions): Promise<UsageAccount> {
  const id = "anthropic";
  const label = "Claude";
  let credentials: Credentials | null = null;
  let dir = "";
  for (const candidate of configDirs(options)) {
    const found = readCredentials(candidate);
    if (found) {
      credentials = found;
      dir = candidate;
      break;
    }
  }
  if (!credentials) {
    return failed(id, "anthropic", label, "No Claude Code sign-in found in ~/.claude/.credentials.json.", { configured: false });
  }
  if (credentials.expiresAt !== null && credentials.expiresAt < Date.now()) {
    return failed(id, "anthropic", label, "The Claude OAuth token expired. Open Claude Code to refresh it, then reload.");
  }

  if (Date.now() < blockedUntil) {
    const mins = Math.max(1, Math.ceil((blockedUntil - Date.now()) / 60_000));
    return failed(id, "anthropic", label, "Anthropic rate-limited the read; trying again in about " + mins + " min.");
  }

  const read = (url: string) =>
    fetch(url, {
      headers: {
        Authorization: "Bearer " + credentials!.accessToken,
        "anthropic-beta": "oauth-2025-04-20",
        Accept: "application/json",
        "User-Agent": "opencode-usage-panel/1.0",
      },
      signal: AbortSignal.timeout(15_000),
    });

  try {
    // The fuller read also returns banked resets; skip_spend is the fallback when it is refused.
    let response = await read(ENDPOINT + "?cedar_ember=1");
    if (!response.ok && response.status !== 429) response = await read(ENDPOINT + "?cedar_ember=1&skip_spend=1");
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after"));
      blockedUntil = Date.now() + (Number.isFinite(wait) && wait > 0 ? Math.min(wait, 1800) : 300) * 1000;
    }
    if (!response.ok) {
      const note =
        response.status === 429
          ? "Anthropic rate-limited the usage read; trying again in a few minutes."
          : response.status === 401
            ? "Anthropic refused the saved token. Sign in to Claude Code again."
            : "Anthropic answered " + response.status + ".";
      return failed(id, "anthropic", label, note);
    }
    const body = (await response.json()) as Record<string, any>;
    const windows = parseAnthropicUsage(body);
    if (windows.length === 0) return failed(id, "anthropic", label, "Anthropic returned no usage windows.");
    return ok({
      id,
      provider: "anthropic",
      label,
      planLabel: planLabel(dir) ?? titleCase(credentials!.subscription),
      windows,
      balance: parseAnthropicCredits(body),
    });
  } catch (error) {
    return failed(id, "anthropic", label, "Claude usage read failed: " + (error as Error).message);
  }
}
