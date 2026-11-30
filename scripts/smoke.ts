// Reads every account once and prints only labels and percentages (never credentials).
import { collectUsage } from "../src/quota/index.ts";

const report = await collectUsage({}, true);
for (const account of report.accounts) {
  const windows = account.windows.map((w) => `${w.shortLabel} ${Math.round(w.usedPct)}%`).join(", ");
  console.log(`${account.label} (${account.planLabel ?? "?"}) [${account.status}] ${windows}${account.note ? " - " + account.note : ""}`);
}
