# Plan Meter GUI prototype

The header rings and their hover card rebuilt on the desktop GUI plugin SDK (`@opencode/plugin/gui`, Solid),
to check the route the plugin would take to ship as an npm package with automatic updates.

It ships nothing and is not loaded by the app: it draws sample data, and the real migration would read its
server half's `usage.report` RPC through `ctx.client`.

## What it proves

- The rings sit in `Slot({ at: "session.header" })`, the same place as the current plugin's `AddSlot`.
- The card is `position: fixed`, placed from the ring's rect and pushed below any ancestor that clips its
  overflow, so the header never cuts it off and it never covers the header row.
- The card holds its own scroll past 340pt, stays open while the pointer is inside it, and closes after
  450ms once the pointer leaves both.
- The ring is a real button (`role="button"`, `aria-expanded`, Enter and Space), so keyboard and screen
  readers reach the same card.

## Build and run

```sh
cd gui
npm install
npm run build          # dist/gui-experimental.cjs, one CJS bundle
npm run preview        # a standalone page: the rings in a fake header that hides its overflow
```

`npm run preview` builds the page to `gui/dist-preview` and serves nothing by itself; open its
`index.html` over HTTP (a `file://` page cannot load a module script). Add `?many` for nine accounts, which
is the case that proves the card's scroll.

## Not done yet

- The server report: `ctx.client.rpc(UsageRpc).report({})` instead of the sample data.
- Provider logos: the package declares its own SVG icons in `Plugin.define`, so `rune/icons/*.svg` come
  across as declared icons.
- The app's own colours and typography: this prototype uses `color-mix` over `currentColor`, not the app
  tokens, so it reads close in both themes but is not exact.
- The card's real actions: the per-account ticks, rename, and the button into the Usage providers settings
  page.
