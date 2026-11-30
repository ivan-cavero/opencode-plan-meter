// Reads every account once and prints only labels and percentages (never credentials).
import { collectUsage } from "../src/quota/index.ts";

// PLAN_METER_OPTIONS takes the same JSON as the plugin options in opencode.json.
const report = await collectUsage(JSON.parse(process.env.PLAN_METER_OPTIONS ?? "{}"), true);
for (const account of report.accounts) {
  const windows = account.windows.map((w) => `${w.shortLabel} ${Math.round(w.usedPct)}%`).join(", ");
  console.log(`${account.label} (${account.planLabel ?? "?"}) [${account.status}] ${windows}${account.note ? " - " + account.note : ""}`);
}
