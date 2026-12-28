# Releasing Plan Meter

How versions work, how a release is cut, and what a user sees after one. The plugin has two halves that always
ship together: the desktop window plugin in `rune/` (`plugin.toml` + `init.js`) and the server plugin in
`index.ts`.

## Two version numbers, two jobs

| Number | Where | Means |
| --- | --- | --- |
| `version` | `package.json` and `rune/plugin.toml` | The plugin's own release, plain semver. Both files carry the same value and are bumped together. |
| `contract` | `rune/plugin.toml` | The app contract the window plugin targets, such as `1.21`. It is `MAJOR.MINOR`, only grows inside a major, and a 1.x host runs any 1.x plugin. |

The app compares `contract` with its own: same major loads; a plugin that asks for a newer minor loads with one
console warning; only contract 2.0 may break a plugin. There is no "minimum app version" field, so compatibility is
read from `contract` (and, for a package, from the version the user pinned or the range they follow).

The manifest also limits where the plugin runs: `os` (all by default), `channels` (`local`, `dev`, `beta`, `prod`;
omitted means every channel), `capabilities`, `authors`, `homepage`, `license`.

## What changed, when

| Plugin | `contract` | What it needs from the app |
| --- | --- | --- |
| 1.13.0 | 1.21 | No new host API: daily budgets are computed on the server and drawn with plain `ui.box`/`ui.col`; the `setup` RPC gained `historyFile` and there is a `cost` RPC |
| 1.7.0 | 1.21 | `./gui-experimental` resolving to `plugin.toml`, `AddSettingsPage`, `PanelSpec.launcher`, `ctx.storage`, `Slot("session.header")` |
| 1.6.x | 1.21 | `ctx.CreateEditor`, `ui.field`, `ui.iconButton` |
| 1.5.x | 1.21 | `ui.col({ scrollY, maxH })`, `System.CopyText`, `Rpc` with `server-write` |
| 1.4.x | 1.20+ | the capability gate: `capabilities = ["server-write"]` for its own RPC POST |
| 1.3.0 | ≤1.19 | the last release for Rune builds that predate the gate |

## Cut a release

1. Decide the bump from what changed: a fix is a patch, a new provider or surface is a minor, anything a user
   must act on to keep working is a major.
2. Set the same `version` in `package.json` and `rune/plugin.toml`, then refresh the lock:
   `npm install --package-lock-only --no-audit --no-fund`.
3. Add the entry at the top of `CHANGELOG.md`, with what changed and whether the user must re-approve.
4. Run the checks in order: `npm run typecheck`, `node --check rune/init.js`, `npm run check:pace`,
   `PLAN_METER_OPTIONS='{}' node scripts/smoke.ts`, then a headless render with `--plugin-dir <repo>/rune` for
   anything under `rune/`.
5. Commit as a work unit and tag it: `git tag -a v1.7.0 -m "1.7.0"`. Pushing is the maintainer's call.
6. Publish by one of two routes:
   - **Git**: nothing to publish. A user lists `github:ivan-cavero/opencode-plan-meter#main` (or a Git
     `semver:` range) and follows that branch or range.
   - **npm**: `npm publish`. A user lists `opencode-plan-meter@^1.7.0`.

## What the user gets

| Their entry | On startup and every 24 hours |
| --- | --- |
| `opencode-plan-meter@^1.7.0`, `@~1.7.0`, `@latest`, `@1.x`, a Git branch, a Git `semver:` range | OpenCode checks, installs a newer version inside the range and reloads; a version that fails to load keeps the previous one running |
| A bare name, an exact version, a tag, or a commit hash | Stays pinned; `opencode plugin check` reports an update and `opencode plugin update` installs it |

Updates that change a file still ask **Enable** in Settings › Extensions › Plugins, because the app's approval
covers the plugin's files as they are. A user who wants no prompts at all pins an exact version.

## Compatibility, visible to the user

- Settings › Extensions › Plugins lists the plugin with its state: active, failed with a reason, or not loaded.
- A plugin whose `os` leaves out the platform does not run and keeps its row with "Not available on this system".
- `opencode plugin list` shows each package with source, version and whether it is outdated.
- The Plans panel shows a provider that is set up but unreadable as a card with the reason; a provider with no
  credential source at all is hidden and lives in Settings › Subscription usage.