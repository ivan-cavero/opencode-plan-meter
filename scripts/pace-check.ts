// Checks the daily budget math without a network, a provider or a file.
// TZ is pinned before the module loads so local days are the UTC days used below.
process.env.TZ = "UTC";

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { PaceCycle } from "../src/pace.ts";
import type { UsageReport, UsageWindow } from "../rpc.ts";

const {
  attachPace,
  computePace,
  createPaceStore,
  defaultHistoryFile,
  emptyHistory,
  historiesEqual,
  mergeHistories,
  recordHistory,
  resolveHistoryFile,
  windowDays,
} = await import("../src/pace.ts");

const problems: string[] = [];
const check = (ok: boolean, message: string): void => {
  if (!ok) problems.push(message);
};
const near = (actual: number | undefined, expected: number, message: string): void => {
  check(actual !== undefined && Math.abs(actual - expected) < 0.011, message + " (got " + actual + ", expected " + expected + ")");
};
const utc = (year: number, month: number, day: number, hour = 0, minute = 0): number =>
  Date.UTC(year, month - 1, day, hour, minute);
const iso = (ms: number): string => new Date(ms).toISOString();

const weekly = (resetsAt: string, usedPct: number): UsageWindow => ({
  id: "weekly",
  label: "Weekly limit",
  shortLabel: "wk",
  usedPct,
  resetsAt,
  durationSeconds: 604_800,
});

const report = (window: UsageWindow): UsageReport => ({
  fetchedAt: "2026-12-16T12:00:00.000Z",
  warnings: [],
  accounts: [{ id: "a", provider: "anthropic", label: "Claude", status: "ok", windows: [window] }],
});

// Window lengths come from the stated seconds or from the short label.
check(windowDays(weekly(iso(utc(2026, 12, 21)), 0)) === 7, "a weekly window is not seven days");
const monthly: UsageWindow = { id: "monthly", label: "30-day limit", shortLabel: "mo", usedPct: 0 };
check(windowDays(monthly) === 30, "a monthly label is not thirty days");

// Wednesday noon of a window that started Monday: two and a half of seven days have elapsed.
const reset = iso(utc(2026, 12, 21));
const now = utc(2026, 12, 16, 12);

const over = computePace(weekly(reset, 50), [], now);
check(over != null, "no pace for a weekly window");
if (over != null) {
  near(over.dailyAllowance, 14.29, "daily allowance");
  near(over.ahead, 14.29, "ahead of pace");
  near(over.todayTotal, 14.29, "today's share");
  near(over.todayLeft, -7.14, "today's remaining budget when over");
  near(over.todayConsumed, 100, "today's consumed share when over");
  near(over.tomorrowBudget, 7.14, "tomorrow's compensating budget");
  near(over.safePace, 11.11, "safe pace from now");
  near(over.daysLeft, 4.5, "days left");
}

const under = computePace(weekly(reset, 20), [], now);
if (under != null) {
  near(under.todayLeft, 22.86, "today's remaining budget with banked allowance");
  near(under.todayConsumed, 0, "today's consumed share with banked allowance");
  near(under.tomorrowBudget, 37.14, "tomorrow's budget with banked allowance");
  near(under.ahead, -15.71, "banked amount");
}

// A day's spend is the growth of the high-water mark, not the sum of polls.
const cycle: PaceCycle = {
  resetsAt: reset,
  startUsed: 0,
  days: { "2026-12-14": 10, "2026-12-15": 20, "2026-12-16": 30 },
};
const paced = computePace(weekly(reset, 30), [cycle], now);
check(paced != null && paced.history.length === 3, "history should have three days");
if (paced != null) {
  near(paced.history[0]?.spent, 10, "Monday's spend");
  near(paced.history[1]?.spent, 10, "Tuesday's spend");
  near(paced.history[2]?.spent, 10, "Wednesday's spend");
  near(paced.history[2]?.planned, 14.29, "Wednesday's planned share");
  check(paced.history[2]?.today === true, "today is not marked");
}

// A reset day carries the old cycle's tail plus the new cycle's start, and still one day of plan.
const resetA = iso(utc(2026, 12, 16, 12));
const resetB = iso(utc(2026, 12, 23, 12));
const oldCycle: PaceCycle = {
  resetsAt: resetA,
  startUsed: 0,
  days: { "2026-12-14": 40, "2026-12-15": 50, "2026-12-16": 60 },
};
const newCycle: PaceCycle = { resetsAt: resetB, startUsed: 0, days: { "2026-12-16": 5 } };
const resetPace = computePace(weekly(resetB, 5), [oldCycle, newCycle], utc(2026, 12, 16, 13));
const resetDay = resetPace?.history.find((day) => day.date === "2026-12-16");
check(resetDay != null, "the reset day is missing from history");
if (resetDay != null) {
  near(resetDay.spent, 15, "reset-day spend across two cycles");
  near(resetDay.planned, 14.29, "reset-day plan across two cycles");
}

// The same reading twice cannot add up, and the highest reading of a day wins.
const key = "anthropic:a:weekly";
const first = recordHistory(report(weekly(reset, 10)), emptyHistory(), utc(2026, 12, 14, 10));
near(first.history.windows[key]?.cycles[0]?.days["2026-12-14"], 10, "first reading");
const second = recordHistory(report(weekly(reset, 15)), first.history, utc(2026, 12, 14, 18));
near(second.history.windows[key]?.cycles[0]?.days["2026-12-14"], 15, "highest reading of the day");
const third = recordHistory(report(weekly(reset, 15)), second.history, utc(2026, 12, 14, 19));
check(third.changed === false, "a repeated reading changed the history");

// Two machines that saw different highs merge without adding them together.
const other = recordHistory(report(weekly(reset, 20)), emptyHistory(), utc(2026, 12, 14, 11)).history;
const merged = mergeHistories(second.history, other);
near(merged.windows[key]?.cycles[0]?.days["2026-12-14"], 20, "merged daily high");
check(merged.windows[key]?.cycles[0]?.startUsed === 10, "merge lowered or raised the starting reading");

// A five-hour window is not a daily budget.
const five: UsageWindow = { id: "five_hour", label: "5-hour limit", shortLabel: "5h", usedPct: 10, resetsAt: reset, durationSeconds: 18_000 };
const attached = attachPace(report(five), emptyHistory(), now);
check(attached.accounts[0]?.windows[0]?.pace === undefined, "a five-hour window got a daily budget");

// History file options: false is memory-only, empty is the default, ~ expands to the home folder.
check(resolveHistoryFile(false) === null, "historyFile false should disable persistence");
check(resolveHistoryFile("") === defaultHistoryFile(), "an empty historyFile should use the default");
const homeFile = resolveHistoryFile("~/usage-history.json");
check(homeFile != null && homeFile.startsWith(homedir()) && homeFile.endsWith("usage-history.json"), "~ did not expand");

// The file store keeps history across processes and repairs a synced copy that fell behind.
const dir = await mkdtemp(join(tmpdir(), "plan-meter-pace-"));
const historyPath = join(dir, "usage-history.json");
try {
  const at = (used: number): UsageReport => report(weekly(reset, used));
  const day15 = (paced: UsageReport) =>
    paced.accounts[0]?.windows[0]?.pace?.history.find((day) => day.date === "2026-12-15");

  // Two stores on one file stand in for two machines sharing a synced folder.
  const a = createPaceStore(historyPath);
  const b = createPaceStore(historyPath);
  await a.apply(at(10), utc(2026, 12, 15, 10));
  const pacedB = await b.apply(at(30), utc(2026, 12, 15, 12));
  check(day15(pacedB)?.spent === 20, "machine B counts the day from the shared start");
  const saved1 = JSON.parse(await readFile(historyPath, "utf8")) as {
    windows: Record<string, { cycles: Array<{ startUsed: number; days: Record<string, number> }> }>;
  };
  near(saved1.windows[key]?.cycles[0]?.startUsed, 10, "shared start after two machines read");
  near(saved1.windows[key]?.cycles[0]?.days["2026-12-15"], 30, "highest reading of the day across machines");
  // The first store sees the second machine's higher reading on its next report.
  const pacedA = await a.apply(at(10), utc(2026, 12, 15, 13));
  check(day15(pacedA)?.spent === 20, "machine A reads the merged history");

  // A sync that overwrites the file with a stale copy is repaired even when the report adds nothing.
  const stale = { version: 1, windows: { [key]: { cycles: [{ resetsAt: reset, startUsed: 10, days: { "2026-12-15": 10 } }] } } };
  await writeFile(historyPath, JSON.stringify(stale), "utf8");
  await a.apply(at(30), utc(2026, 12, 15, 14));
  const repaired = JSON.parse(await readFile(historyPath, "utf8")) as typeof saved1;
  near(repaired.windows[key]?.cycles[0]?.days["2026-12-15"], 30, "stale synced file repaired from memory");
  check(historiesEqual(mergeHistories(emptyHistory(), { version: 1, windows: {} }), emptyHistory()), "empty histories differ");

  // false keeps history in memory for the life of the process.
  const solo = createPaceStore(null);
  await solo.apply(at(10), utc(2026, 12, 15, 9));
  const pacedSolo = await solo.apply(at(15), utc(2026, 12, 15, 10));
  check(day15(pacedSolo)?.spent === 5, "memory-only day spend");
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error("pace: " + problems.join("; "));
  process.exitCode = 1;
} else {
  console.log("pace: ok");
}
