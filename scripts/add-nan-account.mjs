#!/usr/bin/env node
// Adds another NaN account: registers one member API key as its own card. The key itself is never
// copied or printed: the account points at the environment variable or key file that already holds it.
//   node scripts/add-nan-account.mjs --id work --label "NaN work" --file ~/.plan-meter/nan-work.key
//   node scripts/add-nan-account.mjs --id work --env NAN_API_KEY_WORK
// Generate the key at cloud.nan.builders (user settings, "API Keys"), keep it in a mode-0600 file.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { findEntry, opencodeConfigDir, parseArgs, readConfig, writeConfig } from "./lib.mjs";

try {
  const args = parseArgs(process.argv.slice(2));
  const id = String(args.id || "");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    console.error('Usage: node scripts/add-nan-account.mjs --id <lowercase-id> [--label "..."] (--file <key-file> | --env <VAR_NAME>)');
    process.exit(2);
  }
  const label = String(args.label || "NaN " + id);
  const configPath = join(String(args["config-dir"] || opencodeConfigDir()), "opencode.json");

  const fromEnv = typeof args.env === "string" ? args.env : "";
  const fromFile = typeof args.file === "string" ? args.file : "";
  if (!fromEnv && !fromFile) {
    throw new Error("Say where the key lives: --file <key-file> or --env <VAR_NAME>. There is no inline-key option.");
  }
  if (fromEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(fromEnv)) {
    throw new Error("--env must be an environment variable name, e.g. NAN_API_KEY_WORK.");
  }
  let keyFile;
  if (fromFile) {
    const expanded = fromFile === "~" || fromFile.startsWith("~/") || fromFile.startsWith("~\\")
      ? join(homedir(), fromFile.slice(1))
      : fromFile;
    if (!existsSync(expanded)) {
      throw new Error("Key file not found: " + expanded + ". Generate a member key at cloud.nan.builders and save it there first (mode 0600).");
    }
    keyFile = resolve(expanded);
  }

  const config = readConfig(configPath);
  const plugins = Array.isArray(config.plugins) ? config.plugins : [];
  const index = findEntry(plugins);
  if (index < 0) throw new Error("Plan Meter is not registered in " + configPath + ". Run: node scripts/install.mjs");
  const existing = plugins[index]?.options?.nanAccounts ?? [];
  if (existing.some((account) => account?.id === id)) throw new Error("An account with id '" + id + "' already exists in the options.");

  const entry = typeof plugins[index] === "string" ? { package: plugins[index], options: {} } : plugins[index];
  const account = fromEnv ? { id, label, apiKeyEnv: fromEnv } : { id, label, keyFile };
  entry.options = { ...(entry.options ?? {}), nanAccounts: [...existing, account] };
  plugins[index] = entry;
  config.plugins = plugins;
  writeConfig(configPath, config);

  console.log("Added '" + label + "' (" + (fromEnv ? "$" + fromEnv : keyFile) + "). Backup: opencode.json.bak");
  if (existing.length === 0) {
    console.log("Note: with a list of accounts, only listed accounts get a card (the default NAN_API_KEY account drops off).");
  }
  console.log("Restart the OpenCode server (or OpenCode Dev) to apply.");
} catch (error) {
  console.error("Error: " + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
