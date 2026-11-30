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

export type CollectOptions = {
  /** Claude Code config directory; defaults to ~/.claude. */
  readonly anthropicConfigDir?: string;
  /** The Vela CLI bundled with Open Design; discovered when omitted. */
  readonly velaPath?: string;
  /** OpenDesign workspace id; discovered from the CLI session when omitted. */
  readonly workspaceId?: string;
  /** OpenDesign accounts, each with its own Vela session folder. One default account when omitted. */
  readonly opendesignAccounts?: readonly OpenDesignAccountOption[];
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

export const failed = (
  id: string,
  provider: string,
  label: string,
  note: string,
): UsageAccount =>
  prune({
    id,
    provider,
    label,
    status: "error" as const,
    windows: [],
    note,
    fetchedAt: new Date().toISOString(),
  });

export type { UsageAccount, UsageBalance, UsageWindow };
