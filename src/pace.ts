/**
 * Daily budget ("pace") for the long allowance windows.
 *
 * Providers report how much of a weekly or monthly window is spent, not how much was spent each
 * day. This module keeps one number per day per window cycle: the highest usedPct seen that day.
 * The growth from one day to the next is that day's spend, so two machines reading the same
 * account, or the same file after a sync, never double-count a poll. Only percentages and reset
 * times are stored; no credential, prompt or account name reaches this file.
 */
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { UsageAccount, UsagePace, UsagePaceDay, UsageReport, UsageWindow } from "../rpc.ts";

const DAY_MS = 86_400_000;
/** A window shorter than this is a session limit, not something to spread across days. */
const MIN_PACED_DAYS = 2;
/** How many days of one cycle to keep. */
const MAX_CYCLE_DAYS = 45;
/** How many past cycles of one window to keep: weekly keeps two months, monthly half a year. */
const MAX_CYCLES = 8;
/** The card shows this many local days, today included. */
const HISTORY_DAYS = 7;
/** Cycles older than this are dropped even if the cap has not been reached. */
const MAX_CYCLE_AGE_MS = MAX_CYCLE_DAYS * 2 * DAY_MS;
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

/** One reset cycle of one window: the daily high-water marks and the reading it started from. */
export type PaceCycle = {
  /** ISO instant the cycle resets; it identifies the cycle. */
  resetsAt: string;
  /** First usedPct seen after the reset, the closest available reading to zero. */
  startUsed: number;
  /** Local day `YYYY-MM-DD` to the highest usedPct seen that day. */
  days: Record<string, number>;
};

export type PaceWindow = {
  cycles: PaceCycle[];
};

export type PaceHistory = {
  version: 1;
  updatedAt?: string;
  windows: Record<string, PaceWindow>;
};

export const emptyHistory = (): PaceHistory => ({ version: 1, windows: {} });

export const historyKey = (
  account: Pick<UsageAccount, "provider" | "id">,
  window: Pick<UsageWindow, "id">,
): string => `${account.provider}:${account.id}:${window.id}`;

/** A window's length in days, from its stated seconds or its short label. */
export function windowDays(window: Pick<UsageWindow, "durationSeconds" | "shortLabel">): number {
  const seconds = window.durationSeconds;
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0) return seconds / 86_400;
  if (window.shortLabel === "wk") return 7;
  if (window.shortLabel === "mo") return 30;
  return 0;
}

/** Weekly, monthly and custom windows of two days or more get a daily budget. */
export const isPacedWindow = (window: UsageWindow): boolean =>
  window.resetsAt != null && windowDays(window) >= MIN_PACED_DAYS;

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function localDateKey(ms: number): string {
  const date = new Date(ms);
  return (
    String(date.getFullYear()) +
    "-" +
    String(date.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(date.getDate()).padStart(2, "0")
  );
}

function parseLocalDate(key: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const ms = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function startOfLocalDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function localDayPlus(ms: number, days: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

function nextLocalDay(ms: number): number {
  return localDayPlus(startOfLocalDay(ms), 1);
}

export function cloneHistory(history: PaceHistory): PaceHistory {
  const windows: Record<string, PaceWindow> = {};
  for (const [key, entry] of Object.entries(history.windows)) {
    windows[key] = {
      cycles: entry.cycles.map((cycle) => ({ ...cycle, days: { ...cycle.days } })),
    };
  }
  return {
    version: 1,
    ...(history.updatedAt != null ? { updatedAt: history.updatedAt } : {}),
    windows,
  };
}

/**
 * Merges two histories, taking the highest reading for every day and the lowest starting point.
 * A daily high-water mark is idempotent, so two machines sharing one file cannot add a poll twice.
 */
export function mergeHistories(a: PaceHistory, b: PaceHistory): PaceHistory {
  const out = cloneHistory(a);
  for (const [key, entry] of Object.entries(b.windows)) {
    const target = out.windows[key] ?? { cycles: [] };
    for (const cycle of entry.cycles) {
      const existing = target.cycles.find((candidate) => candidate.resetsAt === cycle.resetsAt);
      if (existing == null) {
        target.cycles.push({ resetsAt: cycle.resetsAt, startUsed: cycle.startUsed, days: { ...cycle.days } });
        continue;
      }
      existing.startUsed = Math.min(existing.startUsed, cycle.startUsed);
      for (const [date, value] of Object.entries(cycle.days)) {
        const previous = existing.days[date];
        if (previous === undefined || value > previous) existing.days[date] = value;
      }
    }
    out.windows[key] = target;
  }
  return out;
}

function sameDays(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/** Whether two histories carry the same cycles, days and readings (ignoring updatedAt and order). */
export function historiesEqual(a: PaceHistory, b: PaceHistory): boolean {
  const keys = Object.keys(a.windows);
  if (keys.length !== Object.keys(b.windows).length) return false;
  for (const key of keys) {
    const left = a.windows[key];
    const right = b.windows[key];
    if (right == null || left.cycles.length !== right.cycles.length) return false;
    for (const cycle of left.cycles) {
      const other = right.cycles.find((candidate) => candidate.resetsAt === cycle.resetsAt);
      if (other == null || other.startUsed !== cycle.startUsed || !sameDays(cycle.days, other.days)) return false;
    }
  }
  return true;
}

/** Keeps the newest cycles and drops the ones past the age limit. */
function pruneCycles(cycles: readonly PaceCycle[], nowMs: number): PaceCycle[] {
  const sorted = [...cycles].sort((a, b) => Date.parse(b.resetsAt) - Date.parse(a.resetsAt));
  const kept: PaceCycle[] = [];
  for (const cycle of sorted) {
    const resetMs = Date.parse(cycle.resetsAt);
    if (!Number.isFinite(resetMs)) continue;
    if (resetMs < nowMs - MAX_CYCLE_AGE_MS) continue;
    kept.push(cycle);
    if (kept.length >= MAX_CYCLES) break;
  }
  return kept;
}

/**
 * Records one report into the history. Only a long window's highest usedPct per local day is
 * kept, so a cached report, a second window or a second machine adds nothing twice.
 */
export function recordHistory(
  report: UsageReport,
  history: PaceHistory,
  nowMs: number,
): { history: PaceHistory; changed: boolean } {
  let changed = false;
  const next = cloneHistory(history);
  const today = localDateKey(nowMs);

  for (const account of report.accounts) {
    if (account.status !== "ok" || account.configured === false) continue;
    for (const window of account.windows) {
      if (!isPacedWindow(window) || window.resetsAt == null) continue;
      const key = historyKey(account, window);
      const entry = next.windows[key] ?? { cycles: [] };
      const used = round2(clamp(window.usedPct, 0, 100));
      let cycle = entry.cycles.find((candidate) => candidate.resetsAt === window.resetsAt);
      if (cycle == null) {
        cycle = { resetsAt: window.resetsAt, startUsed: used, days: {} };
        entry.cycles.push(cycle);
        changed = true;
      }
      const current = cycle.days[today];
      if (current === undefined || used > current) {
        cycle.days[today] = used;
        changed = true;
      }
      if (used < cycle.startUsed) {
        cycle.startUsed = used;
        changed = true;
      }
      for (const date of Object.keys(cycle.days)) {
        const dayMs = parseLocalDate(date);
        if (dayMs == null || Math.abs(nowMs - dayMs) > MAX_CYCLE_DAYS * DAY_MS) {
          delete cycle.days[date];
          changed = true;
        }
      }
      const pruned = pruneCycles(entry.cycles, nowMs);
      if (pruned.length !== entry.cycles.length) changed = true;
      entry.cycles = pruned;
      next.windows[key] = entry;
    }
  }

  for (const key of Object.keys(next.windows)) {
    if (next.windows[key].cycles.length === 0) {
      delete next.windows[key];
      changed = true;
    }
  }
  if (changed) next.updatedAt = new Date(nowMs).toISOString();
  return { history: next, changed };
}

/**
 * The last seven local days of one window, summed across reset cycles. A cycle's spend for a day
 * is the growth from the previous day's high-water mark; a reset day therefore shows both the old
 * cycle's tail and the new cycle's start, while its planned share adds up to one normal day.
 */
function buildHistory(cycles: readonly PaceCycle[], window: UsageWindow, nowMs: number): UsagePaceDay[] {
  const days = windowDays(window);
  if (days <= 0) return [];
  const durationMs = days * DAY_MS;
  const todayKey = localDateKey(nowMs);
  const firstDayMs = localDayPlus(nowMs, -(HISTORY_DAYS - 1));
  const buckets = new Map<string, { spent: number; planned: number }>();
  const bucketFor = (key: string) => {
    const bucket = buckets.get(key) ?? { spent: 0, planned: 0 };
    buckets.set(key, bucket);
    return bucket;
  };

  for (const cycle of cycles) {
    const resetMs = Date.parse(cycle.resetsAt);
    if (!Number.isFinite(resetMs)) continue;
    const startMs = resetMs - durationMs;

    const dates = Object.keys(cycle.days).sort();
    let previous = clamp(cycle.startUsed, 0, 100);
    for (const date of dates) {
      const value = clamp(cycle.days[date] ?? previous, 0, 100);
      const spent = Math.max(0, value - previous);
      previous = value;
      const dayMs = parseLocalDate(date);
      if (dayMs == null || dayMs < firstDayMs || dayMs > startOfLocalDay(nowMs)) continue;
      bucketFor(date).spent += spent;
    }

    for (let index = 0; index < HISTORY_DAYS; index++) {
      const dayMs = localDayPlus(firstDayMs, index);
      const overlap = Math.max(0, Math.min(nextLocalDay(dayMs), resetMs) - Math.max(dayMs, startMs));
      if (overlap <= 0) continue;
      bucketFor(localDateKey(dayMs)).planned += (overlap / durationMs) * 100;
    }
  }

  const out: UsagePaceDay[] = [];
  for (let index = 0; index < HISTORY_DAYS; index++) {
    const dayMs = localDayPlus(firstDayMs, index);
    const key = localDateKey(dayMs);
    const bucket = buckets.get(key);
    if (bucket == null || (bucket.spent <= 0 && bucket.planned <= 0)) continue;
    out.push({
      date: key,
      label: WEEKDAYS[new Date(dayMs).getDay()] ?? "",
      spent: round2(bucket.spent),
      planned: round2(bucket.planned),
      ...(key === todayKey ? { today: true } : {}),
    });
  }
  return out;
}

/** The daily budget of one window at `nowMs`, or nothing when the window is too short or unreadable. */
export function computePace(
  window: UsageWindow,
  cycles: readonly PaceCycle[],
  nowMs: number,
): UsagePace | undefined {
  const days = windowDays(window);
  if (days < MIN_PACED_DAYS || window.resetsAt == null) return undefined;
  const resetMs = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetMs)) return undefined;
  const durationMs = days * DAY_MS;
  const startMs = resetMs - durationMs;
  if (nowMs < startMs || nowMs > resetMs + 60_000) return undefined;

  const used = clamp(window.usedPct, 0, 100);
  const elapsed = clamp((nowMs - startMs) / durationMs, 0, 1);
  const targetNow = 100 * elapsed;
  const ahead = used - targetNow;
  const remaining = Math.max(0, 100 - used);
  const daysLeft = Math.max(0, (resetMs - nowMs) / DAY_MS);
  const safePace = daysLeft > 0 ? remaining / daysLeft : remaining;
  const dailyAllowance = 100 / days;

  const dayStart = startOfLocalDay(nowMs);
  const dayEnd = nextLocalDay(nowMs);
  const todayStartTarget = 100 * clamp((dayStart - startMs) / durationMs, 0, 1);
  const todayEndTarget = 100 * clamp((Math.min(dayEnd, resetMs) - startMs) / durationMs, 0, 1);
  const todayTotal = Math.max(0, todayEndTarget - todayStartTarget);
  const todayLeft = todayEndTarget - used;
  const todayConsumed =
    todayTotal > 0
      ? clamp(((used - todayStartTarget) / todayTotal) * 100, 0, 100)
      : todayLeft <= 0
        ? 100
        : 0;

  const tomorrowEndTarget =
    100 * clamp((Math.min(localDayPlus(nowMs, 2), resetMs) - startMs) / durationMs, 0, 1);
  const tomorrowBudget = tomorrowEndTarget - used;

  return {
    dailyAllowance: round2(dailyAllowance),
    safePace: round2(Math.max(0, safePace)),
    todayLeft: round2(todayLeft),
    todayTotal: round2(todayTotal),
    todayConsumed: round2(todayConsumed),
    ahead: round2(ahead),
    tomorrowBudget: round2(tomorrowBudget),
    daysLeft: round2(daysLeft),
    history: buildHistory(cycles, window, nowMs),
  };
}

/** Adds a `pace` object to every long window of a report. */
export function attachPace(report: UsageReport, history: PaceHistory, nowMs: number): UsageReport {
  return {
    ...report,
    accounts: report.accounts.map((account) => {
      if (account.status !== "ok") return account;
      const windows = account.windows.map((window) => {
        if (!isPacedWindow(window)) return window;
        const cycles = history.windows[historyKey(account, window)]?.cycles ?? [];
        const pace = computePace(window, cycles, nowMs);
        return pace == null ? window : { ...window, pace };
      });
      return { ...account, windows };
    }),
  };
}

/** The default history file: inside the user's plan-meter folder, next to extra account sessions. */
export function defaultHistoryFile(): string {
  return join(homedir(), ".plan-meter", "usage-history.json");
}

/**
 * The history file the options ask for. A leading `~` is expanded; `false` keeps history in
 * memory only; an empty or missing value uses the default file.
 */
export function resolveHistoryFile(value: unknown): string | null {
  if (value === false) return null;
  if (typeof value !== "string" || value.trim() === "") return defaultHistoryFile();
  const raw = value.trim();
  if (raw === "~") return homedir();
  if (raw.startsWith("~/") || raw.startsWith("~\\")) return resolve(homedir(), raw.slice(2));
  return resolve(raw);
}

function sanitizeHistory(value: unknown): PaceHistory {
  const out = emptyHistory();
  if (value == null || typeof value !== "object") return out;
  const windows = (value as { windows?: unknown }).windows;
  if (windows == null || typeof windows !== "object") return out;
  for (const [key, rawEntry] of Object.entries(windows as Record<string, unknown>)) {
    if (rawEntry == null || typeof rawEntry !== "object") continue;
    const rawCycles = (rawEntry as { cycles?: unknown }).cycles;
    if (!Array.isArray(rawCycles)) continue;
    const cycles: PaceCycle[] = [];
    for (const rawCycle of rawCycles) {
      if (rawCycle == null || typeof rawCycle !== "object") continue;
      const cycle = rawCycle as Record<string, unknown>;
      const resetsAt = typeof cycle.resetsAt === "string" ? cycle.resetsAt : null;
      if (resetsAt == null || !Number.isFinite(Date.parse(resetsAt))) continue;
      const startUsed = typeof cycle.startUsed === "number" && Number.isFinite(cycle.startUsed)
        ? clamp(cycle.startUsed, 0, 100)
        : 0;
      const days: Record<string, number> = {};
      if (cycle.days != null && typeof cycle.days === "object") {
        for (const [date, rawValue] of Object.entries(cycle.days as Record<string, unknown>)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
          if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) continue;
          days[date] = round2(clamp(rawValue, 0, 100));
        }
      }
      cycles.push({ resetsAt, startUsed: round2(startUsed), days });
      if (cycles.length >= MAX_CYCLES) break;
    }
    if (cycles.length > 0) out.windows[key] = { cycles };
  }
  return out;
}

/** Reads the history file; a missing or unreadable file starts an empty history without failing a report. */
export async function loadHistory(file: string): Promise<PaceHistory> {
  try {
    const raw = await fs.readFile(file, "utf8");
    return sanitizeHistory(JSON.parse(raw) as unknown);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      console.warn("Plan Meter: could not read the daily budget history: " + (error as Error).message);
    }
    return emptyHistory();
  }
}

/** Writes the history atomically: a temporary file next to it, then a rename. */
export async function saveHistory(file: string, history: PaceHistory): Promise<void> {
  await fs.mkdir(dirname(file), { recursive: true });
  const payload = JSON.stringify({ ...history, updatedAt: new Date().toISOString() }, null, 2);
  const temporary = file + ".tmp";
  await fs.writeFile(temporary, payload, { encoding: "utf8", mode: 0o600 });
  try {
    await fs.rename(temporary, file);
  } catch {
    await fs.writeFile(file, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rm(temporary, { force: true });
  }
}

/**
 * One store per server process: reads the file before every report, merges it with what this
 * process knows (and with what another machine wrote), records the new reading, then saves only
 * when something changed. A promise chain keeps concurrent report requests from interleaving.
 */
export type PaceStore = {
  readonly file: string | null;
  apply(report: UsageReport, nowMs: number): Promise<UsageReport>;
};

export function createPaceStore(file: string | null): PaceStore {
  let memory = emptyHistory();
  let queue: Promise<unknown> = Promise.resolve();
  let warned = false;

  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  return {
    file,
    apply(report, nowMs) {
      return run(async () => {
        let loaded: PaceHistory | null = null;
        if (file != null) {
          loaded = await loadHistory(file);
          memory = mergeHistories(memory, loaded);
        }
        // A synced copy may be stale: when this process remembers a higher reading, write the merged
        // history back even if the new report itself adds nothing.
        const staleFile = loaded != null && !historiesEqual(memory, loaded);
        const recorded = recordHistory(report, memory, nowMs);
        memory = recorded.history;
        const paced = attachPace(report, memory, nowMs);
        if (file != null && (recorded.changed || staleFile)) {
          try {
            await saveHistory(file, memory);
          } catch (error) {
            if (!warned) {
              warned = true;
              console.warn("Plan Meter: could not write the daily budget history: " + (error as Error).message);
            }
          }
        }
        return paced;
      });
    },
  };
}
