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
    Status: in progress.
T2. A: verify with typecheck, smoke, `node --check`, and a headless render showing no panel in the launcher
    list and the settings page drawn. Route: inline. Status: pending.
T3. B: `gui/` subproject: package.json with `./gui-experimental`, Vite `gui()` preset, Solid components for
    the rings and the hover card. Route: inline. Status: in progress.
T4. B: build and try to load the bundle; report what the app produced. Route: inline. Status: pending.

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