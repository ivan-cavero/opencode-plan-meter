#!/usr/bin/env node
// function main
// Registers the server plugin in opencode.json and links the OpenCode Dev window plugin. Windows, Linux, macOS.
//   node scripts/install.mjs [--config-dir <dir>] [--rune-dir <dir>]
import { join } from "node:path";
import { findEntry, linkDir, opencodeConfigDir, parseArgs, readConfig, repoRoot, runePluginsDir, writeConfig } from "./lib.mjs";

try {
  const args = parseArgs(process.argv.slice(2));
  const configPath = join(String(args["config-dir"] || opencodeConfigDir()), "opencode.json");
  const runeDir = String(args["rune-dir"] || runePluginsDir());

  // 1. Server part: add this folder to the global plugins list.
  const config = readConfig(configPath);
  const plugins = Array.isArray(config.plugins) ? config.plugins : [];
  if (findEntry(plugins) >= 0) {
    console.log("Server plugin already registered in " + configPath);
  } else {
    config.plugins = [...plugins, repoRoot];
    writeConfig(configPath, config);
    console.log("Registered server plugin in " + configPath + " (backup: opencode.json.bak)");
  }

  // 2. Window part: link rune/ where OpenCode Dev looks for user plugins.
  const link = join(runeDir, "usage-meter");
  linkDir(join(repoRoot, "rune"), link);
  console.log("Linked " + link + " -> " + join(repoRoot, "rune"));

  console.log("\nDone. Quit OpenCode Dev completely and reopen it, then choose Enable when it asks to enable");
  console.log("the 'Subscription usage' plugin (Settings > Extensions > Plugins), then open the Plans tab");
} catch (error) {
  console.error("Error: " + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
