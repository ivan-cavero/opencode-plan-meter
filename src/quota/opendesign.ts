import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { clampPct, failed, isoDate, num, ok, type CollectOptions } from "./types.ts";
import type { UsageAccount, UsageWindow } from "../../rpc.ts";

/**
 * OpenDesign Go allowance.
 *
 * An inference key (`sk-amr-...`) cannot read billing, and Chromium's cookie store is sealed
 * with an app-bound/DPAPI key on Windows, so neither of those is a portable source. The Open
 * Design app ships Vela, already signed in, whose JSON commands read the same authoritative
 * snapshot the vendor dashboard shows. Vela runs with an argument vector and no shell, so no
 * user-supplied text is ever interpreted, and only parsed numbers leave this module.
 */

const WINDOW_NAMES: Record<string, { id: string; label: string; shortLabel: string; durationSeconds: number }> = {
  "5h": { id: "five_hour", label: "5-hour limit", shortLabel: "5h", durationSeconds: 18_000 },
  "7d": { id: "weekly", label: "Weekly limit", shortLabel: "wk", durationSeconds: 604_800 },
};

/** Candidate locations, newest layout first; the first that exists wins. */
const candidates = (options: CollectOptions): string[] => {
  if (options.velaPath) return [options.velaPath];
  const out: string[] = [];
  if (process.env.VELA_BIN) out.push(process.env.VELA_BIN);
  const localAppData = process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? "", "AppData", "Local");
  const programFiles = process.env.PROGRAMFILES ?? "C:\\Program Files";
  out.push(
    join(localAppData, "Programs", "Open Design", "resources", "open-design", "bin", "vela.exe"),
    join(localAppData, "Programs", "Open Design", "resources", "open-design", "bin", "vela"),
    join(programFiles, "Open Design", "resources", "open-design", "bin", "vela.exe"),
  );
  return out;
};

const locate = (options: CollectOptions): string | null =>
  candidates(options).find((path) => existsSync(path)) ?? null;

/** Runs one Vela command and parses its JSON; stderr is never echoed into the reply. */
function runVela(bin: string, args: readonly string[], timeoutMs = 20_000): Promise<Record<string, any> | null> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args as string[],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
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

export async function readOpenDesign(options: CollectOptions): Promise<UsageAccount> {
  const id = "opendesign";
  const label = "OpenDesign";
  const bin = locate(options);
  if (!bin) {
    return failed(
      id,
      "opendesign",
      label,
      "Vela CLI not found. Install Open Design, or set velaPath (or VELA_BIN) to its vela binary.",
    );
  }

  const discovered = options.workspaceId ?? (await runVela(bin, ["team-projects", "list"]))?.workspaceId;
  const workspaceId = typeof discovered === "string" && discovered ? discovered : undefined;
  if (!workspaceId) {
    return failed(id, "opendesign", label, 'Not signed in to Open Design. Run "vela login" once, then reload.');
  }

  const snapshot = await runVela(bin, ["billing", "workspace-snapshot", "--format", "json", "--workspace-id", workspaceId]);
  const body =
    snapshot ??
    (await runVela(bin, ["billing", "preflight", "--format", "json", "--workspace-id", workspaceId]));
  if (!body) {
    return failed(id, "opendesign", label, 'Vela could not read the billing snapshot. Check "vela auth status".');
  }

  const parsed = parseOpenDesign(body);
  const summary = await runVela(bin, ["billing", "summary", "--format", "json"]);
  const periodEnd = isoDate(summary?.subscriptionCurrentPeriodEnd);

  if (parsed.windows.length === 0 && parsed.balanceUsd === undefined) {
    const eligible = (body?.codingPlan as Record<string, any> | undefined)?.eligible;
    const active = (body?.billing as Record<string, any> | undefined)?.billingState === "active";
    const known = eligible === false || (active === false && eligible === undefined);
    return failed(
      id,
      "opendesign",
      label,
      known ? "No active coding plan on this workspace." : "OpenDesign returned no plan windows.",
    );
  }

  return ok({
    id,
    provider: "opendesign",
    label,
    planLabel: parsed.planLabel,
    windows: parsed.windows,
    balance: parsed.windows.length > 0 || parsed.balanceUsd !== undefined
      ? {
          available: parsed.balanceUsd ?? 0,
          unit: "usd" as const,
        }
      : undefined,
    periodEnd,
  });
}
