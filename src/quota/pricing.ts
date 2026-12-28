import type { UsageAccount, UsageCost, UsageReport } from "../../rpc.ts";

/**
 * Monthly prices as a starting hint, matched by provider id and the plan the provider reports.
 * They are public list prices, not billing truth: every card can be overridden in Settings, which
 * is where a promo, a yearly plan or a different currency belongs.
 */
export type PricePreset = {
  readonly provider: string;
  /** Case-insensitive substring of the account's plan label, e.g. "Plus" or "Unlimited". */
  readonly plan: string;
  readonly amount: number;
  readonly currency: string;
};

export const PRESETS: readonly PricePreset[] = [
  // Ivan's own prices first, in euros, so the total needs one currency for the subscriptions he pays.
  { provider: "tarka", plan: "Unlimited", amount: 9.5, currency: "EUR" },
  { provider: "opendesign", plan: "Go", amount: 8, currency: "EUR" },
  { provider: "anthropic", plan: "Pro", amount: 18, currency: "EUR" },
  { provider: "anthropic", plan: "Max", amount: 100, currency: "EUR" },
  // Plus and Pro are billed in dollars by the vendor, so they stay dollars: the total never converts.
  { provider: "chatgpt", plan: "Go", amount: 8, currency: "EUR" },
  { provider: "chatgpt", plan: "Plus", amount: 20, currency: "USD" },
  { provider: "chatgpt", plan: "Pro", amount: 200, currency: "USD" },
];

export function presetCost(provider: string, planLabel: string | undefined): UsageCost | undefined {
  if (!planLabel) return undefined;
  const plan = planLabel.toLowerCase();
  const preset = PRESETS.find((entry) => entry.provider === provider && plan.includes(entry.plan.toLowerCase()));
  return preset ? { amount: preset.amount, currency: preset.currency, period: "month" } : undefined;
}

/** Storage keys: one account's price and renewal date, keyed like the stored label. */
export const COST_PREFIX = "cost:";
export const RENEWAL_PREFIX = "renewal:";

export const costKey = (provider: string, id: string) => COST_PREFIX + provider + ":" + id;
export const renewalKey = (provider: string, id: string) => RENEWAL_PREFIX + provider + ":" + id;

/** Sums the monthly prices per currency: cards never convert, and neither does the total. */
export function monthlyTotal(accounts: readonly UsageAccount[]): UsageCost[] {
  const sums = new Map<string, number>();
  for (const account of accounts) {
    if (!account.cost || account.cost.amount <= 0) continue;
    sums.set(account.cost.currency, (sums.get(account.cost.currency) ?? 0) + account.cost.amount);
  }
  return [...sums.entries()]
    .map(([currency, amount]) => ({ amount: Math.round(amount * 100) / 100, currency, period: "month" as const }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * Fills each account's price (stored override, else the preset for its plan), its renewal date
 * (stored only), and the report's per-currency total. Nothing is invented: an account with no
 * price stays without one.
 */
export function applyCosts(
  report: UsageReport,
  prices: ReadonlyMap<string, UsageCost>,
  renewals: ReadonlyMap<string, string>,
): UsageReport {
  const accounts = report.accounts.map((account) => {
    const key = account.provider + ":" + account.id;
    const stored = prices.get(key);
    const cost = stored ?? account.cost ?? presetCost(account.provider, account.planLabel);
    const renewsAt = renewals.get(key) ?? account.renewsAt;
    if (!cost && !renewsAt) return account;
    return { ...account, ...(cost ? { cost } : {}), ...(renewsAt ? { renewsAt } : {}) };
  });
  return { ...report, accounts, monthlyTotal: monthlyTotal(accounts) };
}

/** Parses a stored price back; a malformed or empty value is treated as "no stored price". */
export function parseCost(value: unknown): UsageCost | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<UsageCost>;
    if (typeof parsed.amount !== "number" || !Number.isFinite(parsed.amount) || parsed.amount <= 0) return undefined;
    const currency = typeof parsed.currency === "string" && parsed.currency !== "" ? parsed.currency.slice(0, 8) : "EUR";
    return { amount: parsed.amount, currency, period: "month" };
  } catch {
    return undefined;
  }
}

export function formatMonthly(cost: UsageCost): string {
  const symbol = cost.currency === "EUR" ? "€" : cost.currency === "USD" ? "$" : cost.currency + " ";
  const amount = Number.isInteger(cost.amount) ? String(cost.amount) : cost.amount.toFixed(2);
  return symbol + amount + "/month";
}
