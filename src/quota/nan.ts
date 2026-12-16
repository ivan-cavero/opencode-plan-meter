import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clampPct, failed, isoDate, num, ok, type CollectOptions, type NanAccountOption } from "./types.ts";
import type { UsageAccount, UsageBalance, UsageWindow } from "../../rpc.ts";

/**
 * NaN Builders allowance, one card per API key (see docs/nan.md).
 *
 * NaN serves open models on a shared cluster behind an OpenAI-compatible API. A member key carries a
 * credit allowance per billing period (14,000 credits on Inference, 40,000 on Premium), and
 * `GET /v1/usage` always reports the current period whatever window is asked for, so one
 * parameterless read is all a card needs: allowance, used, remaining, pack credits and per-model
 * usage. The key never leaves this module; only parsed numbers and labels are returned.
 */

const DEFAULT_API_BASE = "https://api.nan.builders/v1";
const DEFAULT_ENV = "NAN_API_KEY";

/** After a 429 the usage endpoint is left alone for that key until this instant, per account. */
const blockedUntil = new Map<string, number>();

/** Expands a leading ~ so configs can say "~/.plan-meter/nan-work.key". */
const expandHome = (value: string | undefined): string | undefined =>
  value && (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) ? join(homedir(), value.slice(1)) : value;

const fmtCredits = (value: number): string =>
  value.toLocaleString("en-US", { maximumFractionDigits: 1 });

const apiBaseFor = (account: NanAccountOption, options: CollectOptions): string =>
  (account.apiBase ?? options.nanApiBase ?? process.env.NAN_API_BASE ?? DEFAULT_API_BASE).replace(/\/+$/, "");

type KeyResult = { key: string } | { error: string };

/**
 * Where an account's key comes from, in order: the named environment variable, the key file, then
 * NAN_API_KEY for an account that names neither. There is deliberately no inline-key option: putting
 * a live member key in opencode.json would leave it in a world-readable config file.
 */
const keyFor = (account: NanAccountOption): KeyResult => {
  if (account.apiKeyEnv) {
    const fromEnv = process.env[account.apiKeyEnv];
    return fromEnv
      ? { key: fromEnv }
      : { error: "Environment variable " + account.apiKeyEnv + " is not set in the OpenCode server process." };
  }
  if (account.keyFile) {
    const path = expandHome(account.keyFile) ?? account.keyFile;
    if (!existsSync(path)) return { error: "NaN key file not found: " + path + ". Point keyFile at the file holding this account's key." };
    try {
      const key = readFileSync(path, "utf8").trim();
      return key ? { key } : { error: "NaN key file is empty: " + path + "." };
    } catch {
      return { error: "Could not read the NaN key file: " + path + "." };
    }
  }
  const fromEnv = process.env[DEFAULT_ENV];
  return fromEnv
    ? { key: fromEnv }
    : { error: "No NaN API key. Set " + DEFAULT_ENV + " in the server environment, or add a nanAccounts entry with apiKeyEnv or keyFile (see docs/nan.md)." };
};

/**
 * Turns a /usage body into the card's window, balance and labels. Exported so the parse can be
 * tested without a network or a credential: the parse is the part a vendor changing its shape
 * would break. An account with no subscription allowance (credit packs only) gets a balance and
 * no window, because there is no allowance to take a percentage of.
 */
export function parseNanUsage(body: Record<string, any>): {
  window?: UsageWindow;
  balance?: UsageBalance;
  planLabel?: string;
  note?: string;
  periodEnd?: string;
} {
  const credits = (body?.credits ?? {}) as Record<string, any>;
  const allowance = num(credits?.allowance);
  const used = num(credits?.used);
  const remaining = num(credits?.remaining);
  const pack = num(credits?.pack_credits) ?? 0;
  const periodEnd = isoDate(credits?.period_end);
  const periodStart = isoDate(credits?.period_start);

  const notes: string[] = [];
  if (credits?.frozen === true) notes.push("NaN reports this key as frozen");
  const reached = (Array.isArray(credits?.model_limits) ? (credits.model_limits as Array<Record<string, any>>) : [])
    .filter((entry) => entry?.limit_reached === true)
    .map((entry) => String(entry?.model ?? ""))
    .filter((name) => name !== "");
  if (reached.length > 0) notes.push("Model limit reached: " + reached.join(", "));
  if (pack > 0 && allowance !== null && allowance > 0) notes.push("+" + fmtCredits(pack) + " pack credits too");

  let window: UsageWindow | undefined;
  if (allowance !== null && allowance > 0 && used !== null) {
    const span = periodStart && periodEnd ? Math.round((Date.parse(periodEnd) - Date.parse(periodStart)) / 1000) : undefined;
    window = {
      id: "billing_period",
      label: "Billing-period credits",
      shortLabel: "mo",
      usedPct: clampPct(used, allowance),
      ...(periodEnd ? { resetsAt: periodEnd } : {}),
      ...(span !== undefined && span > 0 ? { durationSeconds: span } : {}),
    };
  }

  let balance: UsageBalance | undefined;
  if (allowance !== null && allowance > 0) {
    balance = {
      available: remaining ?? Math.max(0, allowance - (used ?? 0)),
      unit: "credits" as const,
      limit: allowance,
    };
  } else if (pack > 0) {
    balance = { available: pack, unit: "credits" as const };
  }

  const planLabel =
    allowance === 14_000
      ? "Inference"
      : allowance === 40_000
        ? "Premium"
        : allowance !== null && allowance > 0
          ? "Credits plan"
          : pack > 0
            ? "Credit packs"
            : undefined;

  return {
    ...(window ? { window } : {}),
    ...(balance ? { balance } : {}),
    ...(planLabel ? { planLabel } : {}),
    ...(notes.length > 0 ? { note: notes.join("; ") } : {}),
    ...(periodEnd ? { periodEnd } : {}),
  };
}

async function readOne(account: NanAccountOption, multiple: boolean, options: CollectOptions): Promise<UsageAccount> {
  const id = account.id === "nan" ? "nan" : "nan-" + account.id;
  const label = account.label ?? (multiple ? "NaN · " + account.id : "NaN");

  const resolved = keyFor(account);
  if ("error" in resolved) return failed(id, "nan", label, resolved.error, { configured: false });

  const base = apiBaseFor(account, options);
  if (!base.startsWith("https://")) {
    return failed(id, "nan", label, "The NaN apiBase is not an https URL. Check the apiBase option.");
  }

  const blocked = blockedUntil.get(id) ?? 0;
  if (Date.now() < blocked) {
    const mins = Math.max(1, Math.ceil((blocked - Date.now()) / 60_000));
    return failed(id, "nan", label, "NaN rate-limited the usage read; trying again in about " + mins + " min.");
  }

  try {
    const response = await fetch(base + "/usage", {
      headers: {
        Authorization: "Bearer " + resolved.key,
        Accept: "application/json",
        "User-Agent": "opencode-usage-panel/1.0",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after"));
      blockedUntil.set(id, Date.now() + (Number.isFinite(wait) && wait > 0 ? Math.min(wait, 1800) : 300) * 1000);
    }
    if (!response.ok) {
      const note =
        response.status === 429
          ? "NaN rate-limited the usage read; trying again in a few minutes."
          : response.status === 401 || response.status === 403
            ? "NaN refused this API key. Generate a fresh member key at cloud.nan.builders and update this account's key file or environment variable."
            : response.status === 402
              ? "NaN reports no credits left for this key."
              : "NaN answered " + response.status + ".";
      return failed(id, "nan", label, note);
    }
    const body = (await response.json()) as Record<string, any>;
    const parsed = parseNanUsage(body);
    if (!parsed.window && !parsed.balance) {
      return failed(id, "nan", label, "NaN returned no billing-period credits.");
    }
    return ok({
      id,
      provider: "nan",
      label,
      planLabel: parsed.planLabel,
      windows: parsed.window ? [parsed.window] : [],
      balance: parsed.balance,
      note: parsed.note,
      periodEnd: parsed.periodEnd,
    });
  } catch (error) {
    return failed(id, "nan", label, "NaN usage read failed: " + (error as Error).message);
  }
}

/** One card per configured account; a single NAN_API_KEY account when none are configured. */
export async function readNan(options: CollectOptions): Promise<UsageAccount[]> {
  const configured =
    options.nanAccounts && options.nanAccounts.length > 0 ? options.nanAccounts : [{ id: "nan" }];
  // Ids key the cards and the last-good cache, so a repeated id would overwrite its twin.
  const accounts = configured.filter((account, index) => configured.findIndex((other) => other.id === account.id) === index);
  return Promise.all(accounts.map((account) => readOne(account, accounts.length > 1, options)));
}
