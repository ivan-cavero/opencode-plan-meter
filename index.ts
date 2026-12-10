import { Plugin } from "@opencode/plugin";
import { UsageRpc } from "./rpc.ts";
import { collectUsage } from "./src/quota/index.ts";
import type { CollectOptions } from "./src/quota/types.ts";

/**
 * Server part: reads each provider's own allowance API and answers the window's typed RPC.
 * Secrets stay in this process; every reply carries percentages, resets and plan labels only.
 */
export default Plugin.define({
  id: "usage-panel",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as Record<string, unknown>;
    const collect: CollectOptions = {
      anthropicConfigDir:
        typeof options.anthropicConfigDir === "string" ? options.anthropicConfigDir : undefined,
      velaPath: typeof options.velaPath === "string" ? options.velaPath : undefined,
      workspaceId: typeof options.workspaceId === "string" ? options.workspaceId : undefined,
      opendesignAccounts: Array.isArray(options.opendesignAccounts)
        ? (options.opendesignAccounts as Array<Record<string, unknown>>)
            .filter((entry) => typeof entry?.id === "string" && entry.id !== "")
            .map((entry) => ({
              id: String(entry.id),
              label: typeof entry.label === "string" ? entry.label : undefined,
              home: typeof entry.home === "string" ? entry.home : undefined,
              workspaceId: typeof entry.workspaceId === "string" ? entry.workspaceId : undefined,
            }))
        : undefined,
      nanAccounts: Array.isArray(options.nanAccounts)
        ? (options.nanAccounts as Array<Record<string, unknown>>)
            .filter((entry) => typeof entry?.id === "string" && entry.id !== "")
            .map((entry) => ({
              id: String(entry.id),
              label: typeof entry.label === "string" ? entry.label : undefined,
              apiKeyEnv: typeof entry.apiKeyEnv === "string" ? entry.apiKeyEnv : undefined,
              keyFile: typeof entry.keyFile === "string" ? entry.keyFile : undefined,
              apiBase: typeof entry.apiBase === "string" ? entry.apiBase : undefined,
            }))
        : undefined,
      nanApiBase: typeof options.nanApiBase === "string" ? options.nanApiBase : undefined,
      enabled: Array.isArray(options.enabled) ? (options.enabled as string[]) : undefined,
    };

    const registration = await ctx.rpc.register(UsageRpc, {
      report: async (input) => {
        const force = (input as { force?: boolean } | undefined)?.force === true;
        return { report: await collectUsage(collect, force) };
      },
    });

    return () => {
      void registration.dispose();
    };
  },
});
