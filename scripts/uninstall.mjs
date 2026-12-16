#!/usr/bin/env node
// Removes Plan Meter's registration and the OpenCode Dev plugin link. Leaves this folder untouched.
//   node scripts/uninstall.mjs [--config-dir <dir>] [--rune-dir <dir>]
import { join } from "node:path";
import { findEntry, opencodeConfigDir, parseArgs, readConfig, removeLink, runePluginsDir, writeConfig } from "./lib.mjs";

try {
  const args = parseArgs(process.argv.slice(2));
  const configPath = join(String(args["config-dir"] || opencodeConfigDir()), "opencode.json");
  const link = join(String(args["rune-dir"] || runePluginsDir()), "usage-meter");

  if (removeLink(link) !== null) console.log("Removed " + link);

  const config = readConfig(configPath);
  const plugins = Array.isArray(config.plugins) ? config.plugins : [];
  const index = findEntry(plugins);
  if (index >= 0) {
    config.plugins = plugins.filter((_, i) => i !== index);
    writeConfig(configPath, config);
    console.log("Removed server plugin from " + configPath + " (backup: opencode.json.bak)");
  }
  console.log("Restart OpenCode Dev to finish.");
} catch (error) {
  console.error("Error: " + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
