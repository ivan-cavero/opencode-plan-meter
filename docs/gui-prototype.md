# GUI prototype (rings and hover card)

`gui/` is a separate subproject that rebuilds the header rings and their hover card on the desktop GUI
plugin SDK: one Solid bundle, `dist/gui-experimental.cjs`, exported as `./gui-experimental`. It ships
nothing and the app does not load it; see `gui/README.md` for how to run it.

## Why it exists

The plugin ships today as a Psychoscript folder plugin (`plugin.toml` + `init.js`) plus a server half in
`opencode.json`. Any file change asks the user to enable the plugin again, because the app stores the
approval against the files' SHA-256. The npm package route is the other one: list the package in the global
`opencode.json`, name a range such as `plan-meter@^1.6.0`, and OpenCode checks on startup and every 24 hours,
installs and reloads it, keeping the previous version when the new one fails to load.

Before committing to that route the two things the folder plugin does that matter had to be checked:

| Today | GUI SDK |
|---|---|
| `AddSlot({ at: "session.header" })` with `ui.*` nodes | `Slot({ at: "session.header", render })`, Solid JSX |
| The card is a pinned child of the ring | `position: fixed` from the ring's rect, pushed below clipping ancestors |
| `ctx.CreateEditor` for the inline name field | not checked yet; `ctx.ui.TextInput` exists |
| `System.CopyText` | `ctx.system.copy` |
| `POST /api/rpc/usage/report` | `ctx.client.rpc(UsageRpc).report()` |
| No portal: the header cannot clip the card | no portal either; the same fixed-position workaround applies |

## What the prototype showed

- The rings render in the session header slot and the card opens on hover, on click and with Enter.
- Inside a 44pt header with `overflow: hidden`, the card still draws outside it: top 113.8 against a header
  bottom of 107.8.
- With nine accounts the card's content is 856px for a 360px viewport: it scrolls.
- Leaving the ring closes the card after 450ms; entering the card keeps it open.
- The meters had to copy `meter` in `rune/init.js` exactly: the bar fills with what is used and the label
  reads what is left, coloured by the used share.

## Whether to migrate

Not decided. What is still open before a migration would be safe:

- Reading the report through `ctx.client.rpc` and drawing the real error and empty states.
- The app's theme tokens instead of `color-mix` over `currentColor`.
- The rename field and the card's per-account ticks, with the server's `ctx.storage` names.
- Loader behaviour: a GUI part loads from the app's own server, and `opencode plugin list` did not report the
  local package here, so the load path still has to be proven inside the app.
