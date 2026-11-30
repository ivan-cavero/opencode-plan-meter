import type { UsageAccount, UsageReport } from "../../rpc.ts";
import type { CollectOptions } from "./types.ts";

export type { CollectOptions };
import { readAnthropic } from "./anthropic.ts";
import { readOpenDesign } from "./opendesign.ts";
import { prune } from "./types.ts";

const CACHE_MS = 55_000;
/** A manual refresh inside this window is served from cache, so button mashing never reaches a provider. */
const MIN_FORCE_MS = 20_000;

/** Last successful reading per account, shown (marked) when a later read fails or is rate-limited. */
const lastGood = new Map<string, UsageAccount>();

type Reader = (options: CollectOptions) => Promise<UsageAccount>;

const READERS: Array<{ id: string; provider: string; aliases: readonly string[]; read: Reader }> = [
  { id: "opendesign", provider: "opendesign", aliases: ["opendesign", "open-design", "go"], read: readOpenDesign },
  { id: "anthropic", provider: "anthropic", aliases: ["anthropic", "claude"], read: readAnthropic },
];

const cache = new Map<string, { at: number; value: UsageReport }>();
let inFlight: Promise<UsageReport> | null = null;

const cacheKey = (options: CollectOptions) =>
  JSON.stringify([
    options.velaPath ?? "",
    options.workspaceId ?? "",
    options.anthropicConfigDir ?? "",
    options.enabled ?? [],
  ]);

const selected = (options: CollectOptions) => {
  if (!options.enabled || options.enabled.length === 0) return READERS;
  const wanted = new Set(options.enabled.map((id) => id.toLowerCase()));
  return READERS.filter(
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
    const fresh = await Promise.all(
      selected(options).map(async (reader) => {
        try {
          return await reader.read(options);
        } catch (error) {
          return {
            id: reader.id,
            provider: reader.provider,
            label: reader.id,
            status: "error" as const,
            windows: [],
            note: "Read failed: " + (error as Error).message,
            fetchedAt: new Date().toISOString(),
          } satisfies UsageAccount;
        }
      }),
    );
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
