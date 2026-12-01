# Rune UI notes

What was learned while building the Plans panel and the header rings. Read this before changing `rune/init.luau`.

## Where things live

| Piece | Rune API | File |
| --- | --- | --- |
| Plans tab | `ctx:AddPanel` | `rune/init.luau`, `render` of panel `main` |
| Header rings | `ctx:AddSlot({ at = "session.header" })` | `ringNode`, `accountMark` |
| Hover card | A pinned child of the rings row | `plansCard` |
| Provider icons | `rune/icons/<name>.svg`, any `ui.icon(<name>)` | account `icon` and `color` come from the server |
| Saved selection | `store:Value("ring")`, declared in `plugin.toml` | `pick` |

## Data flow

The window half never holds credentials. A loop calls the server's `usage.report` RPC every 60 seconds
(`server:RequestAsync("POST", "/api/rpc/usage/report", ...)`) and stores the report in a memory store. Both the
panel and the rings read that one store. The first failures while the server starts are retried quietly; the error
shows after three in a row.

## Why the card is a pinned child

`Popover:Open` needs an `anchorKey` of an element in the plugin's own tree. Keys of header and composer nodes are
not resolvable: Rune logs `could not resolve anchor` and draws nothing. So the card is a `ui.box` with `pin`
inside the rings row. It is not clipped by the header, opens on hover, and closes 0.45 s after the pointer leaves
both the rings and the card (`closeSoon`).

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

- `ui.spacer` grows to fill free space. For a fixed gap use `ui.box({ w = N, h = N })`.
- A checkbox inside a pressable row: `ui.checkbox({ text = "", checked = ..., presentation = true })`.
- Fixed-colour SVGs are kept as is; `currentColor` follows the theme.
- Render functions must not yield. Network work goes in `task.spawn` or handlers.
- Persisted stores must be declared in `plugin.toml` (`[[stores]]`).

## Testing without the app window

```sh
opencode-desktop --scene session --size 1500x760 --at 3 --settle --snap out.png --plugin-dir ./rune
```

Scenes: `session`, `draft`, `home` (list with `--list-scenes`). The demo has no server, so the plugin shows its
error state. To see real cards, copy `rune/` to a temp folder, give it another `id` in `plugin.toml`, and replace
the `pcall(function()` request in `refresh` with a literal report table.
Hover and clicks cannot be simulated; check them in the running app.
