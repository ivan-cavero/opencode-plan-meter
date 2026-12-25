import type { UsageAccount, UsageReport } from "../../rpc.ts";
import type { CollectOptions } from "./types.ts";

export type { CollectOptions };
import { readAnthropic } from "./anthropic.ts";
import { readOpenDesign } from "./opendesign.ts";
import { readNan } from "./nan.ts";
import { readCommandCode } from "./commandcode.ts";
import { readChatgpt } from "./chatgpt.ts";
import { readTarka } from "./tarka.ts";
import { prune } from "./types.ts";

const CACHE_MS = 55_000;
/** A manual refresh inside this window is served from cache, so button mashing never reaches a provider. */
const MIN_FORCE_MS = 20_000;

/** Last successful reading per account, shown (marked) when a later read fails or is rate-limited. */
const lastGood = new Map<string, UsageAccount>();

/**
 * One entry per provider. To add a provider: write src/quota/<name>.ts, add an entry here and an
 * icons/<icon>.svg in rune/. Nothing else in the server or the panel needs to change.
 */
export type ProviderDescriptor = {
  readonly id: string;
  readonly provider: string;
  readonly label: string;
  /** Alternative names accepted in the `enabled` option. */
  readonly aliases: readonly string[];
  /** File name (no extension) of rune/icons/<icon>.svg. */
  readonly icon?: string;
  /** Brand tint, `#RRGGBB`. */
  readonly color?: string;
  readonly read: (options: CollectOptions) => Promise<UsageAccount | readonly UsageAccount[]>;
};

export const PROVIDERS: readonly ProviderDescriptor[] = [
  { id: "opendesign", provider: "opendesign", label: "OpenDesign", aliases: ["opendesign", "open-design", "go"], icon: "opendesign", read: readOpenDesign },
  { id: "anthropic", provider: "anthropic", label: "Claude", aliases: ["anthropic", "claude"], icon: "claude", color: "#D97757", read: readAnthropic },
  { id: "nan", provider: "nan", label: "NaN", aliases: ["nan", "nan-builders"], icon: "nan", color: "#7D39EB", read: readNan },
  { id: "chatgpt", provider: "chatgpt", label: "ChatGPT", aliases: ["chatgpt", "codex", "openai"], icon: "chatgpt", color: "#10A37F", read: readChatgpt },
  { id: "commandcode", provider: "commandcode", label: "Command Code", aliases: ["commandcode", "command-code", "cmd"], icon: "commandcode", read: readCommandCode },
  { id: "tarka", provider: "tarka", label: "Tarka", aliases: ["tarka"], icon: "tarka", color: "#FB5B34", read: readTarka },
];

const cache = new Map<string, { at: number; value: UsageReport }>();
let inFlight: Promise<UsageReport> | null = null;

const cacheKey = (options: CollectOptions) =>
  JSON.stringify([
    options.velaPath ?? "",
    options.workspaceId ?? "",
    options.anthropicConfigDir ?? "",
    options.codexConfigDir ?? "",
    options.chatgptAccounts ?? [],
    options.opendesignAccounts ?? [],
    options.nanAccounts ?? [],
    options.commandcodeAccounts ?? [],
    options.nanApiBase ?? "",
    options.enabled ?? [],
  ]);

const selected = (options: CollectOptions) => {
  if (!options.enabled || options.enabled.length === 0) return PROVIDERS;
  const wanted = new Set(options.enabled.map((id) => id.toLowerCase()));
  return PROVIDERS.filter(
    (reader) => wanted.has(reader.id) || reader.aliases.some((alias) => wanted.has(alias)),
  );
};

/**
 * Reads every selected account once, in parallel, and keeps a warm copy for ninety seconds:
 * both providers rate-limit fast repeats. A failure is reported as that account's own note
 * and never turns into an invented percentage.
 */
export async function collectUsage(options: CollectOptions = {}, force = false): Promise<UsageReport> {
  const key = cacheKey(options);
  const cached = cache.get(key);
  if (cached) {
    const age = Date.now() - cached.at;
    if (age < MIN_FORCE_MS || (!force && age < CACHE_MS)) return cached.value;
  }
  if (inFlight) return inFlight;

  const run = (async () => {
    const groups = await Promise.all(
      selected(options).map(async (reader): Promise<UsageAccount[]> => {
        try {
          const read = await reader.read(options);
          return (Array.isArray(read) ? read : [read as UsageAccount]).map((account) =>
            prune({ ...account, icon: reader.icon, color: reader.color }),
          );
        } catch (error) {
          return [{
            id: reader.id,
            provider: reader.provider,
            label: reader.label,
            status: "error" as const,
            windows: [],
            note: "Read failed: " + (error as Error).message,
            fetchedAt: new Date().toISOString(),
          } satisfies UsageAccount];
        }
      }),
    );
    const fresh = groups.flat();
    const accounts = fresh.map((entry) => {
      if (entry.status === "ok") {
        lastGood.set(entry.id, entry);
        return entry;
      }
      const good = lastGood.get(entry.id);
      if (!good) return entry;
      const at = (good.fetchedAt ?? "").slice(11, 16);
      return { ...good, note: "Showing the " + at + " UTC reading. " + (entry.note ?? "") };
    });
    const warnings = fresh
      .filter((entry) => entry.status === "error")
      .map((entry) => entry.label + ": " + (entry.note ?? "read failed"));
    const report: UsageReport = prune({ fetchedAt: new Date().toISOString(), accounts, warnings });
    cache.set(key, { at: Date.now(), value: report });
    return report;
  })().finally(() => {
    inFlight = null;
  });

  inFlight = run;
  return run;
}

/** Drops the cached copy, for tests or a refresh that does not read. */
export function clearUsageCache(): void {
  cache.clear();
}
