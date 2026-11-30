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
