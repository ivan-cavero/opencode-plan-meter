/**
 * The contract between the server part and the desktop window.
 *
 * Only parsed numbers cross this boundary: no token, cookie or credential ever leaves the
 * server process. Fields a provider does not report are omitted rather than sent as null, so
 * the wire schemas stay plain JSON Schema that both parts can validate without dependencies.
 */
import { Rpc } from "@opencode/plugin/rpc";

export type UsageStatus = "ok" | "error";

export type UsageWindow = {
  /** Stable identity used to label the meter, e.g. `five_hour` or `weekly`. */
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  /** Percent of the window's allowance already spent, 0-100. */
  readonly usedPct: number;
  /** ISO instant the window resets, when the provider states it. */
  readonly resetsAt?: string;
  /** Window length in seconds, when the provider states it. */
  readonly durationSeconds?: number;
  /** Daily budget, present for weekly, monthly and any window of two days or more. */
  readonly pace?: UsagePace;
};

/** One day of a long window's history: what was spent and what the even pace allowed. */
export type UsagePaceDay = {
  /** Local calendar day, `YYYY-MM-DD`. */
  readonly date: string;
  /** Weekday abbreviation for the card, e.g. `Mo`. */
  readonly label: string;
  /** Percent of the window's allowance spent that day, from the growth of the provider's reading. */
  readonly spent: number;
  /** Percent the even pace allowed that day; partial on the first and last day of a cycle. */
  readonly planned: number;
  /** True for the local day the report was read on. */
  readonly today?: boolean;
};

/**
 * The daily budget for one long window (weekly, monthly or any window of two days or more).
 * All amounts are percent points of that window's allowance.
 */
export type UsagePace = {
  /** 100 / the window's length in days: the even allowance for a full day. */
  readonly dailyAllowance: number;
  /** Remaining allowance divided by the days left: the most that keeps it lasting to the reset. */
  readonly safePace: number;
  /** What is still usable today after past days' over- or underspending; negative means over. */
  readonly todayLeft: number;
  /** Today's share of the window under the even pace; partial on the first and last day. */
  readonly todayTotal: number;
  /** Percent of today's share already consumed, 0-100. */
  readonly todayConsumed: number;
  /** Percent ahead of the even pace; negative means banked. */
  readonly ahead: number;
  /** What can be used tomorrow if nothing more is spent today. */
  readonly tomorrowBudget: number;
  /** Days until the window resets, fractional. */
  readonly daysLeft: number;
  /** The last seven local days, oldest first. */
  readonly history: readonly UsagePaceDay[];
};

export type UsageBalance = {
  /** Credits or money the provider reports as available. */
  readonly available: number;
  readonly unit: "usd" | "credits";
  /** The allowance the amount belongs to, when the provider states one. */
  readonly limit?: number;
};

/** One "spent / total" row of a plan that has no 5h or weekly window, such as unlimited tokens. */
export type UsageCounter = {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly unit: "tokens" | "requests" | "usd" | "credits";
  /** Omitted when the plan has no cap for this counter: the card draws an infinity, not a percentage. */
  readonly total?: number;
  /** A short breakdown under the row, e.g. "in 1.02M · cache 0.18M · out 0.04M". */
  readonly detail?: string;
};

/** What the subscription costs per month, as the user set it or the plan preset guessed it. */
export type UsageCost = {
  readonly amount: number;
  /** ISO 4217 code, e.g. EUR or USD. Cards never convert currencies. */
  readonly currency: string;
  readonly period: "month";
};

export type UsageAccount = {
  readonly id: string;
  readonly provider: string;
  readonly label: string;
  readonly planLabel?: string;
  /** Name of an `icons/<name>.svg` file in the window plugin; the window falls back to no icon. */
  readonly icon?: string;
  /** Brand tint as `#RRGGBB`; the window uses its text colour when absent. */
  readonly color?: string;
  readonly status: UsageStatus;
  /** Only provider-reported windows, never a number derived from local token counts. */
  readonly windows: readonly UsageWindow[];
  readonly balance?: UsageBalance;
  /** Why a plan exists but shows nothing usable, in words the user can act on. */
  readonly note?: string;
  /**
   * False when the provider has no credential source at all (no key, sign-in file or CLI), which is a
   * setup step rather than a failed read. Absent means nothing signals it, so treat it as configured.
   */
  readonly configured?: boolean;
  /** End of the billing period the allowance belongs to, when stated. */
  readonly periodEnd?: string;
  readonly fetchedAt?: string;
  /** True when the plan has no cap (Tarka Unlimited): no windows, and counters instead of percentages. */
  readonly limitless?: boolean;
  /** Rows for a limitless plan: tokens or requests spent this period, with no total when uncapped. */
  readonly counters?: readonly UsageCounter[];
  /** Monthly price of the plan, from a preset or from what the user typed in Settings. */
  readonly cost?: UsageCost;
  /** When the subscription renews, if the user stored it. */
  readonly renewsAt?: string;
};

export type UsageReport = {
  readonly fetchedAt: string;
  readonly accounts: readonly UsageAccount[];
  /** One line per account whose read failed, without any secret. */
  readonly warnings: readonly string[];
  /** Sum of every account's monthly cost, one entry per currency (never converted). */
  readonly monthlyTotal?: readonly UsageCost[];
};

const string = { type: "string" } as const;
const number = { type: "number" } as const;

const paceDaySchema = {
  type: "object",
  properties: {
    date: string,
    label: string,
    spent: number,
    planned: number,
    today: { type: "boolean" },
  },
  required: ["date", "label", "spent", "planned"],
  additionalProperties: false,
} as const;

const paceSchema = {
  type: "object",
  properties: {
    dailyAllowance: number,
    safePace: number,
    todayLeft: number,
    todayTotal: number,
    todayConsumed: number,
    ahead: number,
    tomorrowBudget: number,
    daysLeft: number,
    history: { type: "array", items: paceDaySchema },
  },
  required: [
    "dailyAllowance",
    "safePace",
    "todayLeft",
    "todayTotal",
    "todayConsumed",
    "ahead",
    "tomorrowBudget",
    "daysLeft",
    "history",
  ],
  additionalProperties: false,
} as const;

const windowSchema = {
  type: "object",
  properties: {
    id: string,
    label: string,
    shortLabel: string,
    usedPct: number,
    resetsAt: string,
    durationSeconds: number,
    pace: paceSchema,
  },
  required: ["id", "label", "shortLabel", "usedPct"],
  additionalProperties: false,
} as const;

const balanceSchema = {
  type: "object",
  properties: { available: number, unit: string, limit: number },
  required: ["available", "unit"],
  additionalProperties: false,
} as const;

const counterSchema = {
  type: "object",
  properties: {
    id: string,
    label: string,
    value: number,
    unit: string,
    total: number,
    detail: string,
  },
  required: ["id", "label", "value", "unit"],
  additionalProperties: false,
} as const;

const costSchema = {
  type: "object",
  properties: { amount: number, currency: string, period: string },
  required: ["amount", "currency", "period"],
  additionalProperties: false,
} as const;

const accountSchema = {
  type: "object",
  properties: {
    id: string,
    provider: string,
    label: string,
    planLabel: string,
    icon: string,
    color: string,
    status: string,
    windows: { type: "array", items: windowSchema },
    balance: balanceSchema,
    note: string,
    configured: { type: "boolean" },
    periodEnd: string,
    fetchedAt: string,
    limitless: { type: "boolean" },
    counters: { type: "array", items: counterSchema },
    cost: costSchema,
    renewsAt: string,
  },
  required: ["id", "provider", "label", "status", "windows"],
  additionalProperties: false,
} as const;

const reportSchema = {
  type: "object",
  properties: {
    fetchedAt: string,
    accounts: { type: "array", items: accountSchema },
    warnings: { type: "array", items: string },
    monthlyTotal: { type: "array", items: costSchema },
  },
  required: ["fetchedAt", "accounts", "warnings"],
  additionalProperties: false,
} as const;

const reportOutput = {
  type: "object",
  properties: { report: reportSchema },
  required: ["report"],
  additionalProperties: false,
} as const;

const setupSchema = {
  type: "object",
  properties: {
    /** OpenCode itself has an active OpenAI sign-in the ChatGPT reader can borrow. */
    openai: { type: "boolean" },
    /** The Codex CLI is installed or signed in on this machine. */
    codex: { type: "boolean" },
    /** This plugin's own release, as its package states it. */
    version: { type: "string" },
    /** Where the daily budget history is kept, or an empty string when it is memory-only. */
    historyFile: { type: "string" },
  },
  required: ["openai", "codex", "version", "historyFile"],
  additionalProperties: false,
} as const;

/** The longest account name the window may store: long enough for a team, short enough for a card. */
export const LABEL_MAX = 40;

const renameSchema = {
  type: "object",
  properties: {
    provider: { type: "string", minLength: 1 },
    id: { type: "string", minLength: 1 },
    /** The new name; an empty string clears the stored one and falls back to the configured label. */
    label: { type: "string", maxLength: LABEL_MAX },
  },
  required: ["provider", "id", "label"],
  additionalProperties: false,
} as const;

export const UsageRpc = Rpc.define({
  id: "usage",
  methods: {
    /** Every configured account's allowance; `force` bypasses the server's short cache. */
    report: {
      input: {
        type: "object",
        properties: { force: { type: "boolean" } },
        additionalProperties: false,
      },
      output: reportOutput,
    },
    /**
     * Stores the name the Plans panel shows for one account, and answers the report again so the window
     * redraws without a second round trip. The provider and its own credential file are never touched.
     */
    rename: {
      input: renameSchema,
      output: reportOutput,
    },
    /**
     * Stores what one account costs per month, and optionally when it renews, then answers the report
     * again so the window redraws. amount 0 stores a free price (beats a preset); clearPrice resets to
     * the preset; renewsAt "" clears the renewal date.
     */
    cost: {
      input: {
        type: "object",
        properties: {
          provider: { type: "string", minLength: 1 },
          id: { type: "string", minLength: 1 },
          amount: { type: "number", minimum: 0 },
          currency: { type: "string", minLength: 1, maxLength: 8 },
          renewsAt: { type: "string", maxLength: 32 },
          clearPrice: { type: "boolean" },
        },
        required: ["provider", "id"],
        additionalProperties: false,
      },
      output: reportOutput,
    },
    /** Where the app can already read an account from, for the Add provider panel. */
    setup: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      output: setupSchema,
    },
  },
  events: {},
});

export type UsageRpcOutput = { report: UsageReport };
