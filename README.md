# OpenCode Plan Meter

See how much of your AI subscriptions you have left without leaving **OpenCode Dev**, the dev channel of
OpenCode Desktop (the app used to be called OpenCode Rune; the plugin still lives in the same `rune-opencode` data folder).

- **Header rings**: in a session's header, beside the context meter, each chosen account shows its provider logo
  and two thin rings: the outer one is the 5-hour limit, the inner one the weekly limit. They turn amber past
  70 % and red past 90 %.
- **Hover card**: hovering the rings lists the accounts that have a 5-hour or weekly limit, with their plan and
  meters. It scrolls inside the card past a fixed height, so a long list never runs off the bottom of the panel.
  Wallet-only accounts and providers that are not set up have nothing to draw in the header, so they appear only
  in the Plans panel (with the reason). Tick the accounts you want in the header; untick all to follow the account
  closest to its limit.
- **Plans panel**: one card per account with allowance, resets and wallet. It is opt-in: it is not listed in the
  side panel's **+** menu or its New tab view, and it opens from the header card or from its command (**Ctrl+Shift+U**
  by default, rebindable in *Settings → Shortcuts*).
- **Daily budget** (pace): inside each account card, under every weekly or monthly limit, what is left for today,
  the safe daily pace that lasts to the reset, tomorrow's compensating budget and a seven-day strip of daily spend
  against the even plan. Its history is kept by the server in one JSON file that can live in a synced folder, so
  every PC shares it. See [Daily budget](#daily-budget-pace).

| Provider | What it shows | Where the numbers come from |
| --- | --- | --- |
| **OpenDesign** (Free, Go, Pro...) | Plan, 5-hour and weekly limits, wallet, billing period end. Several accounts, one card each | Open Design's billing API with the session saved by its `vela` CLI. See [docs/opendesign.md](docs/opendesign.md) |
| **Claude** (Pro / Max) | 5-hour session and weekly limits (plus per-model weekly limits when present) | Anthropic's OAuth usage endpoint, using Claude Code's saved sign-in |
| **ChatGPT** (Plus, Pro...) | 5-hour and weekly Codex limits (plus extra windows when present) and credits | ChatGPT's usage endpoint with your Codex sign-in or a compatible OpenCode OpenAI connection. See [docs/chatgpt.md](docs/chatgpt.md) |
| **NaN Builders** (Inference, Premium...) | Billing-period credits: used of the allowance, credits left, period end. Several keys, one card each | `GET /v1/usage` with each account's member API key. See [docs/nan.md](docs/nan.md) |
| **Command Code** (Go, GOAT, Pro, Max...) | Plan, 5-hour and weekly limits, credits/wallet left, billing period end. Several accounts, one card each | Command Code's billing API (`/alpha/billing/credits`, `/alpha/billing/subscriptions`) with your `cmd login` sign-in or API key. See [docs/commandcode.md](docs/commandcode.md) |

Every percentage comes from the provider itself; nothing is estimated from local token counts.

## How it works

Plan Meter has two halves that live in this one repository:

```
OpenCode server                              OpenCode Dev window
+-------------------------------+   HTTP    +----------------------------------+
| index.ts  (server plugin)     | <-------- | rune/init.js (JavaScript plugin) |
|  RPC  usage.report            |  /api/rpc |  "Plans" side panel              |
|  src/quota/anthropic.ts       | --------> |  polls every minute              |
|  src/quota/opendesign.ts      |  numbers  |  Refresh, Ctrl+Shift+U           |
|  src/quota/nan.ts             |           |                                  |
|  src/quota/chatgpt.ts       |           |                                  |
|  src/quota/commandcode.ts   |           |                                  |
+-------------------------------+   only    +----------------------------------+
```

- **Server part** (`index.ts`, `rpc.ts`, `src/quota/`) runs inside the OpenCode server. It reads credentials,
  calls each provider, and caches the result for about a minute, backs off when a provider rate-limits, and keeps the last good reading on screen (marked) if a later read fails.
- **Window part** (`rune/`) is a native OpenCode Desktop window plugin written in JavaScript (Psychoscript). It only receives labels, percentages and
  reset times. No token, cookie or key ever reaches the window.

## The header rings

```
[logo (o)  ]  [logo (o)  ]  (o) 65k · $2.15
  OpenDesign    Claude        context meter
```

- Default: one account, the one with the fullest limit.
- Pick accounts in the hover card. The choice is saved between sessions.
- Accounts with no 5-hour or weekly limit (a Free plan, for example) appear in the card but cannot be ticked.
- A session header exists only inside a session, so the rings do not show on a new session's start screen until
  the first message is sent.
- The ring's position among the header items is `RING_ORDER` at the top of `rune/init.js`. Lower is further left.

How the card is drawn and which desktop UI options were ruled out: [docs/dev-ui.md](docs/dev-ui.md).

## Requirements

- **OpenCode Desktop**, dev channel (branded **OpenCode Dev**) on plugin **contract 1.20 or newer** — the
  `0.0.0-dev-1467` download declares contract 1.21 — and Node.js 18+ for the install scripts.
- **Windows and Linux** are supported; macOS works for OpenDesign but see the Claude note below.
- Plan Meter 1.4.0 declares the `server-write` capability, so the app must understand `capabilities`
  (contract 1.20+, dev builds from December 2025). Apps on contract 1.19 and older — including the builds
  branded *OpenCode Rune*, `0.0.0-dev-611` and earlier — reject that manifest: use release **1.3.0** there.
- Desktop dev-527 replaced Luau with Psychoscript (CommonJS JavaScript). Version 1.1.0 of this plugin uses the
  new language; builds older than dev-527 need the previous commit, which is written in Luau.
- For Claude: Claude Code signed in, with its sign-in in `~/.claude/.credentials.json` (Windows and Linux).
  macOS Claude Code keeps it in the Keychain instead, which Plan Meter does not read yet.
- For OpenDesign: the Open Design app installed and signed in. Plan Meter finds `vela` on your `PATH`, in
  `VELA_BIN`, or in the app's install folder; on Linux and macOS that folder is a best guess, so set `velaPath`
  if it is not found.
- For NaN: a NaN member API key per account, kept in an environment variable or a key file (see
  [docs/nan.md](docs/nan.md)). No NaN account is needed to use the other providers.
- For Command Code: `cmd login` once (creates `~/.commandcode/auth.json`), or `COMMAND_CODE_API_KEY` in the server environment (see [docs/commandcode.md](docs/commandcode.md)).
- For ChatGPT: a compatible ChatGPT sign-in — `codex login` once (creates `~/.codex/auth.json`), or OpenCode
  connected with the legacy Codex browser/device login. The `chatgpt-token-sharing` login is rejected by
  ChatGPT's usage endpoint. See [docs/chatgpt.md](docs/chatgpt.md).

## Install

```sh
git clone https://github.com/ivan-cavero/opencode-plan-meter.git
cd opencode-plan-meter
node scripts/install.mjs
```

On Windows, `./scripts/install.ps1` does the same.

The script:

1. Adds this folder to `plugins` in your global `~/.config/opencode/opencode.json` (backing it up to
   `opencode.json.bak` first), so the server part loads in every project.
2. Links `rune/` into OpenCode Dev's user plugin folder as `usage-meter`:
   `%APPDATA%\rune-opencode\plugins` on Windows, `~/.local/share/rune-opencode/plugins` on Linux (`$XDG_DATA_HOME` is honoured),
   `~/Library/Application Support/rune-opencode/plugins` on macOS. The folder keeps its old `rune-opencode` name
   after the rename. Pass `--rune-dir <dir>` if OpenCode Dev uses another folder, and `--config-dir <dir>` for
   another OpenCode config folder.

Then fully quit and reopen OpenCode Dev. It asks whether to enable **Subscription usage** — the first time, and
again whenever the plugin's files change: the approval is tied to their SHA-256, so an edit, a reinstall or an
app update that rewrites them asks again. Choose **Enable**. The prompt lists the plugin's source and the
capabilities it requests; Plan Meter asks only for `server-write`, because the panel posts to its own server's
`usage.report` RPC. If no prompt appears, open *Settings → Extensions → Plugins → Subscription usage* and
press **Reload**. Then click the rings in the session header, press **Ctrl+Shift+U** (the *Open usage panel*
command), or open *Settings → Subscription usage* (**Ctrl+Shift+Y**). No panel is added to the side panel's **+**
menu.

To remove it: `node scripts/uninstall.mjs` (or `./scripts/uninstall.ps1` on Windows).

### Manual install

1. Add the absolute path of this folder to `plugins` in `~/.config/opencode/opencode.json`.
2. Link the `rune/` folder as `usage-meter` in OpenCode Dev's plugin folder (same paths as before the rename):
   `ln -s "<repo>/rune" ~/.local/share/rune-opencode/plugins/usage-meter` (Linux), or
   `New-Item -ItemType Junction -Path "$env:APPDATA\rune-opencode\plugins\usage-meter" -Target "<repo>\rune"` (Windows).

## When nothing is set up yet

A fresh install has the plugin enabled and nothing to read. Two places say so, and both open the page that
fixes it:

- **Under the whole window**: a full-width strip reading *Usage meters are on, but no provider is set up yet*,
  with **Set up a provider** and **Later**. It is there on every screen, including a new session that has no
  header yet and the Home view. **Later** hides it; setting a provider up ends it.
- **Inside a session**, where the rings would be: a **Set up usage** button beside the context meter.

They disappear as soon as one account reads. A provider that is configured but fails is not this case: its card
stays with the reason. Turning the header rings off also turns off the in-session button; the strip stays, because
it is onboarding rather than a meter.

Why a strip and not a card under the composer: `new-session.composer.after` and `home.main` are not mounted on
every build's home screen, while `window.bottom` is.

## Subscription usage settings page

The plugin has one page of its own, *Settings → Subscription usage*, opened by the **Add provider** button in the
header card, by the *Set up a usage provider* command, or from Settings search. It holds the whole plugin in one
organized page:

- **About**: what the plugin reads, that nothing is uploaded and where the daily budget history is kept (with a
  **Copy path** button), the release it runs, the app and contract it runs on, and a GitHub button.
- **Surfaces**: a switch for each thing the plugin adds — the header rings, the Plans panel, the daily budget
  (on by default) and an optional Providers panel that repeats the guides beside a session. A switch turns the
  surface off everywhere, and the command follows it.
- **Usage and Providers**: side by side on a wide window, stacked on a narrow one. Usage is the same account
  cards the Plans panel draws, with the pencil to rename an account and **Refresh** to read every provider now.
- **Providers** (right column): **Detected** says what this machine already has, such as an OpenCode OpenAI
  sign-in or the Codex CLI, then one block
per provider: what it needs, the command that sets it up (`vela login`, `codex login`, `cmd login`, the NaN
account script), how to give it several accounts, and **Copy AI prompt**. The copied prompt names the app
(OpenCode Dev), this plugin (`usage-meter`), the config file and every step, so your coding agent can do the
setup for you.

Each block also reports what the last read found — `1 account`, `Needs attention` or `Not set up` — and the
panel flags an OpenCode OpenAI sign-in, which the ChatGPT card already borrows without a file or key.

A provider with no credential source at all reports `configured: false` and no longer draws a warning card: it
is left out of the Plans panel and the header card, and the Subscription usage page is where its steps live. A
provider that is set up but fails to read still shows its card, with the reason.

## Daily budget (pace)

A weekly or monthly allowance tells you how much is left, not whether it will last. For every window of two days
or more (weekly, 30-day, any longer custom limit) Plan Meter spreads the allowance evenly across the cycle and draws,
inside the account card under that window's meter, as a quiet section separated by a divider:

- **Daily budget** header with the status on its right: *On pace*, *N% saved*, *N% over pace* or *Over today*.
- **Today**: how much is still usable today, red *N% over today* once the day's share is spent.
- **Safe per day**: the most that can be spent per day from now on (remaining allowance ÷ days left) and still reach
  the reset without running out. Beside it, **Tomorrow** shows what a full day tomorrow allows, or **Until reset**
  on the last day.
- **Last 7 days**: a full-width strip with one bar per local day, its height and colour against that day's planned
  share (green under or on plan, amber a little over, red well over).

With 100% being the whole cycle, a weekly limit allows 14.3% a day. At Wednesday noon, 50% spent shows
*Over today*, *7.1% over today*, *Safe per day 11.1%* and *Tomorrow 7.1%*; 20% spent shows *15.7% saved*,
*22.9% left today*, *Safe per day 17.8%* and *Tomorrow 37.1%*. Five-hour windows get no daily budget. Cards show the
full block for their first paced window and a one-line summary for any further window; the header hover card uses
only the one-line summary.

### Where the history lives and how to share it across PCs

Providers only report the current percentage, so the server half records the highest reading it sees each local
day for each long window. That high-water mark makes the history safe to share: a day's spend is the growth from
the previous day's reading, so repeated polls never add up, and two machines reading the same account merge by
taking the highest reading per day.

- **Default file**: `~/.plan-meter/usage-history.json` on each machine, shown in *Settings → Subscription usage*
  with a **Copy path** button. It holds window ids, percentages and reset times only — no token, prompt, account
  name or wallet amount.
- **One history on every PC**: point `historyFile` at the same file in a folder your cloud service syncs (OneDrive,
  Dropbox, iCloud Drive, Syncthing...). Each machine reads the file before every report, merges it with what it
  already knows, and writes it back atomically when something changed, which also repairs a synced copy that fell
  behind.
- **Memory only**: `historyFile: false` keeps the history for the life of the server process and writes nothing.

```jsonc
"options": {
  "historyFile": "C:\\Users\\me\\OneDrive\\plan-meter\\usage-history.json"
}
```

## Renaming accounts

Every card in the **Plans** panel has a pencil button: it turns the account's name into a text field, Enter
or **Save** keeps what you typed and **Cancel** leaves it as it was. An empty name restores the label the
account was configured with.

The name is stored in the plugin's own store, keyed by provider and account id: the provider's config files,
tokens and accounts are never touched, and the name shows in the header rings too. One name per account,
with no per-window renaming.

## Configuration

Options go in the plugin entry of `opencode.json`; all are optional.

```jsonc
{
  "plugins": [
    {
      "package": "C:\\path\\to\\opencode-plan-meter",
      "options": {
        "enabled": ["claude", "opendesign", "chatgpt", "commandcode"], // readers to run (default: all)
        "anthropicConfigDir": "C:\\Users\\me\\.claude",  // Claude Code config dir (default: ~/.claude)
        "codexConfigDir": "C:\\Users\\me\\.codex",      // Codex config dir (default: ~/.codex, or $CODEX_HOME)
        "chatgptAccounts": [],                    // see docs/chatgpt.md
        "velaPath": "C:\\...\\vela.exe",               // Open Design CLI (default: auto-detected)
        "workspaceId": "...",                         // OpenDesign workspace (default: discovered)
        "opendesignAccounts": [],                     // see docs/opendesign.md
        "nanAccounts": [],                           // see docs/nan.md
        "commandcodeAccounts": [],                   // see docs/commandcode.md
        "historyFile": "C:\\Users\\me\\OneDrive\\plan-meter\\usage-history.json" // daily budget history (default ~/.plan-meter/usage-history.json; false = memory only)
      }
    }
  ]
}
```

The `VELA_BIN`, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` environment variables are honoured as well; for NaN,
`NAN_API_KEY` (the default account) and `NAN_API_BASE`; for Command Code, `COMMAND_CODE_API_KEY` (the
default account) or the CLI's `~/.commandcode/auth.json`.

## Several OpenDesign accounts

Each account gets its own `vela` session folder and its own card:

```sh
node scripts/add-opendesign-account.mjs --id work --label "OpenDesign work"
```

The plan on each card (Free, Go, Pro...) comes from that account's own billing data. Accounts that share one
workspace share its limits. Details, options and how it works: [docs/opendesign.md](docs/opendesign.md).

## Several NaN accounts

Each NaN membership has its own API key, allowance and billing period, so each key gets its own card:

```sh
node scripts/add-nan-account.mjs --id work --label "NaN work" --file ~/.plan-meter/nan-work.key
node scripts/add-nan-account.mjs --id study --env NAN_API_KEY_STUDY
```

Keys are read from the named environment variable or key file; there is no inline-key option, so no
live key sits in `opencode.json`. Details, options and how it works: [docs/nan.md](docs/nan.md).

## Several ChatGPT accounts

Each ChatGPT account gets its own card and its own sign-in source: a `codexDir` folder per `codex login`
(each under its own `CODEX_HOME`), an explicit `authFile`, or `useOpencode: true` for the OpenCode connection:

```jsonc
"chatgptAccounts": [
  { "id": "personal", "label": "ChatGPT personal", "codexDir": "C:\\Users\\me\\.codex" },
  { "id": "work", "label": "ChatGPT work", "codexDir": "C:\\Users\\me\\.codex-work" },
  { "id": "opencode", "label": "ChatGPT (OpenCode)", "useOpencode": true }
]
```

With no `chatgptAccounts` there is one default ChatGPT card. How to sign each account in:
[docs/chatgpt.md](docs/chatgpt.md).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| No **Plans** entry in the + menu | Check *Settings → Extensions → Plugins* lists **Subscription usage** and that it is on. Make sure the link in OpenCode Dev's plugin folder exists (see Install), then restart the app. |
| No **Plans** entry right after an app update | The app forgot its approval of the plugin's files: *Settings → Extensions → Plugins → Subscription usage* → **Enable**. Third-party plugins never run untrusted, and the approval covers the exact files only. |
| Plans is empty although a provider is installed | A provider with no credential source is hidden on purpose (it read `configured: false`): open *Settings → Subscription usage* and follow its steps, or press **Refresh** after finishing them. |
| The panel opens but every card says the request was denied | The manifest lost `capabilities = ["server-write"]`: on contract 1.20+ a third-party plugin is default-deny, and its POST to the `usage.report` RPC is refused without it. Restore the shipped `rune/plugin.toml`. |
| "Could not read usage" in red | The server part is not loaded: `opencode plugin list` must show `usage-panel`. |
| Claude card says the token expired | Open Claude Code once; it refreshes its own sign-in. Plan Meter never refreshes tokens itself. |
| ChatGPT card says the sign-in was refused for usage | Your OpenCode connection uses the `chatgpt-token-sharing` login, whose tokens the usage endpoint rejects. Run `codex login` once, or reconnect OpenAI in OpenCode with the legacy Codex browser/device login. |
| OpenDesign card says not signed in | Run `vela login` or sign in from the Open Design app. |
| Command Code card says the key is missing or refused | Run `cmd login` (or `cmd logout` then `cmd login`) to refresh `~/.commandcode/auth.json`, or set `COMMAND_CODE_API_KEY`. |
| NaN card says the key was refused | Generate a fresh member key at cloud.nan.builders and update that account's key file or environment variable. |

Check the readers from a terminal without OpenCode: `npm install` then `node scripts/smoke.ts` (Node 24, or `bun scripts/smoke.ts`). It prints labels and
percentages only.

## Security

- Credentials are read from files the official tools already maintain and Plan Meter copies none of them. Its
  only written state is the daily budget history (`~/.plan-meter/usage-history.json`, or the `historyFile` you
  choose): window ids, percentages and reset times. Put it in a synced folder only if you want it to sync with
  that cloud account.
- `vela` runs with an argument vector and no shell. For OpenDesign the saved session key is also used on the
  server to call the billing API; it never leaves the server process.
- Extra OpenDesign accounts live in `~/.plan-meter/*` and hold live keys: do not share or commit them.
- NaN keys are read from the environment variable or key file each NaN account names; keep NaN key files
  mode `0600` and out of any shared folder. There is no inline-key option in `opencode.json`.
- The window half receives numbers and labels only, validated by the RPC schema in `rpc.ts`.
- Please report security issues privately with GitHub's *Report a vulnerability* button, not in a public issue.

## Installing as a package

The plugin can ship as one npm (or Git) package instead of a hand-linked folder. `package.json` exports the server
half as `.` and the desktop half as `./gui-experimental`, pointing at `rune/plugin.toml`; the app resolves that to the
manifest and its `rune/` directory, and reads the revision it computes from the manifest. Both halves therefore come
from one entry:

```jsonc title="~/.config/opencode/opencode.json"
{
  "plugins": ["opencode-plan-meter@^1.7.0"]
}
```

A spec that names what to follow (`@latest`, `@^1.7.0`, `@~1.7.0`, `github:ivan-cavero/opencode-plan-meter#main`, a
Git `semver:` range) is checked on startup and every 24 hours, installed and reloaded; a version that fails to load
keeps the previous one running. A bare name or an exact version stays pinned until `opencode plugin update`.

`opencode plugin add opencode-plan-meter@^1.7.0` writes the entry, `opencode plugin check` reports updates and
`opencode plugin remove` takes it out again. The app still asks **Enable** the first time, and its approval covers the
plugin's files as they are.

The folder route below keeps working and stays the development one.

## GUI prototype

`gui/` rebuilds the header rings and their hover card on the desktop GUI plugin SDK, the route that would let the
plugin ship as an npm package with automatic updates. It ships nothing and the app does not load it; see
[docs/gui-prototype.md](docs/gui-prototype.md). Versions, how a release is cut and what a user gets after one:
[CHANGELOG.md](CHANGELOG.md) and [docs/releasing.md](docs/releasing.md).

## Contributing

Pull requests are welcome, especially new providers (OpenCode Go, Codex, Gemini...). See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Claude and Anthropic are trademarks of Anthropic, PBC; Open Design is a trademark of its owner; NaN is a trademark of Helmcode.
Their logos only identify each account card. This project is not affiliated with either company.
