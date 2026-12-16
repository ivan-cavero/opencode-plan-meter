import { Plugin } from "@opencode/plugin";
import { UsageRpc } from "./rpc.ts";
import { collectUsage } from "./src/quota/index.ts";
import type { ChatgptCredential, CollectOptions } from "./src/quota/types.ts";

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
      codexConfigDir:
        typeof options.codexConfigDir === "string" && options.codexConfigDir !== "" ? options.codexConfigDir : undefined,
      // ChatGPT: OpenCode's own active OpenAI connection, resolved in memory (its refresh token is never kept).
      resolveChatgptCredential: async (): Promise<ChatgptCredential | undefined> => {
        try {
          const connection = await ctx.integration.connection.active("openai");
          if (!connection) return undefined;
          const value = await ctx.integration.connection.resolve(connection);
          if (!value || value.type !== "oauth") return undefined;
          const metadata = (value.metadata ?? {}) as Record<string, unknown>;
          const accountId = [metadata.accountID, metadata.accountId, metadata.account_id].find(
            (entry): entry is string => typeof entry === "string" && entry !== "",
          );
          const credential: ChatgptCredential = { accessToken: value.access, expiresAt: value.expires };
          return accountId ? { ...credential, accountId } : credential;
        } catch {
          return undefined;
        }
      },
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
      commandcodeAccounts: Array.isArray(options.commandcodeAccounts)
        ? (options.commandcodeAccounts as Array<Record<string, unknown>>)
            .filter((entry) => typeof entry?.id === "string" && entry.id !== "")
            .map((entry) => ({
              id: String(entry.id),
              label: typeof entry.label === "string" ? entry.label : undefined,
              apiKeyEnv: typeof entry.apiKeyEnv === "string" ? entry.apiKeyEnv : undefined,
              keyFile: typeof entry.keyFile === "string" ? entry.keyFile : undefined,
              authFile: typeof entry.authFile === "string" ? entry.authFile : undefined,
            }))
        : undefined,
      chatgptAccounts: Array.isArray(options.chatgptAccounts)
        ? (options.chatgptAccounts as Array<Record<string, unknown>>)
            .filter((entry) => typeof entry?.id === "string" && entry.id !== "")
            .map((entry) => ({
              id: String(entry.id),
              label: typeof entry.label === "string" ? entry.label : undefined,
              useOpencode: entry.useOpencode === true,
              codexDir: typeof entry.codexDir === "string" ? entry.codexDir : undefined,
              authFile: typeof entry.authFile === "string" ? entry.authFile : undefined,
            }))
        : undefined,
      nanApiBase: typeof options.nanApiBase === "string" ? options.nanApiBase : undefined,
      enabled: Array.isArray(options.enabled) ? (options.enabled as string[]) : undefined,
    };

    // Whether OpenCode itself holds an OpenAI sign-in, which the ChatGPT reader can borrow.
    const openaiConnected = async (): Promise<boolean> => {
      try {
        return (await ctx.integration.connection.active("openai")) != undefined;
      } catch {
        return false;
      }
    };

    const registration = await ctx.rpc.register(UsageRpc, {
      report: async (input) => {
        const force = (input as { force?: boolean } | undefined)?.force === true;
        return { report: await collectUsage(collect, force) };
      },
      setup: async () => ({ openai: await openaiConnected() }),
    });

    return () => {
      void registration.dispose();
    };
  },
});
