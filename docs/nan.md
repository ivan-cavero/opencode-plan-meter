# NaN provider

How Plan Meter reads NaN Builders, how accounts (API keys) are managed, and how to add more of them.
Code: [`src/quota/nan.ts`](../src/quota/nan.ts). Icon: `rune/icons/nan.svg`.

## What a card shows

| Part | Source |
| --- | --- |
| Plan pill (`Inference`, `Premium`...) | The allowance the key's billing period carries: 14,000 credits is Inference, 40,000 is Premium |
| Billing-period meter, with reset countdown | `credits.used` of `credits.allowance` for the current period |
| Credits left | `credits.remaining` of `credits.allowance` (plus a note when pack credits are also available) |
| Period end | `credits.period_end` |

Percentages are computed from the numbers `GET /v1/usage` reports; nothing is estimated from local
usage. Note that the headline token totals NaN reports are mostly cached input tokens: the meter
deliberately follows **credits**, not tokens.

## How accounts work

NaN sells memberships, and each membership has its own API key, its own allowance and its own billing
period (periods start on the day the membership was bought, so two keys rarely reset together).
**One account = one member API key.** Keys are personal and non-transferable, so a key belongs to
exactly one card.

An account's key is resolved server-side, in this order:

1. `apiKeyEnv`: the named environment variable in the OpenCode server process.
2. `keyFile`: a file holding the key on its own line (a leading `~` is expanded).
3. `NAN_API_KEY`, when the account names neither.

There is deliberately **no inline-key option**: a live member key in `opencode.json` would sit in a
world-readable config file. Key files under `~/.plan-meter/` with mode `0600` are the norm; loading
the OpenCode desktop app from a GUI usually does not inherit shell variables, so `apiKeyEnv` suits
servers and terminals launched with the variable set.

### Where the data comes from

`GET <apiBase>/usage`, with the account's key as a bearer token. Whatever window is asked for, the
response always carries the **current billing period** in its `credits` block (`allowance`, `used`,
`remaining`, `pack_credits`, `frozen`, per-model `model_limits`), so Plan Meter makes one
parameterless read per key per refresh. The usage endpoint is metered separately by NaN (30 requests
per minute per key); after a `429` the reader backs off for that key only, and the panel's cache
keeps repeat reads away from the provider.

The default `apiBase` is `https://api.nan.builders/v1`. The Helmcode enterprise service
(`https://api.helmcode.com/v1`) is the same API on another host: point `apiBase` at it.

## Configuration

Options of the plugin entry in `~/.config/opencode/opencode.json`:

```jsonc
{
  "plugins": [
    {
      "package": "C:\\path\\to\\opencode-plan-meter",
      "options": {
        "nanAccounts": [
          { "id": "main", "label": "NaN main", "apiKeyEnv": "NAN_API_KEY" },
          { "id": "work", "label": "NaN work", "keyFile": "~/.plan-meter/nan-work.key" }
        ]
      }
    }
  ]
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique, stable. Repeats are ignored. It keys the card and its last-reading cache |
| `label` | no | Card title. Default: `NaN`, or `NaN · <id>` when there are several accounts |
| `apiKeyEnv` | no | Name of the environment variable holding the key |
| `keyFile` | no | File holding the key. Takes precedence over `NAN_API_KEY` when `apiKeyEnv` is absent |
| `apiBase` | no | API base for this account (global override: `nanApiBase`, then `NAN_API_BASE`) |

- With **no** `nanAccounts`, there is one account: the `NAN_API_KEY` environment variable.
- With the list present, **only listed accounts get a card**.

## Adding an account

Generate the key first: sign in at cloud.nan.builders, open user settings, "API Keys", and create a
key for the membership to meter. Then register it (needs the plugin installed with
`node scripts/install.mjs`), on Windows, Linux and macOS:

```sh
# key in a file (recommended for the desktop app)
node scripts/add-nan-account.mjs --id work --label "NaN work" --file ~/.plan-meter/nan-work.key

# or key already exported in the server's environment
node scripts/add-nan-account.mjs --id work --label "NaN work" --env NAN_API_KEY_WORK
```

Options: `--config-dir <dir>`.

Keep key files private and out of shell history:

```sh
mkdir -p ~/.plan-meter
umask 077
# paste the key (one line), then save:
$EDITOR ~/.plan-meter/nan-work.key
```

The script adds the account to `opencode.json` (backup in `opencode.json.bak`) without ever reading
or printing the key. Then restart the OpenCode server (or OpenCode Dev), or reload plugins.

Manual way: write the key file, then add the entry by hand as in the configuration example above.

## Removing or replacing an account

- Remove its entry from `nanAccounts` and, if you want, delete its key file.
- To rotate a key, generate a new one at cloud.nan.builders, replace the file's contents (or the
  environment variable), and reload. No configuration change is needed.

## Plan names

The pill follows the allowance of the current period:

| Allowance | Pill | Meter |
| --- | --- | --- |
| 14,000 credits | `Inference` | Billing-period credits |
| 40,000 credits | `Premium` | Billing-period credits |
| Another positive allowance | `Credits plan` | Billing-period credits |
| 0 (no subscription, credit packs only) | `Credit packs` | None; the pack balance shows as credits left |

## Errors

| Card note | Cause | Fix |
| --- | --- | --- |
| `No NaN API key...` | Neither `NAN_API_KEY` nor an account key source is set | Set the variable, or add a `nanAccounts` entry |
| `Environment variable ... is not set...` | The named variable is missing in the server process | Export it where the server starts, or switch the account to `keyFile` |
| `NaN key file not found / is empty...` | `keyFile` points at a missing or empty file | Fix the path or the file contents |
| `NaN refused this API key...` | The key was revoked, rotated or mistyped (401/403) | Generate a fresh member key and update the file or variable |
| `NaN rate-limited the usage read...` | 30 usage reads/minute for this key were exceeded | Wait a few minutes; the card recovers on its own |
| `NaN returned no billing-period credits` | No allowance and no pack credits on this key | Check the membership and packs on the NaN dashboard |

When a read fails but an earlier one worked, the card keeps the last good numbers and says which
reading it shows.

## Security notes

- Keys stay in the server process. The RPC schema (`rpc.ts`) lets only labels, percentages, reset
  times and balances through.
- There is no inline-key option, so no live key ever lands in `opencode.json`.
- Key files under `~/.plan-meter` contain live keys: keep them mode `0600`, and do not commit or
  share them.

## Checking from a terminal

```sh
PLAN_METER_OPTIONS='{"nanAccounts":[{"id":"work","keyFile":"~/.plan-meter/nan-work.key"}]}' node scripts/smoke.ts
```

On PowerShell set `$env:PLAN_METER_OPTIONS` first. `bun scripts/smoke.ts` works too.

Prints one line per card (labels and percentages only).

## Adding another provider

NaN is one entry of `PROVIDERS` in `src/quota/index.ts`. Its reader returns a list of accounts,
which is how one provider produces several cards. See [CONTRIBUTING.md](../CONTRIBUTING.md#adding-a-provider).
