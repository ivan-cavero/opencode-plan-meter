import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { failed, isoDate, num, ok, type ChatgptAccountOption, type ChatgptCredential, type CollectOptions } from "./types.ts";
import type { UsageAccount, UsageBalance, UsageWindow } from "../../rpc.ts";

/**
 * ChatGPT (Codex) allowance (see docs/chatgpt.md).
 *
 * The numbers come from ChatGPT's own usage endpoint, the one its usage page reads, with the
 * OAuth access token of a ChatGPT sign-in. A credential is resolved server-side, in order:
 *   1. the server-supplied resolver (index.ts asks OpenCode for its active `openai` connection);
 *   2. Codex CLI's `auth.json` (`$CODEX_HOME` or `~/.codex`, tokens.access_token/account_id);
 *   3. OpenCode 1.x `auth.json` (the `openai` OAuth entry).
 * Access tokens are short-lived; like the Claude reader, this one never refreshes a token itself:
 * the owner (Codex CLI or OpenCode) refreshes it when it is used, and an expired token is reported.
 * With `chatgptAccounts` configured, each card resolves only its own account's source (see
 * resolveAccountCredentials). Only parsed numbers and labels leave this module.
 */

const ENDPOINT = "https://chatgpt.com/backend-api/wham/usage";

/** After a 429 an account's reads are left alone until its instant here (Retry-After, else five minutes). */
const blockedUntil = new Map<string, number>();

/** Expands a leading ~ so configs can say "~/.codex-work". */
const expandHome = (value: string | undefined): string | undefined =>
  value && (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) ? join(homedir(), value.slice(1)) : value;

type Resolved = { credential?: ChatgptCredential; apiKeyOnly?: boolean };

const normalizeExpires = (value: unknown): number | undefined => {
  const parsed = num(value);
  if (parsed === null || parsed <= 0) return undefined;
  // Stored expiries are milliseconds since the epoch, JWT `exp` is seconds.
  return parsed < 1e11 ? parsed * 1000 : parsed;
};

/** Claims of a JWT access token, decoded locally. Nothing is verified or sent anywhere. */
const jwtClaims = (token: string): Record<string, any> | null => {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, any>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
};

/** The ChatGPT account id some tokens carry in their auth claim, when the credential lacks one. */
export function accountIdFromJwt(token: string): string | undefined {
  const claims = jwtClaims(token);
  const auth = claims?.["https://api.openai.com/auth"] as Record<string, any> | undefined;
  const id = auth?.chatgpt_account_id ?? claims?.chatgpt_account_id ?? claims?.account_id;
  return typeof id === "string" && id !== "" ? id : undefined;
}

/** Fills in the account id and expiry from the token itself when the source did not state them. */
const withJwtDetails = (credential: ChatgptCredential): ChatgptCredential => {
  const accountId = credential.accountId ?? accountIdFromJwt(credential.accessToken);
  const expiresAt = credential.expiresAt ?? normalizeExpires(jwtClaims(credential.accessToken)?.exp);
  return {
    accessToken: credential.accessToken,
    ...(accountId ? { accountId } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  };
};

/** Codex CLI config dirs: the option, then $CODEX_HOME, then ~/.codex. */
const codexDirs = (options: CollectOptions): string[] => {
  if (options.codexConfigDir) return [options.codexConfigDir];
  const dirs: string[] = [];
  if (process.env.CODEX_HOME) dirs.push(process.env.CODEX_HOME);
  dirs.push(join(homedir(), ".codex"));
  return [...new Set(dirs)];
};

/** One auth.json file: a ChatGPT OAuth sign-in, or an API key (which has no subscription usage). */
function readAuthFile(path: string): Resolved {
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
    const tokens = (raw?.tokens ?? {}) as Record<string, any>;
    const accessToken = String(tokens?.access_token ?? tokens?.accessToken ?? raw?.access_token ?? "");
    if (!accessToken) {
      return { apiKeyOnly: Boolean(raw?.OPENAI_API_KEY ?? raw?.openai_api_key) };
    }
    const accountId =
      String(tokens?.account_id ?? tokens?.accountId ?? raw?.account_id ?? "") || undefined;
    return {
      credential: {
        accessToken,
        ...(accountId ? { accountId } : {}),
      },
    };
  } catch {
    return {};
  }
}

/** OpenCode 1.x data dir auth.json locations, the 2.x credential store is SQLite and reached via the resolver. */
const legacyAuthPaths = (): string[] => {
  const paths: string[] = [];
  if (process.env.XDG_DATA_HOME) paths.push(join(process.env.XDG_DATA_HOME, "opencode", "auth.json"));
  paths.push(join(homedir(), ".local", "share", "opencode", "auth.json"));
  paths.push(join(homedir(), ".config", "opencode", "auth.json"));
  return [...new Set(paths)];
};

function readLegacyAuth(): Resolved {
  for (const path of legacyAuthPaths()) {
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
      const entry = (raw?.openai ?? raw?.["openai-codex"]) as Record<string, any> | undefined;
      if (!entry || entry.type === "api") continue;
      const accessToken = String(entry.access ?? entry.access_token ?? "");
      if (!accessToken) continue;
      const accountId = String(entry.accountId ?? entry.account_id ?? "") || undefined;
      const expiresAt = normalizeExpires(entry.expires);
      return {
        credential: {
          accessToken,
          ...(accountId ? { accountId } : {}),
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        },
      };
    } catch {
      continue;
    }
  }
  return {};
}

type AccountResolved = Resolved & { missingPath?: string };

/**
 * One account's credential. An account with an explicit file source (authFile/codexDir) uses only that
 * file — a missing one is reported with its path instead of silently falling back to another account's
 * sign-in. `useOpencode` accounts ask the server for OpenCode's active connection first. A source-less
 * account (including the default single account) uses the chain: resolver, Codex dirs, OpenCode 1.x.
 */
async function resolveAccountCredentials(account: ChatgptAccountOption, options: CollectOptions): Promise<AccountResolved> {
  if (account.useOpencode && options.resolveChatgptCredential) {
    try {
      const credential = await options.resolveChatgptCredential();
      if (credential?.accessToken) return { credential: withJwtDetails(credential) };
    } catch {
      // Fall through to the file sources.
    }
  }
  const explicitPath = account.authFile
    ? (expandHome(account.authFile) ?? account.authFile)
    : account.codexDir
      ? join(expandHome(account.codexDir) ?? account.codexDir, "auth.json")
      : undefined;
  if (explicitPath) {
    const found = readAuthFile(explicitPath);
    if (found.credential) return { credential: withJwtDetails(found.credential) };
    return {
      ...(found.apiKeyOnly === true ? { apiKeyOnly: true } : {}),
      ...(existsSync(explicitPath) ? {} : { missingPath: explicitPath }),
    };
  }
  let apiKeyOnly = false;
  for (const dir of codexDirs(options)) {
    const found = readAuthFile(join(dir, "auth.json"));
    if (found.credential) return { credential: withJwtDetails(found.credential) };
    apiKeyOnly = apiKeyOnly || found.apiKeyOnly === true;
  }
  const legacy = readLegacyAuth();
  if (legacy.credential) return { credential: withJwtDetails(legacy.credential) };
  return { apiKeyOnly };
}

type WindowIdentity = { id: string; label: string; shortLabel: string; durationSeconds: number };

/**
 * A window is identified by its stated length, never by its position: ChatGPT reports the 5-hour
 * window first and the weekly second today, but a 30-day window (Free) or a missing 5-hour window
 * (Pro) must not mislabel a meter. `fallbackSeconds` is only for bodies that state no length.
 */
const identityFor = (seconds: number | null, fallbackSeconds: number): WindowIdentity => {
  const value = seconds ?? fallbackSeconds;
  if (value <= 21_600) return { id: "five_hour", label: "5-hour limit", shortLabel: "5h", durationSeconds: value };
  if (value >= 432_000 && value <= 691_200) return { id: "weekly", label: "Weekly limit", shortLabel: "wk", durationSeconds: value };
  if (value === 2_592_000) return { id: "monthly", label: "30-day limit", shortLabel: "mo", durationSeconds: value };
  const hours = Math.round(value / 3_600);
  return {
    id: "w" + value,
    label: hours >= 48 ? Math.round(value / 86_400) + "d window" : hours + "h window",
    shortLabel: "win",
    durationSeconds: value,
  };
};

/** `reset_at` is normally unix seconds; unix milliseconds and ISO strings are accepted too. */
const resetIso = (value: unknown): string | undefined => {
  const parsed = num(value);
  if (parsed !== null) {
    const at = new Date(parsed < 1e11 ? parsed * 1000 : parsed);
    return Number.isFinite(at.getTime()) ? at.toISOString() : undefined;
  }
  return isoDate(value);
};

const pushWindow = (
  windows: UsageWindow[],
  entry: Record<string, any> | undefined,
  fallbackSeconds: number,
  prefix: string,
  labelPrefix: string,
): void => {
  const used = num(entry?.used_percent);
  if (!entry || used === null) return;
  const base = identityFor(num(entry?.limit_window_seconds), fallbackSeconds);
  const id = prefix ? prefix + "_" + base.id : base.id;
  if (windows.some((window) => window.id === id)) return;
  windows.push({
    id,
    label: labelPrefix ? labelPrefix + " " + base.shortLabel : base.label,
    shortLabel: base.shortLabel,
    usedPct: Math.max(0, Math.min(used, 100)),
    resetsAt: resetIso(entry?.reset_at),
    durationSeconds: base.durationSeconds,
  });
};

const PLAN_LABELS: Record<string, string> = {
  free: "Free",
  plus: "Plus",
  pro: "Pro",
  prolite: "Prolite",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
};

const planLabelFor = (body: Record<string, any>): string | undefined => {
  const raw = String(body?.plan_type ?? "").trim();
  if (!raw) return undefined;
  return PLAN_LABELS[raw.toLowerCase()] ?? raw.charAt(0).toUpperCase() + raw.slice(1);
};

/**
 * Turns a usage body into windows, plan and credits. Exported so the parse can be tested without a
 * network or a credential: the parse is the part a vendor changing its shape would break.
 * The main rate limit carries the 5-hour and weekly windows; `additional_rate_limits` (per-model
 * buckets such as Codex Spark) and the separate code-review limit are kept as their own meters.
 */
export function parseChatgptUsage(body: Record<string, any>): {
  windows: UsageWindow[];
  planLabel?: string;
  balance?: UsageBalance;
  note?: string;
} {
  const windows: UsageWindow[] = [];
  const rateLimit = (body?.rate_limit ?? {}) as Record<string, any>;
  pushWindow(windows, rateLimit?.primary_window, 18_000, "", "");
  pushWindow(windows, rateLimit?.secondary_window, 604_800, "", "");

  for (const extra of Array.isArray(body?.additional_rate_limits) ? (body.additional_rate_limits as Array<Record<string, any>>) : []) {
    const name = String(extra?.limit_name ?? "").trim();
    if (!name) continue;
    const prefix = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (!prefix) continue;
    const extraLimit = (extra?.rate_limit ?? {}) as Record<string, any>;
    pushWindow(windows, extraLimit?.primary_window, 18_000, prefix, name);
    pushWindow(windows, extraLimit?.secondary_window, 604_800, prefix, name);
  }

  const review = (body?.code_review_rate_limit ?? {}) as Record<string, any>;
  for (const [entry, suffix] of [
    [review?.primary_window, ""],
    [review?.secondary_window, " weekly"],
  ] as Array<[Record<string, any> | undefined, string]>) {
    const used = num(entry?.used_percent);
    if (!entry || used === null) continue;
    const id = "code_review" + (suffix ? "_weekly" : "");
    if (windows.some((window) => window.id === id)) continue;
    windows.push({
      id,
      label: "Code review" + suffix,
      shortLabel: "rev",
      usedPct: Math.max(0, Math.min(used, 100)),
      resetsAt: resetIso(entry?.reset_at),
      durationSeconds: num(entry?.limit_window_seconds) ?? (suffix ? 604_800 : 18_000),
    });
  }

  const credits = (body?.credits ?? {}) as Record<string, any>;
  const balanceValue = num(credits?.balance);
  const balance: UsageBalance | undefined =
    credits?.has_credits === true && credits?.unlimited !== true && balanceValue !== null
      ? { available: balanceValue, unit: "usd" as const }
      : undefined;

  const notes: string[] = [];
  if (rateLimit?.limit_reached === true) notes.push("ChatGPT reports a limit reached");
  if (credits?.unlimited === true) notes.push("Credits: unlimited");

  const planLabel = planLabelFor(body);
  return {
    windows,
    ...(planLabel ? { planLabel } : {}),
    ...(balance ? { balance } : {}),
    ...(notes.length > 0 ? { note: notes.join("; ") } : {}),
  };
}

async function readOne(account: ChatgptAccountOption, multiple: boolean, options: CollectOptions): Promise<UsageAccount> {
  const id = account.id === "chatgpt" ? "chatgpt" : "chatgpt-" + account.id;
  const label = account.label ?? (multiple ? "ChatGPT · " + account.id : "ChatGPT");

  const resolved = await resolveAccountCredentials(account, options);
  if (resolved.missingPath) {
    return failed(
      id,
      "chatgpt",
      label,
      "ChatGPT auth file not found: " + resolved.missingPath + ". Run codex login for this account with CODEX_HOME set to its folder, or fix codexDir/authFile in chatgptAccounts (see docs/chatgpt.md).",
      { configured: false },
    );
  }
  if (!resolved.credential) {
    return failed(
      id,
      "chatgpt",
      label,
      resolved.apiKeyOnly === true
        ? "Codex is signed in with an OpenAI API key, which carries no ChatGPT subscription allowance. Sign in with ChatGPT instead (codex login), then reload."
        : "No ChatGPT sign-in found. Run the Codex CLI login once (codex login), or connect OpenAI in OpenCode with the legacy Codex login, then reload.",
      { configured: false },
    );
  }
  const credential = resolved.credential;
  if (credential.expiresAt !== undefined && credential.expiresAt < Date.now()) {
    return failed(id, "chatgpt", label, "The ChatGPT token expired. Run codex login to refresh it, or use ChatGPT in OpenCode once, then reload.");
  }

  const blocked = blockedUntil.get(id) ?? 0;
  if (Date.now() < blocked) {
    const mins = Math.max(1, Math.ceil((blocked - Date.now()) / 60_000));
    return failed(id, "chatgpt", label, "ChatGPT rate-limited the read; trying again in about " + mins + " min.");
  }

  const headers: Record<string, string> = {
    Authorization: "Bearer " + credential.accessToken,
    Accept: "application/json",
    Origin: "https://chatgpt.com",
    Referer: "https://chatgpt.com/",
    "User-Agent": "Mozilla/5.0",
    ...(credential.accountId ? { "ChatGPT-Account-Id": credential.accountId } : {}),
  };

  try {
    const response = await fetch(ENDPOINT, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after"));
      blockedUntil.set(id, Date.now() + (Number.isFinite(wait) && wait > 0 ? Math.min(wait, 1800) : 300) * 1000);
    }
    if (!response.ok) {
      let errorCode = "";
      try {
        const errorBody = (await response.json()) as Record<string, any>;
        errorCode = String(errorBody?.error?.code ?? "");
      } catch {
        // No readable error body; the status alone drives the note.
      }
      const note =
        response.status === 429
          ? "ChatGPT rate-limited the usage read; trying again in a few minutes."
          : response.status === 401 && errorCode.includes("no_matching_rule")
            ? "ChatGPT refused this sign-in for usage: tokens from the chatgpt-token-sharing login are not accepted by the usage endpoint. Run codex login once, or reconnect OpenAI in OpenCode with the legacy Codex browser/device login, then reload."
            : response.status === 401 || response.status === 403
              ? "ChatGPT refused the saved token. Sign in again (codex login, or OpenAI in OpenCode), then reload."
              : "ChatGPT answered " + response.status + ".";
      return failed(id, "chatgpt", label, note);
    }
    const body = (await response.json()) as Record<string, any>;
    const parsed = parseChatgptUsage(body);
    if (parsed.windows.length === 0 && !parsed.balance) {
      return failed(id, "chatgpt", label, "ChatGPT returned no usage windows.");
    }
    return ok({
      id,
      provider: "chatgpt",
      label,
      planLabel: parsed.planLabel,
      windows: parsed.windows,
      balance: parsed.balance,
      note: parsed.note,
    });
  } catch (error) {
    return failed(id, "chatgpt", label, "ChatGPT usage read failed: " + (error as Error).message);
  }
}

/** One card per configured account; a single default account when none are configured. */
export async function readChatgpt(options: CollectOptions): Promise<UsageAccount[]> {
  const configured =
    options.chatgptAccounts && options.chatgptAccounts.length > 0 ? options.chatgptAccounts : [{ id: "chatgpt" }];
  // Ids key the cards and the last-good cache, so a repeated id would overwrite its twin.
  const accounts = configured.filter((account, index) => configured.findIndex((other) => other.id === account.id) === index);
  return Promise.all(accounts.map((account) => readOne(account, accounts.length > 1, options)));
}
