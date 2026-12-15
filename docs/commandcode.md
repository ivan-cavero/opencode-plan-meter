# Command Code provider

How Plan Meter reads Command Code (commandcode.ai) and where its sign-in comes from.
Code: [`src/quota/commandcode.ts`](../src/quota/commandcode.ts). Icon: `rune/icons/commandcode.svg`.

## What a card shows

| Part | Source |
| --- | --- |
| Plan pill (`Go`, `GOAT`, `Pro`, `Provider`, `Max`, `Ultra`, `Teams Pro`) | `data.planId` from `/alpha/billing/subscriptions` |
| 5-hour and weekly meters, with reset countdowns | `windowLimits.fiveHour` / `windowLimits.weekly` from `/alpha/billing/credits` |
| Monthly credits meter, resetting at period end | Used/remaining against the plan's monthly credit cap (`max(cap, monthlyCredits) + purchasedCredits + freeCredits`), matching the Command Code CLI's usage view |
| Wallet (USD) | Remaining credits: `monthlyCredits + purchasedCredits + freeCredits` |
| Period end | `data.currentPeriodEnd` from `/alpha/billing/subscriptions` |

Percentages are computed from the provider's own `used` and `cap` values; nothing is estimated from local
token counts. The wallet limit (when shown in the RPC) uses the plan's monthly credit cap plus any
purchased or free credits, matching the Command Code CLI's own `/usage` view.

## Where the data comes from

- `GET https://api.commandcode.ai/alpha/whoami?limits=1` — account/org id (optional).
- `GET https://api.commandcode.ai/alpha/billing/credits?orgId=...` — remaining credit pools and rolling
  `fiveHour` / `weekly` window limits.
- `GET https://api.commandcode.ai/alpha/billing/subscriptions?orgId=...` — plan id, status and billing
  period (soft-fail: the card still shows windows/credits if this call fails).
- `GET https://api.commandcode.ai/alpha/usage/summary?orgId=...&since=...` — period spend, used only when
  the plan has no known monthly credit cap (soft-fail).

All calls use the account's API key as a bearer token. These are the same endpoints the Command Code CLI
reads for its `/usage` view. The key never leaves the server process; only parsed numbers and labels
cross the RPC boundary.

### Where the API key comes from, in order

With no explicit account source configured:

1. `COMMAND_CODE_API_KEY` in the OpenCode server process environment.
2. The Command Code CLI's own sign-in file: `~/.commandcode/auth.json` (`apiKey` field). Run `cmd login`
   once to create it.

For an account in `commandcodeAccounts`, the source is resolved strictly in this order and an explicit
source has no fallback:

| Field | Meaning |
| --- | --- |
| `id` | Stable, unique card id (required). The card shows as `commandcode` for id `commandcode`, else `commandcode-<id>`. |
| `label` | Card title. Defaults to `Command Code`, or `Command Code · <id>` when several accounts are configured. |
| `apiKeyEnv` | Name of the environment variable holding the key. |
| `keyFile` | File holding the key on its own line. A leading `~` is expanded. |
| `authFile` | Explicit Command Code `auth.json` path (`apiKey` field). Defaults to `~/.commandcode/auth.json`. A leading `~` is expanded. |

There is deliberately **no inline-key option**: a live key in `opencode.json` would sit in a
world-readable config file.

## Several accounts

Like OpenDesign, NaN and ChatGPT, Command Code supports one card per account through
`commandcodeAccounts`. Each account needs its own sign-in file, key file or environment variable:

```jsonc
{
  "plugins": [
    {
      "package": "C:\\path\\to\\opencode-plan-meter",
      "options": {
        "enabled": ["commandcode"],
        "commandcodeAccounts": [
          { "id": "main", "label": "Command Code main", "authFile": "~/.commandcode/auth.json" },
          { "id": "work", "label": "Command Code work", "apiKeyEnv": "COMMAND_CODE_API_KEY_WORK" }
        ]
      }
    }
  ]
}
```

- With **no** `commandcodeAccounts`, there is one default account: `COMMAND_CODE_API_KEY`, then
  `~/.commandcode/auth.json`.
- With the list present, **only listed accounts get a card**.

## Configuration

Options of the plugin entry in `~/.config/opencode/opencode.json`:

```jsonc
{
  "plugins": [
    {
      "package": "C:\\path\\to\\opencode-plan-meter",
      "options": {
        "enabled": ["commandcode"],             // readers to run (default: all)
        "commandcodeAccounts": []               // see above
      }
    }
  ]
}
```

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Card says no Command Code API key | Run `cmd login` (creates `~/.commandcode/auth.json`), or export `COMMAND_CODE_API_KEY` in the OpenCode server's environment. |
| Card says the API key was refused | Run `cmd logout` then `cmd login` to refresh `~/.commandcode/auth.json`, or replace the key in your env/key file. |
| No windows, only wallet | The account's plan does not report rolling 5-hour/weekly windows; credits still show. |
| Several cards show the same numbers | Two `commandcodeAccounts` point at the same auth file/key. Point each at its own source. |
