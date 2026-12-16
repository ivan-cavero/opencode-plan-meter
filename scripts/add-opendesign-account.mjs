#!/usr/bin/env node
// Adds another OpenDesign account: signs it in to its own folder and registers a card.
//   node scripts/add-opendesign-account.mjs --id work [--label "OpenDesign work"] [--home <dir>]
//                                           [--vela <path>] [--config-dir <dir>] [--no-login]
// vela login prints a link and a code: open the link in a private window so the browser's existing
// Open Design session is not reused, then approve it with the account to add.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { findEntry, findVela, opencodeConfigDir, parseArgs, readConfig, repoRoot, writeConfig } from "./lib.mjs";

try {
  const args = parseArgs(process.argv.slice(2));
  const id = String(args.id || "");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    console.error('Usage: node scripts/add-opendesign-account.mjs --id <lowercase-id> [--label "..."] [--home <dir>] [--vela <path>]');
    process.exit(2);
  }
  const label = String(args.label || "OpenDesign " + id);
  const home = String(args.home || join(homedir(), ".plan-meter", "opendesign-" + id));
  const configPath = join(String(args["config-dir"] || opencodeConfigDir()), "opencode.json");

  const config = readConfig(configPath);
  const plugins = Array.isArray(config.plugins) ? config.plugins : [];
  const index = findEntry(plugins);
  if (index < 0) throw new Error("Plan Meter is not registered in " + configPath + ". Run: node scripts/install.mjs");
  const existing = plugins[index]?.options?.opendesignAccounts ?? [];
  if (existing.some((account) => account?.id === id)) throw new Error("An account with id '" + id + "' already exists in the options.");

  // 1. Sign in with this account's own session folder. Vela keeps its session under the home folder.
  if (!args["no-login"]) {
    const vela = findVela(typeof args.vela === "string" ? args.vela : undefined);
    if (!vela) throw new Error("vela not found. Install Open Design, or pass --vela <path> (or set VELA_BIN).");
    mkdirSync(home, { recursive: true });
    const result = spawnSync(vela, ["login"], { stdio: "inherit", env: { ...process.env, USERPROFILE: home, HOME: home } });
    if (result.status !== 0) throw new Error("vela login failed.");
  }

  // 2. Register the card in the plugin options.
  const entry = typeof plugins[index] === "string" ? { package: plugins[index], options: {} } : plugins[index];
  entry.options = { ...(entry.options ?? {}), opendesignAccounts: [...existing, { id, label, home }] };
  plugins[index] = entry;
  config.plugins = plugins;
  writeConfig(configPath, config);

  console.log("Added '" + label + "' (" + home + "). Backup: opencode.json.bak");
  if (existing.length === 0) {
    console.log("Note: with a list of accounts, only listed accounts get a card. Add an entry without home for the");
    console.log('account signed in to the Open Design app too, e.g. { "id": "main", "label": "OpenDesign main" }.');
  }
  console.log("Restart the OpenCode server (or OpenCode Dev) to apply.");
} catch (error) {
  console.error("Error: " + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
