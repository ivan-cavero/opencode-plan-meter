// Reads every account once and prints only labels and percentages (never credentials).
import { applyLabels, labelKey } from "../src/quota/labels.ts";
import { collectUsage } from "../src/quota/index.ts";

// A stored name overrides the report's own label, an unknown key changes nothing, and every other field
// stays what the reader returned. No network: the check runs before the live read below.
function checkLabels(): void {
  const base = { fetchedAt: "2026-01-01T00:00:00.000Z", warnings: [] };
  const account = {
    id: "work", provider: "opendesign", label: "OpenDesign", planLabel: "Go", status: "ok" as const,
    windows: [{ id: "five_hour", label: "5-hour limit", shortLabel: "5h", usedPct: 10 }],
  };
  const report = { ...base, accounts: [account] };
  const renamed = applyLabels(report, new Map([["opendesign:work", "Team design"]]));
  const untouched = applyLabels(report, new Map([["opendesign:other", "Nope"]]));
  const problems: string[] = [];
  if (renamed.accounts[0]?.label !== "Team design") problems.push("a stored name did not override the label");
  if (renamed.accounts[0]?.planLabel !== "Go" || renamed.accounts[0]?.windows.length !== 1) problems.push("renaming changed another field");
  if (untouched.accounts[0]?.label !== "OpenDesign") problems.push("an unknown key changed a label");
  if (applyLabels(report, new Map()).accounts[0]?.label !== "OpenDesign") problems.push("an empty store changed a label");
  if (labelKey("opendesign", "work") !== "label:opendesign:work") problems.push("the storage key shape changed");
  if (problems.length > 0) {
    console.error("labels: " + problems.join("; "));
    process.exitCode = 1;
  }
}
checkLabels();

// PLAN_METER_OPTIONS takes the same JSON as the plugin options in opencode.json.
const report = await collectUsage(JSON.parse(process.env.PLAN_METER_OPTIONS ?? "{}"), true);
for (const account of report.accounts) {
  const windows = account.windows.map((w) => `${w.shortLabel} ${Math.round(w.usedPct)}%`).join(", ");
  console.log(`${account.label} (${account.planLabel ?? "?"}) [${account.status}] ${windows}${account.note ? " - " + account.note : ""}`);
}
