// Sample data for the prototype. The real plugin asks its server half for this report; the prototype
// draws the same shapes so the rings and the card can be judged without a running server.

export type Window = {
  id: string
  label: string
  shortLabel: string
  usedPct: number
}

export type Account = {
  id: string
  provider: string
  label: string
  planLabel?: string
  color?: string
  icon?: string
  windows: Window[]
}

export type Report = { fetchedAt: string; accounts: Account[] }

export const SAMPLE: Report = {
  fetchedAt: new Date(0).toISOString(),
  accounts: [
    {
      id: "opendesign", provider: "opendesign", label: "OpenDesign", planLabel: "Go", color: "#E8B04B",
      windows: [
        { id: "five_hour", label: "5-hour limit", shortLabel: "5h", usedPct: 92 },
        { id: "weekly", label: "Weekly limit", shortLabel: "wk", usedPct: 87 },
      ],
    },
    {
      id: "anthropic", provider: "anthropic", label: "Claude", planLabel: "Pro", color: "#D97757",
      windows: [
        { id: "five_hour", label: "5-hour limit", shortLabel: "5h", usedPct: 18 },
        { id: "weekly", label: "Weekly limit", shortLabel: "wk", usedPct: 99 },
      ],
    },
    {
      id: "chatgpt", provider: "chatgpt", label: "ChatGPT", planLabel: "Plus", color: "#10A37F",
      windows: [
        { id: "five_hour", label: "5-hour limit", shortLabel: "5h", usedPct: 41 },
      ],
    },
  ],
}


/** The same shape with enough accounts that the card must scroll past its 340pt cap. */
export const MANY: Report = {
  fetchedAt: SAMPLE.fetchedAt,
  accounts: [
    ...SAMPLE.accounts,
    ...Array.from({ length: 6 }, (_, index) => ({
      id: "extra" + index,
      provider: "extra",
      label: "Team account " + (index + 1),
      planLabel: index % 2 === 0 ? "Go" : "Max",
      color: ["#7D39EB", "#E8B04B", "#10A37F", "#D97757", "#5E81AC", "#8FBCBB"][index],
      windows: [
        { id: "five_hour", label: "5-hour limit", shortLabel: "5h", usedPct: 10 + index * 12 },
        { id: "weekly", label: "Weekly limit", shortLabel: "wk", usedPct: 40 + index * 8 },
      ],
    })),
  ],
}

/** The two windows the ring draws: 5-hour outside, weekly inside. */
export function ringWindows(account: Account): [Window | null, Window | null] {
  let five: Window | null = null
  let week: Window | null = null
  for (const w of account.windows) {
    if (five === null && w.shortLabel === "5h") five = w
    else if (week === null && w.shortLabel === "wk") week = w
  }
  if (five === null && week === null) {
    five = account.windows[0] ?? null
    week = account.windows[1] ?? null
  }
  return [five, week]
}

/** The colour the ring uses for one window: green until it gets close, amber, then red. */
export function toneFor(usedPct: number): string {
  if (usedPct >= 90) return "var(--status-danger, #e5484d)"
  if (usedPct >= 70) return "var(--status-warning, #e8a33d)"
  return "var(--status-success, #30a46c)"
}
