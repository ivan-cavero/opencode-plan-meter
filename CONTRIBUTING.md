# Contributing to OpenCode Plan Meter

Thanks for helping. This guide covers the layout, the local loop, and how to add a provider.

## Layout

```
index.ts              Server plugin: registers the usage RPC
rpc.ts                RPC contract (JSON Schema): the only shape that crosses to the window
src/quota/index.ts    Runs the readers in parallel, 90 s cache, one in-flight read
src/quota/types.ts    Shared helpers (ok/failed builders, prune, ISO parsing)
src/quota/<name>.ts   One reader per provider
rune/plugin.toml      Window plugin manifest (contract 1.21, capabilities = ["server-write"])
rune/init.js          The "Plans" side panel and the header rings (see docs/dev-ui.md)
rune/icons/*.svg      Provider marks, drawn with currentColor
docs/                 Per-provider guides (docs/opendesign.md)
scripts/              install / uninstall / add-opendesign-account / add-nan-account (.mjs, any OS; .ps1 wrappers) and smoke test
```

## Local loop

1. Install as described in the README. The install script links your clone, so edits apply directly.
2. Server part: after editing `index.ts` or `src/`, save; OpenCode reloads watched local plugins. If it does not,
   run `opencode reload` or `opencode service restart`.
3. Window part: after editing `rune/`, use *Settings → Extensions → Plugins → Subscription usage → Reload*.
   The app approves a plugin's exact files by SHA-256, so the first launch after an edit asks *Enable plugin
   "Subscription usage"?* again — answer **Enable**. A development build (`--plugin-hot` or `--plugin-dir`)
   reloads on save but makes the same trust decision on first run.
4. Run the checks before opening a PR:

   ```powershell
   npm install
   npm run typecheck
   node scripts/smoke.ts   # Node 24+, or bun
   ```

You can render the panel without touching your running app, with the app's headless renderer. The
downloadable dev build (branded *OpenCode Dev*) runs the AppImage directly; the binary inside it is
`opencode-dev`:

```sh
./opencode-desktop-linux-x86_64.AppImage --scene session --at 3 --settle --snap panel.png --plugin-dir ./rune
```

`--plugin-dir` loads the folder as a development plugin: full host capabilities, no trust prompt, so it is
the way to see a half-written panel before it is installed under `rune-opencode/plugins`.

The demo scene has no server, so the panel shows its error state; that still proves the JavaScript code loads and draws.

## Adding a provider

1. Create `src/quota/<provider>.ts` exporting `read<Provider>(options): Promise<UsageAccount>`.
   - A reader may return one account or a list (OpenDesign returns one card per configured account).
   - Build results with `ok({...})` and `failed(id, provider, label, note)` from `types.ts`.
   - Only report numbers the provider states. Never derive a percentage from local token counts.
   - Identify windows by kind or duration, never by array position.
   - Keep secrets inside the function. Never put a token in `note` or in an error message.
   - Use `AbortSignal.timeout(...)` for HTTP and `execFile` (no shell) for CLIs.
   - Export the pure parse function separately so it can be tested without network.
2. Add one entry to `PROVIDER_GUIDES` in `rune/init.js` (label, summary, needs, setup command, multi-account
   note, agent steps): the Add provider panel, its copyable prompt and the status chips all read from there.
3. When the provider has no credential source at all, return `failed(..., { configured: false })` instead of a
   warning: the window hides those accounts and the Add provider panel carries the setup steps.
4. A new surface is a new `prefs` key with its `ui.switch` row, and every contribution it needs checks that key in
   `enabled` or in its render: a contribution registered once cannot be removed later.
5. Renaming needs nothing: the server keys a stored name by `provider:id` and overrides `label`, so a new
   reader works as long as its account ids are unique within the provider.
6. Add one entry to `PROVIDERS` in `src/quota/index.ts`: `id`, `provider`, `label`, `aliases` (for the
   `enabled` option), `icon`, optional brand `color`, and `read`. The card takes the icon and tint from the
   server.
7. Add the icon as `rune/icons/<icon>.svg` (single colour, `fill="currentColor"`, a `viewBox`).
8. Document it in the README table and in `docs/`.

## Changing the RPC

`rpc.ts` is validated on output: an optional field must be **absent**, not `undefined` (`prune()` in
`types.ts` handles that). If you add a field, add it to both the TypeScript type and the schema, and keep
`additionalProperties: false`.

## Style

- TypeScript: strict mode, small pure functions, no `any` in new public types.
- Window plugin: CommonJS JavaScript (Psychoscript). Render functions must not yield, so do network work in `task.spawn` or handlers.
- Scripts and server code must work on Windows, Linux and macOS: no hard-coded drive letters or `\\`, build paths with `node:path`, and keep per-OS paths in one place.
- Commits: short imperative subject (`Add Gemini reader`, `Fix weekly reset parsing`).

## Pull requests

- One topic per PR. Include a screenshot when the panel changes.
- Describe how you tested (which accounts, which OS).
- Never paste real tokens, cookies or raw API responses containing account identifiers in issues or PRs.

## Reporting bugs

Open an issue with your OS, the OpenCode Desktop (dev) version (*Settings → About*), what the card shows, and the output
of `bun scripts/smoke.ts` (it contains no secrets).
