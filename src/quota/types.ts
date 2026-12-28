import type { UsageAccount, UsageBalance, UsageWindow } from "../../rpc.ts";

export type OpenDesignAccountOption = {
  /** Stable id, unique across accounts. */
  readonly id: string;
  /** Card title; defaults to "OpenDesign" plus the signed-in name when there are several. */
  readonly label?: string;
  /** Folder that holds this account's `.amr/config.json` (Vela's session). Defaults to your home. */
  readonly home?: string;
  readonly workspaceId?: string;
};

export type NanAccountOption = {
  /** Stable id, unique across accounts. */
  readonly id: string;
  /** Card title; defaults to "NaN", or "NaN · <id>" when there are several. */
  readonly label?: string;
  /** Name of the environment variable holding this account's key, e.g. "NAN_API_KEY_WORK". */
  readonly apiKeyEnv?: string;
  /** File holding this account's key on its own line (mode 0600 recommended). A leading ~ is expanded. */
  readonly keyFile?: string;
  /** API base for this account; for the Helmcode enterprise service, "https://api.helmcode.com/v1". */
  readonly apiBase?: string;
};

/** One Command Code account: a card of its own, pointed at its own CLI sign-in or key (see docs/commandcode.md). */
export type CommandCodeAccountOption = {
  /** Stable id, unique across accounts. */
  readonly id: string;
  /** Card title; defaults to "Command Code", or "Command Code · <id>" when there are several. */
  readonly label?: string;
  /** Name of the environment variable holding this account's API key. */
  readonly apiKeyEnv?: string;
  /** File holding this account's key on its own line. A leading ~ is expanded. */
  readonly keyFile?: string;
  /** Command Code CLI auth.json for this account. A leading ~ is expanded. Defaults to ~/.commandcode/auth.json. */
  readonly authFile?: string;
};

/** One ChatGPT account: a card of its own, pointed at its own sign-in (see docs/chatgpt.md). */
export type ChatgptAccountOption = {
  /** Stable id, unique across accounts. The card id is "chatgpt" for id "chatgpt", else "chatgpt-<id>". */
  readonly id: string;
  /** Card title; defaults to "ChatGPT", or "ChatGPT · <id>" when there are several accounts. */
  readonly label?: string;
  /** This account is OpenCode's active `openai` connection, resolved in memory by the server. */
  readonly useOpencode?: boolean;
  /** Codex config dir holding this account's auth.json (its own CODEX_HOME, from its own codex login). A leading ~ is expanded. */
  readonly codexDir?: string;
  /** Explicit auth.json file for this account; wins over codexDir. A leading ~ is expanded. */
  readonly authFile?: string;
};

/** A ChatGPT OAuth credential, reduced to what a usage read needs. Refresh tokens never travel this far. */
export type ChatgptCredential = {
  readonly accessToken: string;
  /** ChatGPT account id for the `ChatGPT-Account-Id` header, when the source states one. */
  readonly accountId?: string;
  /** Access-token expiry in milliseconds since the epoch, when known. */
  readonly expiresAt?: number;
};

/** One Tarka Unlimited account: unlimited tokens on DeepSeek V4.1 Flash, so the card has no percentages. */
export type TarkaAccountOption = {
  /** Stable id, unique across accounts. */
  readonly id: string;
  /** Card title; defaults to "Tarka", or "Tarka · <id>" when there are several. */
  readonly label?: string;
};

export type CollectOptions = {
  /** Claude Code config directory; defaults to ~/.claude. */
  readonly anthropicConfigDir?: string;
  /** Codex CLI config directory (holds auth.json); defaults to $CODEX_HOME or ~/.codex. */
  readonly codexConfigDir?: string;
  /**
   * The server's own ChatGPT sign-in, supplied by index.ts from OpenCode's active `openai` connection.
   * When it yields no credential, the ChatGPT reader falls back to the Codex/OpenCode files.
   */
  readonly resolveChatgptCredential?: () => Promise<ChatgptCredential | undefined>;
  /** ChatGPT accounts, each with its own sign-in source. One default account when omitted. */
  readonly chatgptAccounts?: readonly ChatgptAccountOption[];
  readonly tarkaAccounts?: readonly TarkaAccountOption[];
  /** The Vela CLI bundled with Open Design; discovered when omitted. */
  readonly velaPath?: string;
  /** OpenDesign workspace id; discovered from the CLI session when omitted. */
  readonly workspaceId?: string;
  /** OpenDesign accounts, each with its own Vela session folder. One default account when omitted. */
  readonly opendesignAccounts?: readonly OpenDesignAccountOption[];
  /** NaN accounts, one API key each. One NAN_API_KEY account when omitted. */
  readonly nanAccounts?: readonly NanAccountOption[];
  /** Command Code accounts, one API key each. One default account when omitted. */
  readonly commandcodeAccounts?: readonly CommandCodeAccountOption[];
  /** API base for every NaN account; a per-account apiBase wins. Defaults to https://api.nan.builders/v1. */
  readonly nanApiBase?: string;
  /** Provider ids to read; all when omitted. */
  readonly enabled?: readonly string[];
};

export const isoDate = (value: unknown): string | undefined => {
  if (typeof value !== "string" || !value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
};

export const num = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

export const clampPct = (used: number, limit: number): number =>
  Math.max(0, Math.min((used / limit) * 100, 100));

/**
 * JSON Schema output checks reject a property that is present but `undefined`, so every object
 * that leaves an account gets its undefined keys dropped before the RPC encodes it.
 */
export const prune = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map((entry) => prune(entry)) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) out[name] = prune(entry);
    }
    return out as T;
  }
  return value;
};

export const ok = (
  input: Pick<UsageAccount, "id" | "provider" | "label"> &
    Partial<Pick<UsageAccount, "planLabel" | "windows" | "balance" | "note" | "periodEnd" | "fetchedAt">>,
): UsageAccount =>
  prune({
    status: "ok" as const,
    windows: input.windows ?? [],
    fetchedAt: input.fetchedAt ?? new Date().toISOString(),
    ...input,
  });

/**
 * One account's failure. Pass `{ configured: false }` when the provider has no credential source at
 * all (no key, sign-in file or CLI): that is a setup step, and the window hides it in favour of the
 * Add provider panel instead of drawing a warning card.
 */
export const failed = (
  id: string,
  provider: string,
  label: string,
  note: string,
  options?: { configured?: boolean },
): UsageAccount =>
  prune({
    id,
    provider,
    label,
    status: "error" as const,
    windows: [],
    note,
    configured: options?.configured === false ? false : undefined,
    fetchedAt: new Date().toISOString(),
  });

export type { UsageAccount, UsageBalance, UsageWindow };
