// Shared helpers for the install scripts. Plain Node (>= 18), no dependencies, any OS.
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmdirSync, copyFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** `--key value` and `--flag` arguments. */
export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

/** Where OpenCode keeps opencode.json. */
export function opencodeConfigDir(platform = process.platform, env = process.env, home = homedir()) {
  if (env.OPENCODE_CONFIG_DIR) return env.OPENCODE_CONFIG_DIR;
  if (platform === "linux" && env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "opencode");
  return join(home, ".config", "opencode");
}

/** The folder OpenCode Dev (formerly OpenCode Rune) scans for installed plugins: its <data> dir (XDG data on Linux, not XDG config). */
export function runePluginsDir(platform = process.platform, env = process.env, home = homedir()) {
  if (platform === "win32") return join(env.APPDATA || join(home, "AppData", "Roaming"), "rune-opencode", "plugins");
  if (platform === "darwin") return join(home, "Library", "Application Support", "rune-opencode", "plugins");
  return join(env.XDG_DATA_HOME || join(home, ".local", "share"), "rune-opencode", "plugins");
}

/** Where the Open Design app puts `vela`; the first existing path wins. Linux paths are best guesses. */
export function velaCandidates(platform = process.platform, env = process.env, home = homedir()) {
  const out = [];
  if (env.VELA_BIN) out.push(env.VELA_BIN);
  for (const entry of (env.PATH || "").split(delimiter)) {
    if (!entry) continue;
    out.push(join(entry, "vela"), join(entry, "vela.exe"));
  }
  const rel = join("resources", "open-design", "bin");
  if (platform === "win32") {
    const local = env.LOCALAPPDATA || join(home, "AppData", "Local");
    out.push(join(local, "Programs", "Open Design", rel, "vela.exe"), join(env.PROGRAMFILES || "C:\\Program Files", "Open Design", rel, "vela.exe"));
  } else if (platform === "darwin") {
    out.push("/Applications/Open Design.app/Contents/Resources/open-design/bin/vela", join(home, "Applications", "Open Design.app", "Contents", "Resources", "open-design", "bin", "vela"));
  } else {
    for (const base of ["/opt/Open Design", "/opt/open-design", "/usr/lib/open-design", "/usr/lib/Open Design", join(home, ".local", "share", "Open Design"), join(home, ".local", "share", "open-design")]) out.push(join(base, rel, "vela"));
  }
  return out;
}

export const findVela = (override) => (override ? [override] : velaCandidates()).find((path) => existsSync(path)) ?? null;

const samePath = (a, b) => {
  const norm = (p) => resolve(String(p)).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};

export function readConfig(path) {
  if (!existsSync(path)) return { $schema: "https://opencode.ai/config.json" };
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(path + " is not plain JSON (comments?). Edit it by hand, see README.md, section Manual install.");
  }
}

export function writeConfig(path, json) {
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) copyFileSync(path, path + ".bak");
  writeFileSync(path, JSON.stringify(json, null, 2) + "\n");
}

/** Index of this repo's entry in `plugins` (a path string or a { package, options } object), or -1. */
export const findEntry = (plugins) =>
  plugins.findIndex((entry) => (typeof entry === "string" && samePath(entry, repoRoot)) || (entry && typeof entry === "object" && typeof entry.package === "string" && samePath(entry.package, repoRoot)));

/** Makes `link` a directory link to `target`. Refuses to replace a real directory. */
export function linkDir(target, link) {
  mkdirSync(dirname(link), { recursive: true });
  let stat = null;
  try { stat = lstatSync(link); } catch {}
  if (stat) {
    if (!stat.isSymbolicLink()) throw new Error(link + " exists and is not a link. Move it away first.");
    removeLink(link);
  }
  symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
}

/** Removes a link without touching what it points to. Returns the old target, or null if absent. */
export function removeLink(link) {
  let stat = null;
  try { stat = lstatSync(link); } catch { return null; }
  if (!stat.isSymbolicLink()) throw new Error(link + " is not a link; left alone.");
  const target = readlinkSync(link);
  try { unlinkSync(link); } catch { rmdirSync(link); } // Windows junctions need rmdir
  return target;
}
