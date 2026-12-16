# OpenDesign provider

How Plan Meter reads OpenDesign, how accounts are managed, and how to add more of them.
Code: [`src/quota/opendesign.ts`](../src/quota/opendesign.ts). Icon: `rune/icons/opendesign.svg`.

## What a card shows

| Part | Source |
| --- | --- |
| Plan pill (`Free`, `Go`, `Pro`...) | The account's own billing data, see [Plan names](#plan-names) |
| 5-hour and weekly meters, with reset times | `designPlanWindows` of the workspace billing snapshot |
| Wallet | Workspace wallet for an owner; the account's personal balance for a shared member |
| Period end | `subscriptionCurrentPeriodEnd` of the billing summary (owners only) |

Percentages are computed from the credits the API reports (`limitCredits`, `remainingCredits`); nothing is
estimated from local usage.

## How accounts and sign-in work

OpenDesign's CLI, **Vela** (`vela.exe`, shipped inside the Open Design app), keeps one signed-in session in
`<home>/.amr/config.json`. It has a single profile per folder (`prod`); `VELA_PROFILE` only switches
*environments* (`prod`, `test`, `local`, `feature-test`), not accounts. Running `vela login` again in the same
folder **replaces** the previous account.

So **one account = one home folder**. Vela finds its home through `USERPROFILE`/`HOME`, and Plan Meter starts it
with those two variables (on every OS) pointing at the account's folder.

```
~                                  <- the account signed in to the Open Design app (no "home" option)
  .amr/config.json
~/.plan-meter/work                 <- an extra account (option "home")
  .amr/config.json
```

Each `config.json` holds keys. Plan Meter reads the session file only on the server, uses the control key for
the billing request, and sends the window nothing but labels and numbers.

### Where the data comes from

1. **Billing API** (preferred): `GET <apiUrl>/api/v1/workspaces/<id>/billing/snapshot` and
   `GET <apiUrl>/api/v1/billing/summary`, with the session's control key as a bearer token. The body names the
   workspace owner and plan.
2. **`vela` CLI** (fallback): `billing workspace-snapshot`, `billing preflight`, `billing summary`. Its JSON is
   trimmed (no owner, no plan), so cards read through the CLI cannot tell a shared member from an owner.
3. **Workspace discovery** always uses `vela team-projects list`, so the CLI must be installed.

The inference key (`sk-amr-...`) is not used: it cannot read billing.

## Configuration

Options of the plugin entry in `~/.config/opencode/opencode.json`:

```jsonc
{
  "plugins": [
    {
      "package": "C:\\path\\to\\opencode-plan-meter",
      "options": {
        "opendesignAccounts": [
          { "id": "main", "label": "OpenDesign main" },
          { "id": "work", "label": "OpenDesign work", "home": "~/.plan-meter/work" }
        ],
        "velaPath": "C:\\...\\vela.exe"
      }
    }
  ]
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique, stable. Repeats are ignored. It keys the card and its last-reading cache |
| `label` | no | Card title. Default: `OpenDesign`, or `OpenDesign · <name>` when there are several accounts |
| `home` | no | Folder with `.amr/config.json`. Default: your own home. A leading `~` is expanded |
| `workspaceId` | no | Pin the workspace instead of discovering it |

- With **no** `opendesignAccounts`, there is one account: the one signed in to the Open Design app.
- With the list present, **only listed accounts get a card**. Add an entry without `home` to keep the app's
  account.
- `velaPath` (or `VELA_BIN`) points at `vela` when it is not on your `PATH` or in the default install location.
  Linux and macOS install folders are best guesses; set it if the card says "Vela CLI not found". The global
  `workspaceId` option applies only when there is a single account.

## Adding an account

Quick way (needs the plugin installed with `node scripts/install.mjs`), on Windows, Linux and macOS:

```sh
node scripts/add-opendesign-account.mjs --id work --label "OpenDesign work"
```

Options: `--home <dir>`, `--vela <path>`, `--config-dir <dir>`, `--no-login` (register only).

It creates `~/.plan-meter/opendesign-work`, runs `vela login` with that folder as home, and adds the account to
`opencode.json` (backup in `opencode.json.bak`). `vela login` prints a link and a code:

1. Open the link in a **private window**. A normal one reuses the browser's current Open Design session and
   would sign in the wrong account.
2. Sign in to the account to add and confirm the code.

Then restart the OpenCode server (or OpenCode Dev). If you had no `opendesignAccounts` before, add an entry without
`home` for the account signed in to the app, or it loses its card.

Manual way: create the folder, run `vela login` with `USERPROFILE` and `HOME` set to it, then add the entry
by hand.

```sh
# Linux / macOS
mkdir -p ~/.plan-meter/opendesign-work
HOME=~/.plan-meter/opendesign-work vela login
```

```powershell
# Windows (use a new terminal afterwards, so the rest of the session does not keep that home)
$h = "$HOME\.plan-meter\opendesign-work"; New-Item -ItemType Directory -Force $h | Out-Null
$env:USERPROFILE = $h; $env:HOME = $h
& "$env:LOCALAPPDATA\Programs\Open Design\resources\open-design\bin\vela.exe" login
```

## Removing or replacing an account

- Remove its entry from `opendesignAccounts` and, if you want, delete its home folder. Deleting the folder
  signs that account out of Plan Meter only.
- To switch the account on a card, run `vela login` again with the same home folder.

## Plan names

The pill follows the account, not the workspace it happens to use:

| Situation | Pill | Windows | Wallet |
| --- | --- | --- | --- |
| Owner of a paid workspace | The workspace plan, e.g. `Go` | Workspace limits | Workspace wallet |
| Member of someone else's workspace | `<personal plan> · shared <workspace plan>`, e.g. `Free · shared Go` | The owner's limits | The member's own balance |
| No workspace plan | Personal tier (`membershipTier`) or `Free` | None | Personal balance |

An account is a *member* when the snapshot's `workspaceMemberId` differs from `owner.workspaceMemberId`.
Members of one workspace share one pool of limits, so their cards show the same numbers; that is OpenDesign's
`billingMode: shared`, not a reading error. Removing a member from the workspace gives them their own workspace and
the card switches to their own plan on the next read.

## Errors

| Card note | Cause | Fix |
| --- | --- | --- |
| `Vela CLI not found` | `vela` is not on `PATH` or at a known path | Set `velaPath` or `VELA_BIN` |
| `Not signed in to Open Design in <home>` | No session in that folder | Run `vela login` with that home, or the add script |
| `Vela could not read the billing snapshot` | Session expired or API unreachable | `vela auth status` with the same home, then `vela login` |
| `OpenDesign returned no plan windows` | No windows and no wallet in the response | Check the account on the Open Design dashboard |

When a read fails but an earlier one worked, the card keeps the last good numbers and says which reading it shows.

## Security notes

- Keys stay in the server process. The RPC schema (`rpc.ts`) lets only labels, percentages, reset times and
  balances through.
- `vela` is started with an argument vector (no shell) and a fixed set of subcommands.
- Session folders under `~/.plan-meter` contain live keys: do not commit or share them.

## Checking from a terminal

```sh
PLAN_METER_OPTIONS='{"opendesignAccounts":[{"id":"main"},{"id":"work","home":"~/.plan-meter/work"}]}' node scripts/smoke.ts
```

On PowerShell set `$env:PLAN_METER_OPTIONS` first. `bun scripts/smoke.ts` works too.

Prints one line per card (labels and percentages only).

## Adding another provider

OpenDesign is one entry of `PROVIDERS` in `src/quota/index.ts`. Its reader returns a list of accounts, which is
how one provider produces several cards. See [CONTRIBUTING.md](../CONTRIBUTING.md#adding-a-provider).
