# Panels as settings, optional panels, and a Solid GUI prototype

Objective: make the plugin non-intrusive (Add provider as its own settings page, no panels listed in the
side-panel + menu) and prototype the V2 GUI route so the header rings and their hover card can be checked
before migrating to a published npm package.
Branch: main (commits stay local; push is a user decision).
Delivery: A fix ships as 1.6.1 inside the current Psychoscript plugin; the prototype lives in a new
`gui/` subproject and ships nothing until the user decides. Tests: `npm run typecheck`,
`node scripts/smoke.ts`, `node --check rune/init.js`, headless render of the app binary.

## Specs

S1. The user: "el add provider no debería estar en la config del plugin o en una config propia?". Answer
    taken: Add provider is the plugin's own settings page (Settings > Usage providers), opened from the
    header card button and from its command, and it is no longer a side panel.

S2. The user: "que mostrar estos 2 paneles aquí sea opcional ... que no se vea aquí pero que tengan
    shortcut que se pueda cambiar". Answer taken: neither panel appears in the side panel + menu nor in
    the New tab view; both are opened by commands whose keybind the user can change in Settings >
    Shortcuts. The Plans panel keeps its header card entry.

S3. The user: "pruebalo el hover de la card es importante". The Solid prototype must draw the rings in
    `Slot({ at: "session.header" })` and open the hover card with the same content, staying on screen and
    scrolling past the card's height.

S4. The user: "haz un prototipo con el plan a probando todo". The prototype is tested: it builds, loads,
    and every part it draws (rings, hover card, account rows, meters) is checked by render evidence or a
    reported blocker with the exact command to try in the real app.

## Tasks

T1. A: `launcher: false` on both panels, Add provider panel -> `AddSettingsPage`, card button and command
    -> `Layout.OpenSettings("add")`, a default bind for the add command; docs; 1.6.1. Route: inline.
    Status: done (`3e24ef0`).
T2. A: verify with typecheck, smoke, `node --check`, and a headless render showing no panel in the launcher
    list and the settings page drawn. Route: inline. Status: done: typecheck, smoke, `node --check`, and a
    headless render where the + menu lists no Plan Meter panel, `layout.OpenSettings("add")` draws the page,
    and `layout.OpenPanel("main")` still opens Plans.
T3. B: `gui/` subproject: package.json with `./gui-experimental`, Vite `gui()` preset, Solid components for
    the rings and the hover card. Route: inline. Status: done: `vite build` emits `dist/gui-experimental.cjs`,
    7.6 kB, and a preview page builds.
T4. B: build and try to load the bundle; report what the app produced. Route: inline. Status: blocked on
    the app's load path. `opencode plugin list --standalone` reported no plugins for both the real config and
    an isolated one, and a headless render with `--plugin-dir gui/` or the config `plugins: [".../gui"]` showed
    no GUI nodes. The bundle was proven in a standalone page instead (S3): the card opens on hover and on
    Enter, stays open while the pointer is inside it, closes after leaving, is not clipped by a 44pt
    overflow-hidden header (card top 113.8 against header bottom 107.8) and scrolls 856px of content in a
    360px box with nine accounts.

## Log

L1. User: "osta cosa que no me gusta hacen falta paneles, el add provier no deberia esta ren la config del
    plugin o en una config propia por ejemplo? molaria una config propia donde ver todo mas ordenado y
    demas, y por ejemplo ... que mostrar estos 2 paneles aqui sea opcional sabes, que nose vea aqui pero
    que tengan shorcut que se pueda cambiar, etc puede ser inctrusivo para la gente, claro si estaria
    guay que evalues primero el spike de paridad si es viable migara a b sin compromenter naday que todo
    funcione giual si funciona pues nso planteamos migrar"

L2. User: "bueno pues pruebalo el hover de la card es importante arregla lo de A si puedes, y luego haz un
    proportivo co nel plan a probando todo"

L3. Parity spike (docs opencode.ai/docs/build/plugins/{gui,rpc}, plugin-spec api.md): Slot exists at
    `session.header`; SettingsPage, Command bind/section (user-rebindable), `ctx.layout.open`,
    `ctx.system.copy`, declared SVG icons, same `Rpc.define`, server `ctx.storage` all have equivalents.
    GUI is Solid + Vite, one prebuilt `.cjs`. No portal/popover helper: the hover card must be positioned
    inside the header slot without being clipped, which is the one real risk (S3).

T5. Package route: `package.json` exports `.` (server) and `./gui-experimental` -> `rune/plugin.toml`, so one
    entry gives both halves and the app resolves the manifest. Route: inline. Status: done and verified
    against the app's own server (dev-1467): with an isolated config listing the repo directory, the service
    logged `loading plugin ... entrypoint=.../index.ts` and watched `rune/plugin.toml`, `GET
    /api/plugin/gui?id=usage-panel` answered `{directory: rune, manifest: rune/plugin.toml, revision:
    26b2e1e4..., options: {}}`, and `POST /api/rpc/usage/setup` answered `{openai:false,codex:true}`.
    Live-docs finding: this build rejects a `.cjs` `./gui-experimental` as legacy and wants the Psychoscript
    manifest, so the Solid GUI SDK route (T3) is not the migration path here; the prototype stays as a look
    at the newer SDK. `--plugin-dir` still takes the `rune/` directory, not the package directory: the
    harness rendered nothing for a package directory.

L6. Discovery: the desktop app's server resolves package parts in one function (server `.`/`./server`, tui,
    rpc, gui). A named package's `./gui-experimental` must resolve to a file whose basename is `plugin.toml`
    (psychoscript) or a `.cjs`/`.js` file (legacy, rejected). A directory plugin (no name) looks for
    `plugin.toml`, `gui-experimental.cjs`, `gui-experimental.js`. Package sources are tracked with version +
    target, and the supervisor checks/updates them, which is the automatic update route.
L4. Evidence for T1/T2: headless `--plugin-dir` render of three probes. No launcher row names Plans or Add
    provider; `layout.OpenSettings("add")` draws "Usage providers" with DETECTED and PROVIDERS; OpenPanel
    still opens Plans. The checks are the tree assertions, not screenshots.

L5. Evidence for T3/T4: `npm run build` in `gui/` emitted a 7.6 kB CJS bundle; the preview page loaded over
    `http://127.0.0.1:5199` (a `file://` page cannot load a module script) and reported: hover opens the card
    (`aria-expanded` true), pointerleave closes it, entering the card keeps it open past 1.2s, card top
    113.84 > header bottom 107.84, and with `?many` scrollHeight 856 against clientHeight 360. Two defects
    found and fixed: the meters were filled with the remaining share instead of the used share (`meter` in
    `rune/init.js` fills with `used`), and the arcs were rotated twice, by class and inline style.
