# OpenCode Dev UI notes

What was learned while building the Plans panel and the header rings of the OpenCode Desktop window plugin.
Read this before changing `rune/init.js`. The app in the dev channel is branded *OpenCode Dev*; it was called
*OpenCode Rune* until December 2025 and still stores plugins under the `rune-opencode` data folder.

What was learned while building the Plans panel and the header rings. Read this before changing `rune/init.js`.

## Where things live

| Piece | OpenCode Desktop API | File |
| --- | --- | --- |
| Plans tab | `ctx.AddPanel` | `rune/init.js`, `render` of panel `main` |
| Header rings | `ctx.AddSlot({ at: "session.header" })` | `ringNode`, `accountMark` |
| Hover card | A pinned child of the rings row | `plansCard` |
| Provider icons | `rune/icons/<name>.svg`, any `ui.icon(<name>)` | account `icon` and `color` come from the server |
| Saved selection | `store.Value("ring")`, declared in `plugin.toml` | `pick` |

## Data flow

The window half never holds credentials. A loop calls the server's `usage.report` RPC every 60 seconds
(`server.RequestAsync("POST", "/api/rpc/usage/report", ...)`) and stores the report in a memory store. Both the
panel and the rings read that one store. The first failures while the server starts are retried quietly; the error
shows after three in a row.

## Why the card is a pinned child

`Popover.Open` needs an `anchorKey` of an element in the plugin's own tree. Keys of header and composer nodes are
not resolvable: the app logs `could not resolve anchor` and draws nothing. So the card is a `ui.box` with `pin`
inside the rings row. It is not clipped by the header, opens on hover, and closes 0.45 s after the pointer leaves
both the rings and the card (`closeSoon`).

## Daily budget (pace)

The pacing math and the history live on the **server** (`src/pace.ts`), not in `rune/init.js`, because window stores
are per machine and the history must outlive them and sync across PCs. `index.ts` wraps every `report` and `rename`
reply with `pace.apply`, which loads and merges the history file, records today's high-water mark and attaches a
`pace` object to each window of two days or more (`window.pace`, typed and schema-checked in `rpc.ts`). Five-hour
windows never get one. History keys are `provider:accountId:windowId`; the file is read before each report and
written atomically (temp file plus rename) only when something changed, and merges take the highest reading per
day and the lowest starting reading.

`rune/init.js` only draws it: `meter(key, w, width, nowSeconds, paceMode)` appends `paceBlock` (a divider, the
Daily budget header with its status, three columns: today, safe per day, tomorrow, and a full-width seven-day bar
strip) for the first paced window of a card (`paceMode === "full"`), `paceLine` (one line)
for further windows and the header card's Plans selector, and nothing when the **Daily budget** switch is off
(`prefs.pace !== false`, on by default). `card(account, width, nowSeconds, rename, opts)` takes `opts.pace`, and
both call sites pass the switch. The Settings About block shows `setup.historyFile` (empty when `historyFile: false`)
with a **Copy path** button. `scripts/pace-check.ts` (`npm run check:pace`) checks the math, the high-water merge
and the file store without a network.

## Placements that were tried

| Place | Result |
| --- | --- |
| `session.header` | Used. Right beside the context meter with `order` <= 0 |
| `window.bottom` | Shows in every view, but is a full-width bar that pushes the content up. Rejected |
| `new-session.composer.after` | Shows on the new-session screen, under the composer. Rejected: a second spot to maintain |
| Composer pill (`AddComposerPill`) | Native popover, but it does not show on a new session |
| Titlebar pill (`AddTitlebarItem`) | Icon and tooltip only: no drawn ring, no popover |
| `window.overlay` | Overlaps the tabs; position depends on the window |

## Gotchas

- `ui.spacer` grows to fill free space. For a fixed gap use `ui.box({ w: N, h: N })`.
- A checkbox inside a pressable row: `ui.checkbox({ text: "", checked: ..., presentation: true })`.
- Fixed-colour SVGs are kept as is; `currentColor` follows the theme.
- Render functions must not yield. Network work goes in `task.spawn` or handlers.
- Persisted stores must be declared in `plugin.toml` (`[[stores]]`).
- The header card lists only `ringAccounts` — accounts with a 5-hour or weekly window. A wallet-only account or a
  provider with no credentials has nothing to draw in the header, and its note belongs to the Plans panel.
- Both contributions are opt-in. `PanelSpec.launcher: false` keeps the Plans panel out of the **+** menu and the
  New tab view, and the *Open usage panel* command still opens it. Add provider is not a panel at all: it is
  `ctx.AddSettingsPage({ id: "add" })`, opened with `Layout.OpenSettings("add")` from the card button and from the
  *Set up a usage provider* command (`bind: "mod+shift+y"`). Both commands show in *Settings → Shortcuts*, so the
  user rebinds them there; a plugin never overrides what the user bound.
- The **Subscription usage** page (`id: "add"`) is the plugin's Settings surface: a `ui.segmented` bar over one
  column of native `ui.settingsList`/`ui.settingsRow` groups, with three tabs in the memory store `settings-tab`:
  `accounts` (default: compact account rows with limits, price and an **Edit price** button, total per currency at
  top), `general` (SURFACES switches, history path and privacy/version) and `setup` (`guidesSection` in one
  column, never side by side with accounts). "Add provider" buttons set `settingsTab` to `setup` before
  `layout.OpenSettings("add")`. **Edit price** opens a real modal via `ctx.AddDialog({ id: "usage-account-edit" })`
  and `ctx.GetService("Dialog").Open(...)` (editors `modalNameEditor`, `priceEditor`, `dateEditor`; closes with
  `Dialog.Close()` only after `saveCost` succeeds). Setting a price to 0 stores a free price that beats presets.
- The switches and the panels read one stored value, `prefs` (`[[stores]]` scope `global`): `PanelSpec.enabled`
  is a function, so a switch withdraws a panel completely, while its command carries the same `enabled`. The
  header slot renders `null` when the rings are off. A finished contribution cannot be re-added later, so every
  contribution is registered always and only its visibility is reactive.
- Its provider blocks are data, not code: `PROVIDER_GUIDES` at the top of `init.js` holds each
  provider's summary, needs, setup command, multi-account note and agent steps; `aiPrompt()` composes the text the
  **Copy AI prompt** button puts on the clipboard with `System.CopyText` (writing the clipboard needs no capability;
  reading it does).
- A report account with `configured: false` has no credential source at all. It is hidden from the Plans panel and
  from `ringAccounts` instead of drawn as a warning, so setup guidance lives only in the Subscription usage page.
- The empty state is two slots, gated by one pure function. `needsSetup(report)` is true only when every account
  carries `configured: false` (or the report lists none): a configured account that fails is not onboarding.
  `window.bottom` draws the full-width strip (with **Later**, kept in `prefs.dismissSetup`) and `session.header`
  draws the **Set up usage** button where the rings would be, which respects the `prefs.rings` switch. Both call
  `Layout.OpenSettings("add")`. `window.bottom` is used because `home.main` and `new-session.composer.after` did
  not render on the build's new-session screen; the strip is in every window whatever screen it shows.
- Renaming lives in the Plans panel: one `ctx.CreateEditor("")` at setup is the single name field, and
  `store.Memory("rename", { key: null })` holds the `provider:id` being typed. The card draws that field
  in place of its header row while it is the one being edited, and the server's `rename` RPC answers with
  the whole report so the cards redraw without a second round trip. `ctx.storage`, under a `label:` prefix,
  is the only place a name is kept.
- The card's account list is a `ui.col({ scrollY: true, maxH: CARD_MAX_H })`. A pinned card has no window size to
  ask for, so the cap is a constant tuned to the shortest supported pane (~340 pt of list); the title, the auto
  row and the "Open Plans panel" button stay outside the scrolling list so they never move.

## Two install routes

| Route | Entry | Updates |
| --- | --- | --- |
| Folder | `<data>/plugins/usage-meter` linked to this repo's `rune/`, plus the server half in `opencode.json` | None: the app keeps the approval against the files' SHA-256, so any edit asks **Enable** again |
| Package | one entry in `opencode.json`: `opencode-plan-meter@^1.7.0`, `github:...#main`, or the local directory | A spec that names what to follow is checked on startup and every 24 hours, installed and reloaded; a version that fails to load keeps the previous one |
| Development | `--plugin-dir <repo>/rune` | The app runs it without asking, and reloads on save with `--plugin-hot` |

`package.json` exports both halves: `.` is `index.ts` (the server) and `./gui-experimental` points at `rune/plugin.toml`.
The app resolves that manifest to its own directory, so the `rune/` folder beside it is the plugin's folder, and the
revision it records is a hash of the package version and the manifest. `GET /api/plugin/gui?id=usage-panel` answers
`{ directory, manifest, revision, options }` for exactly that entry, which is what the desktop's main process reads.

A `./gui-experimental` that points at a `.cjs` bundle is this build's legacy path and is rejected. The Solid SDK under
`@opencode/plugin/gui` documented at opencode.ai is newer than the app build this repo targets, so the manifest is the
supported target here.

## Manifest, capabilities and trust

`plugin.toml` declares `contract = "1.21"` (the host contract of `0.0.0-dev-1467`; any 1.x host runs an older
1.x plugin) and `capabilities = ["server-write"]`. On contract 1.20 and newer, an installed third-party plugin
is default-deny: without the declaration, `server.RequestAsync` with a non-GET method fails closed, and the
panel would show only errors. The app also records the plugin's exact files by SHA-256 before it runs: every
edit, reinstall or app update that rewrites them brings back *Enable plugin "Subscription usage"?*
`--plugin-dir` runs a development tier and skips both gates, which is why it is the fast local loop.

## Testing without the app window

```sh
./opencode-desktop-linux-x86_64.AppImage --scene session --size 1500x760 --at 3 --settle --snap out.png --plugin-dir ./rune
```

The binary inside the dev AppImage is `opencode-dev`; the tooling flags are the same when the AppImage is run
directly. Scenes: `session`, `draft`, `home` (list with `--list-scenes`). `--tree out.json` writes the element
tree, which is handy to assert that a slot actually rendered. The demo has no server, so the plugin shows its
error state. To see real cards, copy `rune/` to a temp folder, give it another `id` in `plugin.toml`, and replace
the `server.RequestAsync` call in `refresh` with a literal report object. Hover and clicks cannot be simulated;
check them in the running app.
