# Changelog

Every release bumps the same version in `package.json` and `rune/plugin.toml`. The window plugin's `contract`
says which app it targets; `docs/releasing.md` explains both and how a release is cut.

## 1.13.4 - 2026-12-28

- All default monthly price presets are now in **euros**: ChatGPT Plus is **€20** (was $20 USD) and ChatGPT Pro is **€200** (was $200), joining ChatGPT Go €8, OpenDesign Go €8, Tarka €9.50 and Claude Pro €18. A price you saved manually in Settings still wins; clear its field to fall back to the euro default.

## 1.13.3 - 2026-12-28

- Reorganised **Settings → Subscription usage** with native OpenCode components: a segmented bar over one clean column of settings rows, instead of an About card, four large switch cards and two side-by-side columns of account cards and setup guides.
  - **Accounts** (default): each subscription is one compact row with its limits, monthly price and **Edit price** button, with the monthly total above.
  - **Edit price** now opens a **centered modal dialog** (also edits display name and renewal date), never a box dangling below a card.
  - **General** holds the surface switches, history file path and privacy/version info. **Add provider** holds the setup guides in one column on their own; "Add provider" buttons land straight on it.

## 1.13.2 - 2026-12-28

- Setting an account's monthly price to **0** in *Settings → Edit cost* now stores a real free price that beats the plan's default (for example a ChatGPT Go bundled with Revolut) and adds nothing to the total. Previously 0 deleted the override and the default price came back.
- Leaving the price field empty resets to the plan's default price (`clearPrice`); an invalid amount keeps the editor open instead of wiping the price to 0.
- Tidier *Settings → Subscription usage*: the monthly total sits on its own row, each card is grouped with its Edit cost control and form, and the fields span the full card width.

## 1.13.1 - 2026-12-28

- ChatGPT Go has a default price of 8 EUR so it counts in the monthly total; the header card's hint text wraps instead of overflowing the 320 pt card, and Unlimited rows there no longer toggle header rings.
- Note: the monthly total still sums per currency without converting (`€35.50 + $20` keeps euros and dollars apart).

## 1.13.0 - 2026-12-28

- **Daily budget**: every weekly or monthly limit (any window of two days or more) now shows, inside the account
  card under its meter, what is left for today, the safe daily pace that lasts to the reset, tomorrow's
  compensating budget, and a seven-day strip of daily spend against the even plan. Five-hour windows are
  unchanged, and the **Daily budget** switch in *Settings → Subscription usage* turns the block off (on by
  default).
- The server keeps the history in `~/.plan-meter/usage-history.json` (window ids, percentages and reset times only)
  and paints it onto each report. Point `historyFile` at a file in a synced folder (OneDrive, Dropbox, iCloud...)
  to share one history across machines: readings merge by daily high-water mark, so repeated polls or two PCs
  never double-count, and a stale synced copy is repaired. `historyFile: false` keeps it in memory only.
- *Settings → Subscription usage* shows the history path with **Copy path**, and the About text says what the
  history keeps. The header card and the Plans selector show a one-line summary for paced windows.
- The window plugin changed: approve **Subscription usage** again in *Settings → Extensions → Plugins*.

## 1.12.0 — 2026-12-25

- Prices are Ivan's: **OpenDesign Go €8**, **Claude Pro €18**, Tarka Unlimited €9.50, all in euros; ChatGPT
  stays in dollars because the vendor bills it that way. Any card can still be overridden in Settings.
- The total reads as a **row**: "Total per month" on the left, the amount in 13pt semibold on the right;
  Settings shows it as a pill in the USAGE header.

## 1.11.2 — 2026-12-25

- Tarka has its own mark: its two-triangle logo (from tarkahq.com/favicon.svg, drawn as a
  `currentColor` mask) in `rune/icons/tarka.svg`, tinted with the site's accent `#FB5B34`, so its
  card and its row in the Plans panel are recognisable at a glance.

## 1.11.1 — 2026-12-25

- The Plans panel lists **every** configured account, not only the ones with a 5-hour or weekly meter,
  so a limitless plan (Tarka Unlimited) shows its name, its plan pill and its monthly price. Its
  checkbox is left out because it has no arc to draw in the header.
- Each row now carries its own price, and the panel spells the sum out as **Total per month**.

## 1.11.0 — 2026-12-25

- Tarka Unlimited is a provider of its own now: a card with `Unlimited`, no 5-hour or weekly windows,
  the monthly price from the preset, and a note that the month's token total lives in the Tarka
  console. The console session token is HTTP-only and the Control API refuses a seat key, so the
  card does not invent a spend figure.

## 1.10.0 — 2026-12-25

- Each account can carry its monthly price and renewal date. The price defaults to a public preset for
  its plan (Tarka Unlimited €9.50, ChatGPT Plus $20, Claude Pro $20) and is editable per account in
  Settings → Usage: type `9.50 EUR` or `0` for free, and a renewal date as `YYYY-MM-DD`.
- The Plans panel and the Usage header show the **total paid per month**, summed per currency and never
  converted.
- The RPC carries `cost`, `renewsAt`, `monthlyTotal`, and the shape a limitless plan needs
  (`limitless` + `counters`), so a provider without a cap draws "spent / ∞" rows instead of percentages.

## 1.9.1 — 2026-12-16

- The empty state moved to a full-width strip under the window (`window.bottom`), the one slot that is mounted on
  every screen, including a new session with no header: it reads *Usage meters are on, but no provider is set up
  yet*, offers **Set up a provider** and **Later**, and stops for good once an account reads.
- `home.main` and `new-session.composer.after` did not draw on the build's new-session screen, so the card under
  the composer is gone.

## 1.9.0 — 2026-12-16

- A fresh install with no provider no longer looks dead: under the new-session composer a card says the meters
  are on but nothing is set up, with **Set up a provider** into Settings, and inside a session a **Set up usage**
  button sits where the rings would be.
- Both are shown only while every account reports `configured: false`; a configured provider that fails keeps
  its own card and reason.

## 1.8.0 — 2026-12-16

- Settings > Subscription usage is now the plugin's control panel: an About block (release, app, contract, what it
  reads, that it uploads nothing, GitHub), a switch for each surface (header rings, Plans panel, optional Providers
  panel), and Usage beside Providers in two columns (stacked on a narrow window).
- Cards and meters take their parent's width, so the columns stay even at any window size.
- The header card shows a single Settings button when the Plans panel is off.

## 1.7.1 — 2026-12-16

- Settings has one page for the plugin, **Subscription usage**, with the whole surface in order: **Usage** (the
  account cards, rename and Refresh), **Detected** (OpenCode's OpenAI sign-in, the Codex CLI) and **Providers**
  (the setup guides). Settings search matches Usage and Providers.

## 1.7.0 — 2026-12-16

- Both halves ship as one package: `package.json` exports `.` (server) and `./gui-experimental` pointing at
  `rune/plugin.toml`, so a single `plugins` entry delivers the window plugin and its server, and a range such as
  `@^1.7.0` can update itself.
- Verified against the app's own server: it resolves the manifest, watches `rune/plugin.toml`, and serves the
  plugin's RPC from that entry.

## 1.6.1 — 2026-12-16

- The Plans panel and the setup page are opt-in: `launcher: false` keeps the panel out of the side panel's **+**
  menu, and Add provider became the settings page **Usage providers** (`mod+shift+y`).
- Providers with no credential source stay hidden and their steps live in that page.

## 1.6.0 — 2026-12-16

- Every card in the Plans panel can rename its account with the pencil: the name is stored in the plugin's own
  store, keyed by provider and account id, and never touches the provider's files.
- An empty name falls back to the configured label.

## 1.5.1 — 2026-12-16

- The setup page separates what it detected (OpenAI connected, Codex installed) from the provider guides.
- The header card's two buttons became a primary and an outline button of equal width.

## 1.5.0 — 2026-12-16

- The header card opens an Add provider panel: what each provider needs, the command that sets it up, how to give it
  several accounts, and a prompt naming this app and plugin for a coding agent to run.
- A provider with no credential source reports `configured: false`: it is no longer drawn as a warning card.
- The server reports an OpenCode OpenAI sign-in the ChatGPT card can borrow.

## 1.4.1 — 2026-12-16

- The header card stays on screen: its account list scrolls past a fixed height, and only accounts with a 5-hour or
  weekly window are offered.

## 1.4.0 — 2026-12-16

- Contract 1.21 and `capabilities = ["server-write"]`: without the capability a third-party plugin's POST to its
  own RPC is refused.
- The docs and install paths speak of OpenCode Dev rather than Rune. 1.3.0 remains the release for older builds.
