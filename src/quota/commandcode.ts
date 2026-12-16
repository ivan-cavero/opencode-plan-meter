import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clampPct, failed, isoDate, num, ok, type CollectOptions, type CommandCodeAccountOption } from "./types.ts";
import type { UsageAccount, UsageBalance, UsageWindow } from "../../rpc.ts";

/**
 * Command Code (commandcode.ai) allowance, one card per account/API key (see docs/commandcode.md).
 *
 * The numbers come from Command Code's own billing surface, the same endpoints its CLI /usage view
 * reads: GET /alpha/whoami, /alpha/billing/credits, /alpha/billing/subscriptions and
 * /alpha/usage/summary, with the account's API key as a bearer token. The key never leaves this
 * module; only parsed numbers and labels are returned.
 */

const DEFAULT_API_BASE = "https://api.commandcode.ai";
const DEFAULT_ENV = "COMMAND_CODE_API_KEY";
const DEFAULT_AUTH_FILE = () => join(homedir(), ".commandcode", "auth.json");

/** After a 429 an account's reads are left alone until this instant, per account. */
const blockedUntil = new Map<string, number>();

/** Expands a leading ~ so configs can say "~/.commandcode/auth.json". */
const expandHome = (value: string | undefined): string | undefined =>
  value && (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) ? join(homedir(), value.slice(1)) : value;

/** Plan names the CLI prints, keyed by plan id prefix. */
const PLAN_NAMES: Record<string, string> = {
  "individual-go": "Go",
  "individual-go-v1": "Go",
  "individual-goat": "GOAT",
  "individual-pro": "Pro",
  "individual-pro-v1": "Pro",
  "individual-provider": "Provider",
  "individual-max": "Max",
  "individual-ultra": "Ultra",
  "teams-pro": "Teams Pro",
};

/** Fixed monthly credit caps per plan the CLI knows, used for the pool size only. */
const PLAN_CREDITS: Record<string, number> = {
  "individual-go": 10,
  "individual-go-v1": 10,
  "individual-goat": 70,
  "individual-pro": 30,
  "individual-pro-v1": 80,
  "individual-provider": 15,
  "individual-max": 150,
  "individual-ultra": 300,
  "teams-pro": 40,
};

const planKey = (planId: string): string => {
  const normalized = planId.trim().toLowerCase().replace(/_/g, "-");
  const known = Object.keys(PLAN_NAMES)
    .sort((a, b) => b.length - a.length)
    .find((id) => normalized.startsWith(id));
  return known ?? normalized;
};

const planLabelFor = (planId: string): string | undefined => {
  if (!planId.trim()) return undefined;
  const key = planKey(planId);
  if (PLAN_NAMES[key]) return PLAN_NAMES[key];
  const readable = key
    .replace(/^individual-/, "")
    .replace(/^team-/, "Team ")
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  return readable || undefined;
};

/** Command Code reset instants can be ISO strings, seconds or milliseconds; normalise to ISO. */
const toIsoInstant = (value: unknown): string | undefined => {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return new Date(value < 1e11 ? value * 1000 : value).toISOString();
  }
  if (typeof value === "string" && value.trim() !== "") {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return new Date(asNumber < 1e11 ? asNumber * 1000 : asNumber).toISOString();
    }
    return isoDate(value);
  }
  return undefined;
};

export type CommandCodeUsageInput = {
  readonly credits?: Record<string, any> | null;
  readonly subscription?: Record<string, any> | null;
  readonly summary?: Record<string, any> | null;
};

export type CommandCodeUsage = {
  readonly windows: UsageWindow[];
  readonly balance?: UsageBalance;
  readonly planLabel?: string;
  readonly periodEnd?: string;
};

const windowFrom = (
  id: string,
  label: string,
  shortLabel: string,
  durationSeconds: number,
  raw: unknown,
): UsageWindow | undefined => {
  if (!raw || typeof raw !== "object") return undefined;
  const entry = raw as Record<string, unknown>;
  const cap = num(entry.cap);
  const used = num(entry.used);
  if (cap === null || cap <= 0 || used === null) return undefined;
  const resetsAt = toIsoInstant(entry.resetAt);
  return {
    id,
    label,
    shortLabel,
    usedPct: clampPct(used, cap),
    durationSeconds,
    ...(resetsAt ? { resetsAt } : {}),
  };
};

/**
 * Turns the billing responses into windows, credits and labels. Exported so the parse can be tested
 * without a network or a credential: the parse is the part a vendor changing its shape would break.
 * Percentages come from the provider's own used/cap pairs; nothing is estimated from local tokens.
 */
export function parseCommandCodeUsage(input: CommandCodeUsageInput): CommandCodeUsage {
  const creditsBody = (input.credits ?? {}) as Record<string, any>;
  const credits = (creditsBody?.credits ?? {}) as Record<string, any>;
  const limits = (creditsBody?.windowLimits ?? {}) as Record<string, any>;
  const subscription = (input.subscription?.data ?? {}) as Record<string, any>;

  const windows: UsageWindow[] = [];
  const fiveHour = windowFrom("five_hour", "5-hour limit", "5h", 18_000, limits.fiveHour);
  if (fiveHour) windows.push(fiveHour);
  const weekly = windowFrom("weekly", "Weekly limit", "wk", 604_800, limits.weekly);
  if (weekly) windows.push(weekly);

  const monthly = num(credits.monthlyCredits);
  const purchased = num(credits.purchasedCredits);
  const free = num(credits.freeCredits);
  const hasCredits = monthly !== null || purchased !== null || free !== null;

  const planId = typeof subscription.planId === "string" ? subscription.planId : typeof credits.planId === "string" ? credits.planId : "";
  const planLabel = planLabelFor(planId);
  const periodEnd = toIsoInstant(subscription.currentPeriodEnd);
  const periodStartMs = Date.parse(String(subscription.currentPeriodStart ?? ""));
  const periodEndMs = Date.parse(String(subscription.currentPeriodEnd ?? ""));
  const periodSeconds =
    Number.isFinite(periodStartMs) && Number.isFinite(periodEndMs) && periodEndMs > periodStartMs
      ? Math.round((periodEndMs - periodStartMs) / 1000)
      : undefined;

  let balance: UsageBalance | undefined;
  if (hasCredits) {
    const monthlyLeft = Math.max(0, monthly ?? 0);
    const extraLeft = Math.max(0, purchased ?? 0) + Math.max(0, free ?? 0);
    const remaining = monthlyLeft + extraLeft;
    const cap = planId ? PLAN_CREDITS[planKey(planId)] : undefined;
    const periodSpend = num(input.summary?.totalCost);
    const pool =
      cap !== undefined
        ? Math.max(cap, monthlyLeft) + extraLeft
        : periodSpend !== null
          ? Math.max(0, periodSpend) + remaining
          : undefined;
    balance = {
      available: remaining,
      unit: "usd" as const,
      ...(pool !== undefined && pool > 0 ? { limit: pool } : {}),
    };
    if (pool !== undefined && pool > 0) {
      windows.push({
        id: "monthly",
        label: "Monthly credits",
        shortLabel: "mo",
        usedPct: clampPct(Math.max(0, pool - remaining), pool),
        ...(periodEnd ? { resetsAt: periodEnd } : {}),
        ...(periodSeconds !== undefined ? { durationSeconds: periodSeconds } : {}),
      });
    }
  }

  return {
    windows,
    ...(balance ? { balance } : {}),
    ...(planLabel ? { planLabel } : {}),
    ...(periodEnd ? { periodEnd } : {}),
  };
}

type KeyResult = { key: string } | { error: string };

const readAuthFile = (path: string): KeyResult => {
  if (!existsSync(path)) return { error: "Command Code auth file not found: " + path + "." };
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
    const key = typeof raw?.apiKey === "string" ? raw.apiKey.trim() : "";
    return key ? { key } : { error: "Command Code auth file holds no apiKey: " + path + "." };
  } catch {
    return { error: "Could not read the Command Code auth file: " + path + "." };
  }
};

/**
 * Where an account's key comes from. An explicit source (apiKeyEnv, keyFile, authFile) is used on
 * its own, so a missing file is reported instead of silently reading another account's sign-in.
 * With no source named, COMMAND_CODE_API_KEY is tried, then the CLI's ~/.commandcode/auth.json.
 * There is deliberately no inline-key option: a live key must not sit in opencode.json.
 */
const keyFor = (account: CommandCodeAccountOption): KeyResult => {
  if (account.apiKeyEnv) {
    const fromEnv = process.env[account.apiKeyEnv]?.trim();
    return fromEnv
      ? { key: fromEnv }
      : { error: "Environment variable " + account.apiKeyEnv + " is not set in the OpenCode server process." };
  }
  if (account.keyFile) {
    const path = expandHome(account.keyFile) ?? account.keyFile;
    if (!existsSync(path)) return { error: "Command Code key file not found: " + path + "." };
    try {
      const key = readFileSync(path, "utf8").trim();
      return key ? { key } : { error: "Command Code key file is empty: " + path + "." };
    } catch {
      return { error: "Could not read the Command Code key file: " + path + "." };
    }
  }
  if (account.authFile) {
    return readAuthFile(expandHome(account.authFile) ?? account.authFile);
  }
  const fromEnv = process.env[DEFAULT_ENV]?.trim();
  if (fromEnv) return { key: fromEnv };
  const auth = readAuthFile(DEFAULT_AUTH_FILE());
  if (!("error" in auth)) return auth;
  return {
    error:
      "No Command Code API key. Set " +
      DEFAULT_ENV +
      " in the server environment, sign in with the Command Code CLI (~/.commandcode/auth.json), or add a commandcodeAccounts entry with apiKeyEnv, keyFile or authFile (see docs/commandcode.md).",
  };
};

type JsonResponse = { ok: boolean; status: number; body: Record<string, any> | null };

async function fetchJson(path: string, key: string): Promise<JsonResponse> {
  try {
    const response = await fetch(DEFAULT_API_BASE + path, {
      headers: {
        Authorization: "Bearer " + key,
        Accept: "application/json",
        "User-Agent": "opencode-usage-panel/1.0",
      },
      signal: AbortSignal.timeout(15_000),
    });
    let body: Record<string, any> | null = null;
    try {
      const parsed = (await response.json()) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, any>;
      }
    } catch {
      body = null;
    }
    return { ok: response.ok, status: response.status, body };
  } catch (error) {
    return { ok: false, status: 0, body: { error: (error as Error).message } };
  }
}

const query = (params: Record<string, string | null | undefined>): string => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value) search.set(name, value);
  }
  const text = search.toString();
  return text ? "?" + text : "";
};

async function readOne(account: CommandCodeAccountOption, multiple: boolean): Promise<UsageAccount> {
  const id = account.id === "commandcode" ? "commandcode" : "commandcode-" + account.id;
  const label = account.label ?? (multiple ? "Command Code · " + account.id : "Command Code");

  const resolved = keyFor(account);
  if ("error" in resolved) return failed(id, "commandcode", label, resolved.error, { configured: false });

  const blocked = blockedUntil.get(id) ?? 0;
  if (Date.now() < blocked) {
    const mins = Math.max(1, Math.ceil((blocked - Date.now()) / 60_000));
    return failed(id, "commandcode", label, "Command Code rate-limited the usage read; trying again in about " + mins + " min.");
  }

  try {
    const whoami = await fetchJson("/alpha/whoami?limits=1", resolved.key);
    if (whoami.status === 401 || whoami.status === 403) {
      return failed(id, "commandcode", label, "Command Code refused this API key. Run cmd login again or update COMMAND_CODE_API_KEY.");
    }
    if (whoami.status === 429) {
      blockedUntil.set(id, Date.now() + 300_000);
      return failed(id, "commandcode", label, "Command Code rate-limited the usage read; trying again in a few minutes.");
    }
    const orgId = typeof whoami.body?.org?.id === "string" ? whoami.body.org.id : null;

    const credits = await fetchJson("/alpha/billing/credits" + query({ orgId }), resolved.key);
    if (credits.status === 401 || credits.status === 403) {
      return failed(id, "commandcode", label, "Command Code refused this API key. Run cmd login again or update COMMAND_CODE_API_KEY.");
    }
    if (credits.status === 429) {
      blockedUntil.set(id, Date.now() + 300_000);
      return failed(id, "commandcode", label, "Command Code rate-limited the usage read; trying again in a few minutes.");
    }
    if (!credits.ok || !credits.body) {
      const detail = credits.status > 0 ? "HTTP " + credits.status : String(credits.body?.error ?? "network error");
      return failed(id, "commandcode", label, "Command Code billing read failed: " + detail + ".");
    }

    const subscription = await fetchJson("/alpha/billing/subscriptions" + query({ orgId }), resolved.key);
    const periodStart =
      typeof subscription.body?.data?.currentPeriodStart === "string" ? subscription.body.data.currentPeriodStart : null;
    const summary = periodStart
      ? await fetchJson("/alpha/usage/summary" + query({ orgId, since: periodStart }), resolved.key)
      : { ok: false, status: 0, body: null };

    const parsed = parseCommandCodeUsage({
      credits: credits.body,
      subscription: subscription.ok ? subscription.body : null,
      summary: summary.ok ? summary.body : null,
    });
    if (parsed.windows.length === 0 && !parsed.balance) {
      return failed(id, "commandcode", label, "Command Code returned no billing windows or credits.");
    }

    return ok({
      id,
      provider: "commandcode",
      label,
      planLabel: parsed.planLabel,
      windows: parsed.windows,
      balance: parsed.balance,
      periodEnd: parsed.periodEnd,
    });
  } catch (error) {
    return failed(id, "commandcode", label, "Command Code usage read failed: " + (error as Error).message);
  }
}

/** One card per configured account; a single default account when none are configured. */
export async function readCommandCode(options: CollectOptions): Promise<UsageAccount[]> {
  const configured =
    options.commandcodeAccounts && options.commandcodeAccounts.length > 0
      ? options.commandcodeAccounts
      : [{ id: "commandcode" }];
  const accounts = configured.filter(
    (account, index) => configured.findIndex((other) => other.id === account.id) === index,
  );
  return Promise.all(accounts.map((account) => readOne(account, accounts.length > 1)));
}
