import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { clampPct, failed, isoDate, num, ok, type CollectOptions, type OpenDesignAccountOption } from "./types.ts";
import type { UsageAccount, UsageWindow } from "../../rpc.ts";

/**
 * OpenDesign allowance, one card per configured account (see docs/opendesign.md).
 *
 * An inference key (`sk-amr-...`) cannot read billing, and Chromium's cookie store is sealed with an
 * app-bound/DPAPI key on Windows, so neither is a portable source. Open Design's own CLI, Vela, keeps
 * a signed-in session in `<home>/.amr/config.json`. Two sources use it:
 *   1. the billing API, called with that session's control key (full body: owner, plan, windows);
 *   2. the `vela` CLI, as a fallback and for workspace discovery (its JSON is trimmed).
 * Vela runs with an argument vector and no shell, keys never leave this module, and only parsed
 * numbers and labels are returned.
 */

const WINDOW_NAMES: Record<string, { id: string; label: string; shortLabel: string; durationSeconds: number }> = {
  "5h": { id: "five_hour", label: "5-hour limit", shortLabel: "5h", durationSeconds: 18_000 },
  "7d": { id: "weekly", label: "Weekly limit", shortLabel: "wk", durationSeconds: 604_800 },
};

/**
 * Candidate locations of `vela`, first existing wins: the option, VELA_BIN, PATH, then the Open Design
 * app's own folder per OS. The Linux paths are best guesses; set `velaPath` if yours differs.
 */
const candidates = (options: CollectOptions): string[] => {
  if (options.velaPath) return [options.velaPath];
  const out: string[] = [];
  if (process.env.VELA_BIN) out.push(process.env.VELA_BIN);
  for (const entry of (process.env.PATH ?? "").split(delimiter)) {
    if (entry) out.push(join(entry, "vela"), join(entry, "vela.exe"));
  }
  const rel = join("resources", "open-design", "bin");
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
    const programFiles = process.env.PROGRAMFILES ?? "C:\\Program Files";
    out.push(join(localAppData, "Programs", "Open Design", rel, "vela.exe"), join(programFiles, "Open Design", rel, "vela.exe"));
  } else if (process.platform === "darwin") {
    out.push(
      "/Applications/Open Design.app/Contents/Resources/open-design/bin/vela",
      join(homedir(), "Applications", "Open Design.app", "Contents", "Resources", "open-design", "bin", "vela"),
    );
  } else {
    for (const base of ["/opt/Open Design", "/opt/open-design", "/usr/lib/open-design", "/usr/lib/Open Design", join(homedir(), ".local", "share", "Open Design"), join(homedir(), ".local", "share", "open-design")]) {
      out.push(join(base, rel, "vela"));
    }
  }
  return out;
};

const locate = (options: CollectOptions): string | null =>
  candidates(options).find((path) => existsSync(path)) ?? null;

/** Runs one Vela command and parses its JSON; stderr is never echoed into the reply. */
function runVela(
  bin: string,
  args: readonly string[],
  home?: string,
  timeoutMs = 20_000,
): Promise<Record<string, any> | null> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args as string[],
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        // Vela keeps its session under the user's home, so another home means another account.
        env: home ? { ...process.env, USERPROFILE: home, HOME: home } : process.env,
      },
      (error, stdout) => {
        if (error) return resolve(null);
        try {
          const parsed = JSON.parse(String(stdout)) as Record<string, any>;
          resolve(parsed && typeof parsed === "object" ? parsed : null);
        } catch {
          resolve(null);
        }
      },
    );
  });
}

/**
 * Reads one billing endpoint straight from Open Design's API with the account's own session key.
 * The key stays in this function; only the parsed JSON leaves. Unlike `vela`'s trimmed output, the
 * API body names the workspace owner and plan, which is how a shared member is told from an owner.
 */
async function readApi(home: string | undefined, path: string): Promise<Record<string, any> | null> {
  try {
    const raw = JSON.parse(readFileSync(join(home ?? homedir(), ".amr", "config.json"), "utf8")) as Record<string, any>;
    const profile = (raw?.profiles?.prod ?? Object.values(raw?.profiles ?? {})[0]) as Record<string, any> | undefined;
    const base = String(profile?.apiUrl ?? "");
    const key = String(profile?.controlKey ?? "");
    if (!base.startsWith("https://") || !key) return null;
    const response = await fetch(base + path, {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Record<string, any>;
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

const identityFor = (kind: unknown, durationSeconds: unknown) => {
  const named = typeof kind === "string" ? WINDOW_NAMES[kind] : undefined;
  if (named) return named;
  const duration = num(durationSeconds);
  if (duration === 18_000) return WINDOW_NAMES["5h"];
  if (duration === 604_800) return WINDOW_NAMES["7d"];
  if (duration !== null && duration > 0) {
    const hours = Math.round(duration / 3_600);
    return { id: "d" + Math.round(duration / 86_400), label: hours + "h window", shortLabel: "win", durationSeconds: duration };
  }
  return { id: "unknown", label: "Limit", shortLabel: "lim", durationSeconds: 0 };
};

type PlanWindow = {
  kind?: unknown;
  durationSeconds?: unknown;
  usedCredits?: unknown;
  limitCredits?: unknown;
  remainingCredits?: unknown;
  resetsAt?: unknown;
};

/**
 * Maps the authoritative workspace snapshot or the preflight body to windows. Identity comes
 * from the window kind or its length, never array position, so a reorder cannot mislabel a
 * meter. Exported for offline tests.
 */
export function parseOpenDesign(body: Record<string, any>): {
  windows: UsageWindow[];
  planLabel?: string;
  balanceUsd?: number;
} {
  const windows: UsageWindow[] = [];

  const push = (entry: PlanWindow) => {
    const limit = num(entry?.limitCredits);
    const remaining = num(entry?.remainingCredits);
    const used = num(entry?.usedCredits) ?? (limit !== null && remaining !== null ? limit - remaining : null);
    if (limit === null || limit <= 0 || used === null) return;
    const identity = identityFor(entry?.kind, entry?.durationSeconds);
    if (windows.some((window) => window.id === identity.id)) return;
    windows.push({
      id: identity.id,
      label: identity.label,
      shortLabel: identity.shortLabel,
      usedPct: clampPct(used, limit),
      resetsAt: isoDate(entry?.resetsAt),
      ...(identity.durationSeconds > 0 ? { durationSeconds: identity.durationSeconds } : {}),
    });
  };

  const design = Array.isArray(body?.designPlanWindows) ? (body.designPlanWindows as PlanWindow[]) : [];
  const plan = (body?.codingPlan ?? {}) as Record<string, any>;
  if (design.length > 0) {
    for (const entry of design) push(entry);
  } else if (Array.isArray(plan?.windows)) {
    for (const entry of plan.windows as PlanWindow[]) push(entry);
  }

  const billing = (body?.billing ?? {}) as Record<string, any>;
  const tier = String(plan?.tier ?? billing?.planId ?? "") || undefined;
  const balance = num(body?.wallet?.balanceUsd) ?? num(plan?.balanceUsd) ?? num(body?.balanceUsd);

  return {
    windows,
    ...(tier ? { planLabel: tier.charAt(0).toUpperCase() + tier.slice(1) } : {}),
    ...(balance !== null ? { balanceUsd: balance } : {}),
  };
}

/** Expands a leading ~ so configs can say "~/.plan-meter/work". */
const expandHome = (value: string | undefined): string | undefined =>
  value && (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) ? join(homedir(), value.slice(1)) : value;

const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** The signed-in user's name from Vela's own session file; nothing secret is read from it. */
function signedInName(home: string | undefined): string | undefined {
  try {
    const raw = JSON.parse(readFileSync(join(home ?? homedir(), ".amr", "config.json"), "utf8")) as Record<string, any>;
    const profile = raw?.profiles?.prod ?? Object.values(raw?.profiles ?? {})[0];
    const name = String((profile as Record<string, any> | undefined)?.user?.name ?? "");
    return name || undefined;
  } catch {
    return undefined;
  }
}

async function readOne(bin: string, account: OpenDesignAccountOption, multiple: boolean, options: CollectOptions): Promise<UsageAccount> {
  const id = account.id;
  const name = multiple ? signedInName(expandHome(account.home)) : undefined;
  const label = account.label ?? (name ? "OpenDesign · " + name : "OpenDesign");
  const home = expandHome(account.home);

  const discovered = account.workspaceId ?? (multiple ? undefined : options.workspaceId) ?? (await runVela(bin, ["team-projects", "list"], home))?.workspaceId;
  const workspaceId = typeof discovered === "string" && discovered ? discovered : undefined;
  if (!workspaceId) {
    return failed(id, "opendesign", label, "Not signed in to Open Design" + (home ? " in " + home : "") + '. Run "vela login" for this account, then reload.');
  }

  const snapshot =
    (await readApi(home, "/api/v1/workspaces/" + workspaceId + "/billing/snapshot")) ??
    (await runVela(bin, ["billing", "workspace-snapshot", "--format", "json", "--workspace-id", workspaceId], home));
  const body =
    snapshot ?? (await runVela(bin, ["billing", "preflight", "--format", "json", "--workspace-id", workspaceId], home));
  if (!body) {
    return failed(id, "opendesign", label, 'Vela could not read the billing snapshot. Check "vela auth status".');
  }

  const parsed = parseOpenDesign(body);
  const summary =
    (await readApi(home, "/api/v1/billing/summary")) ?? (await runVela(bin, ["billing", "summary", "--format", "json"], home));
  const periodEnd = isoDate(summary?.subscriptionCurrentPeriodEnd);

  // A member of someone else's workspace borrows its plan: the limits are shared, but the account's
  // own plan and wallet are its personal ones. The owner's card shows the workspace plan and wallet.
  const memberId = body?.workspaceMemberId;
  const ownerId = body?.owner?.workspaceMemberId;
  const isMember = typeof memberId === "string" && typeof ownerId === "string" && memberId !== ownerId;
  const personalTier =
    typeof summary?.membershipTier === "string" && summary.membershipTier ? cap(summary.membershipTier) : "Free";
  const workspaceTier = parsed.planLabel;
  const tier = isMember ? personalTier : (workspaceTier ?? personalTier);
  const planLabel = isMember && workspaceTier ? tier + " · shared " + workspaceTier : tier;
  const wallet = isMember ? (num(summary?.totalAvailableCreditsUsd) ?? undefined) : (parsed.balanceUsd ?? num(summary?.totalAvailableCreditsUsd) ?? undefined);
  const ownerName = typeof body?.owner?.displayName === "string" ? body.owner.displayName : undefined;
  const note = isMember
    ? "Uses " + (ownerName ? ownerName + "'s" : "the owner's") + " shared " + (workspaceTier ?? "workspace") + " limits."
    : parsed.windows.length === 0
      ? "No plan limits: this account has a wallet only."
      : undefined;

  if (parsed.windows.length === 0 && wallet === undefined) {
    return failed(id, "opendesign", label, "OpenDesign returned no plan windows.");
  }

  return ok({
    id,
    provider: "opendesign",
    label,
    planLabel,
    windows: parsed.windows,
    balance: wallet !== undefined ? { available: wallet, unit: "usd" as const } : undefined,
    note,
    periodEnd: isMember ? undefined : periodEnd,
  });
}

/** One card per configured account; a single default account when none are configured. */
export async function readOpenDesign(options: CollectOptions): Promise<UsageAccount[]> {
  const bin = locate(options);
  const configured = options.opendesignAccounts && options.opendesignAccounts.length > 0 ? options.opendesignAccounts : [{ id: "opendesign" }];
  // Ids key the cards and the last-good cache, so a repeated id would overwrite its twin.
  const accounts = configured.filter((account, index) => configured.findIndex((other) => other.id === account.id) === index);
  if (!bin) {
    return accounts.map((account) =>
      failed(account.id, "opendesign", account.label ?? "OpenDesign", "Vela CLI not found. Install Open Design, or set velaPath (or VELA_BIN) to its vela binary.", { configured: false }),
    );
  }
  return Promise.all(accounts.map((account) => readOne(bin, account, accounts.length > 1, options)));
}
