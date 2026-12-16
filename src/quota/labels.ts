import type { UsageAccount, UsageReport } from "../../rpc.ts";

/**
 * The report with the names the user stored over its own labels. A name is keyed by the account's
 * provider and id, so nothing else about the account changes; a key no account uses is ignored.
 */
export function applyLabels(report: UsageReport, labels: ReadonlyMap<string, string>): UsageReport {
  if (labels.size === 0) return report;
  const accounts: readonly UsageAccount[] = report.accounts.map((account) => {
    const stored = labels.get(account.provider + ":" + account.id);
    return stored === undefined ? account : { ...account, label: stored };
  });
  return { ...report, accounts };
}

/** The storage key one account's stored name lives under. */
export const LABEL_PREFIX = "label:";

export function labelKey(provider: string, id: string): string {
  return LABEL_PREFIX + provider + ":" + id;
}