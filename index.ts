import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { Plugin } from "@opencode/plugin";
import { LABEL_MAX, UsageRpc } from "./rpc.ts";
import type { UsageCost, UsageReport } from "./rpc.ts";
import { applyLabels, labelKey, LABEL_PREFIX } from "./src/quota/labels.ts";
import { applyCosts, costKey, COST_PREFIX, parseCost, renewalKey, RENEWAL_PREFIX } from "./src/quota/pricing.ts";
import { collectUsage } from "./src/quota/index.ts";
import { createPaceStore, resolveHistoryFile } from "./src/pace.ts";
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
      tarkaAccounts: Array.isArray(options.tarkaAccounts)
        ? (options.tarkaAccounts as Array<Record<string, unknown>>)
            .filter((entry) => typeof entry?.id === "string" && entry.id !== "")
            .map((entry) => ({
              id: String(entry.id),
              label: typeof entry.label === "string" ? entry.label : undefined,
            }))
        : undefined,
      nanApiBase: typeof options.nanApiBase === "string" ? options.nanApiBase : undefined,
      enabled: Array.isArray(options.enabled) ? (options.enabled as string[]) : undefined,
    };

    // The daily budget history: a small JSON file of daily high-water marks. Point historyFile at a
    // folder a cloud service syncs to keep one history across machines; false keeps it in memory.
    const historyFile = resolveHistoryFile(options.historyFile);
    const pace = createPaceStore(historyFile);
    const withPace = (report: UsageReport): Promise<UsageReport> => pace.apply(report, Date.now());

    // Whether OpenCode itself holds an OpenAI sign-in, which the ChatGPT reader can borrow.
    const openaiConnected = async (): Promise<boolean> => {
      try {
        return (await ctx.integration.connection.active("openai")) != undefined;
      } catch {
        return false;
      }
    };

    // The plugin's own release, read from the package it runs from, so the settings page never guesses.
    const pluginVersion = (): string => {
      try {
        const raw = readFileSync(new URL("./package.json", import.meta.url), "utf8");
        const parsed = JSON.parse(raw) as { version?: unknown };
        return typeof parsed.version === "string" ? parsed.version : "unknown";
      } catch {
        return "unknown";
      }
    };

    // Whether the Codex CLI is on this machine: a binary on PATH, or its sign-in file.
    const codexInstalled = (): boolean => {
      const home = process.env.CODEX_HOME || join(homedir(), ".codex");
      if (existsSync(join(home, "auth.json"))) return true;
      const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
      for (const dir of (process.env.PATH || "").split(delimiter)) {
        for (const ext of exts) if (dir && existsSync(join(dir, "codex" + ext))) return true;
      }
      return false;
    };

    // The names the user chose for an account, kept in the plugin's own store: keying on the account's
    // provider and id never touches a provider's files, and clearing one falls back to the configured label.

    const readLabels = async (): Promise<Map<string, string>> => {
      const labels = new Map<string, string>();
      let after: string | undefined;
      for (let page = 0; page < 5; page++) {
        const scan = await ctx.storage.scan({ prefix: LABEL_PREFIX, after, limit: 200 });
        for (const entry of scan.entries) {
          if (typeof entry.value === "string" && entry.value !== "") labels.set(entry.key.slice(LABEL_PREFIX.length), entry.value);
        }
        if (scan.next === undefined) break;
        after = scan.next;
      }
      return labels;
    };

    // Prices and renewal dates the user typed in Settings, in the same store as the names: one key
    // per account, so a provider's own files are never touched.
    const scanStore = async (prefix: string): Promise<Array<{ key: string; value: unknown }>> => {
      const out: Array<{ key: string; value: unknown }> = [];
      let after: string | undefined;
      for (let page = 0; page < 5; page++) {
        const scan = await ctx.storage.scan({ prefix, after, limit: 200 });
        for (const entry of scan.entries) out.push({ key: entry.key.slice(prefix.length), value: entry.value });
        if (scan.next === undefined) break;
        after = scan.next;
      }
      return out;
    };

    const readPrices = async (): Promise<Map<string, UsageCost>> => {
      const prices = new Map<string, UsageCost>();
      for (const entry of await scanStore(COST_PREFIX)) {
        const cost = parseCost(entry.value);
        if (cost) prices.set(entry.key, cost);
      }
      return prices;
    };

    const readRenewals = async (): Promise<Map<string, string>> => {
      const renewals = new Map<string, string>();
      for (const entry of await scanStore(RENEWAL_PREFIX)) {
        if (typeof entry.value === "string" && entry.value !== "") renewals.set(entry.key, entry.value);
      }
      return renewals;
    };

    const withDetails = async (report: UsageReport): Promise<UsageReport> =>
      applyCosts(applyLabels(report, await readLabels()), await readPrices(), await readRenewals());

    const registration = await ctx.rpc.register(UsageRpc, {
      report: async (input) => {
        const force = (input as { force?: boolean } | undefined)?.force === true;
        return { report: await withPace(await withDetails(await collectUsage(collect, force))) };
      },
      rename: async (raw) => {
        const input = raw as { provider: string; id: string; label: string };
        const provider = input.provider.slice(0, 64);
        const id = input.id.slice(0, 256);
        // One line, no control characters: the name is drawn in a card, not stored as a file.
        const label = input.label.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, LABEL_MAX);
        if (label === "") await ctx.storage.remove(labelKey(provider, id));
        else await ctx.storage.set(labelKey(provider, id), label);
        return { report: await withPace(await withDetails(await collectUsage(collect, false))) };
      },
      cost: async (raw) => {
        const input = raw as { provider: string; id: string; amount?: number; currency?: string; renewsAt?: string; clearPrice?: boolean };
        const provider = input.provider.slice(0, 64);
        const id = input.id.slice(0, 256);
        if (input.clearPrice === true) {
          await ctx.storage.remove(costKey(provider, id));
        } else if (input.amount !== undefined && Number.isFinite(input.amount)) {
          const amount = Math.round(Math.max(0, input.amount) * 100) / 100;
          const stored = (await readPrices()).get(provider + ":" + id);
          const currency = (input.currency ?? stored?.currency ?? "EUR").trim().slice(0, 8) || "EUR";
          await ctx.storage.set(costKey(provider, id), JSON.stringify({ amount, currency, period: "month" }));
        }
        if (input.renewsAt !== undefined) {
          const date = input.renewsAt.trim().slice(0, 32);
          if (date === "") await ctx.storage.remove(renewalKey(provider, id));
          else await ctx.storage.set(renewalKey(provider, id), date);
        }
        return { report: await withPace(await withDetails(await collectUsage(collect, false))) };
      },
      setup: async () => ({
        openai: await openaiConnected(),
        codex: codexInstalled(),
        version: pluginVersion(),
        historyFile: historyFile ?? "",
      }),
    });

    return () => {
      void registration.dispose();
    };
  },
});
