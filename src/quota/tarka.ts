import type { UsageAccount } from "../../rpc.ts";
import type { CollectOptions, TarkaAccountOption } from "./types.ts";

/**
 * Tarka Unlimited: one monthly seat covers unlimited DeepSeek V4.1 Flash tokens, so there is nothing
 * to divide into a percentage. The Console is the only place that shows the month's token total:
 * the Control API wants a short-lived account session token that lives in HTTP-only cookies and
 * cannot be copied out, and a seat key (tk_live_plan_...) is refused there.
 *
 * The card therefore reports the plan it is on, and leaves the spend where it is: in the console.
 */
export const DEFAULT_TARKA: readonly TarkaAccountOption[] = [{ id: "main" }];

export async function readTarka(options: CollectOptions): Promise<readonly UsageAccount[]> {
    const accounts = options.tarkaAccounts != null && options.tarkaAccounts.length > 0 ? options.tarkaAccounts : DEFAULT_TARKA;
    const one = accounts.length === 1;
    return accounts.map((account) => ({
        id: String(account.id),
        provider: "tarka",
        label: account.label != null && account.label !== ""
            ? account.label
            : one ? "Tarka" : "Tarka · " + String(account.id),
        planLabel: "Unlimited",
        status: "ok" as const,
        windows: [],
        limitless: true,
        note: "Seat covers unlimited DeepSeek V4.1 Flash. Token totals for the month are in the Tarka console.",
        configured: true,
        fetchedAt: new Date().toISOString(),
    }));
}
