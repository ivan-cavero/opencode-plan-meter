# ChatGPT provider

How Plan Meter reads ChatGPT (Codex), where the sign-in comes from, and the one login method it cannot use.
Code: [`src/quota/chatgpt.ts`](../src/quota/chatgpt.ts). Icon: `rune/icons/chatgpt.svg`.

## What a card shows

| Part | Source |
| --- | --- |
| Plan pill (`Plus`, `Pro`, `Free`...) | `plan_type` |
| 5-hour and weekly meters, with reset countdowns | `rate_limit.primary_window` / `secondary_window`, identified by `limit_window_seconds` (18,000 s and 604,800 s), never by position |
| Extra meters, when present | `additional_rate_limits` buckets (for example a per-model limit) and the separate code-review limit |
| Credits left | `credits.balance` when the account has credits and they are not unlimited |

Percentages are reported by ChatGPT itself in `used_percent`; nothing is estimated from local token counts.
A 30-day window (reported on some Free accounts) shows as a monthly meter instead of being squeezed into the weekly ring.

## Where the data comes from

`GET https://chatgpt.com/backend-api/wham/usage` — the endpoint ChatGPT's own usage page reads — with a
ChatGPT OAuth access token as a bearer token, plus the `ChatGPT-Account-Id` header when the credential states one.
This is an internal, undocumented endpoint: if ChatGPT changes its shape or access rules, the card reports
that usage is unavailable rather than inventing numbers.

### Which sign-in is used, in order

1. **OpenCode's active OpenAI connection.** Inside the OpenCode server the plugin asks OpenCode for its
   `openai` connection and resolves it in memory. Only the access token, its expiry and the account id are
   kept; the refresh token is discarded immediately and never stored. This is the sign-in already made in
   OpenCode, so no new login is needed — as long as it is a login the usage endpoint accepts (see below).
2. **Codex CLI**: `auth.json` in the Codex config dir (`codexConfigDir`, else `$CODEX_HOME`, else `~/.codex`),
   tokens `access_token` / `account_id`. Run `codex login` once and sign in with ChatGPT. An `auth.json` holding
   only an `OPENAI_API_KEY` is reported as such: API-key billing has no ChatGPT subscription allowance to show.
3. **OpenCode 1.x**: the `openai` OAuth entry in `auth.json` in OpenCode's data dir
   (`$XDG_DATA_HOME/opencode/auth.json`, else `~/.local/share/opencode/auth.json`).

Like the Claude reader, Plan Meter never refreshes a token itself. Access tokens expire within hours; the
owner (Codex CLI or OpenCode) refreshes the sign-in when it uses it. The card therefore asks you to run
`codex login` or use ChatGPT in OpenCode once when the saved token has expired.

### The `chatgpt-token-sharing` login does not work here

OpenCode also offers a direct ChatGPT login (method `chatgpt-token-sharing`). It works for using ChatGPT
models, but ChatGPT's usage endpoint rejects its tokens (`401`, code `no_matching_rule`). If your card says so:

- run `codex login` once (same ChatGPT account), or
- reconnect OpenAI in OpenCode using the legacy Codex browser/device login instead,

then reload. No Plan Meter setting can make a token-sharing token accepted.

## Several accounts

Like OpenDesign and NaN, ChatGPT supports one card per account through `chatgptAccounts`. Each account must
point at **its own** sign-in — point two accounts at the same folder and both cards show the same numbers.

| Field | Meaning |
| --- | --- |
| `id` | Stable, unique card id (required). The card shows as `chatgpt` when the id is `chatgpt`, else `chatgpt-<id>`. |
| `label` | Card title. Defaults to `ChatGPT`, or `ChatGPT · <id>` when several accounts are configured. |
| `codexDir` | Folder holding this account's `auth.json` (its own Codex config dir). A leading `~` is expanded. |
| `authFile` | Explicit `auth.json` path for this account; wins over `codexDir`. |
| `useOpencode` | `true` ties the card to OpenCode's active OpenAI connection (resolved in memory by the server). |

An account with an explicit `authFile`/`codexDir` uses only that file: if it is missing, the card says where it
looked instead of silently showing another account's numbers. An account with no source (and the default single
account, when `chatgptAccounts` is omitted) follows the resolution chain above.

To sign in a second Codex account into its own folder:

```powershell
# Windows (PowerShell)
$env:CODEX_HOME = "$HOME\.codex-work"
codex login
```

```sh
# Linux / macOS
CODEX_HOME="$HOME/.codex-work" codex login
```

Then reference that folder as the account's `codexDir`, save `opencode.json`, and reload the plugin
(a full OpenCode Dev restart is the reliable way). The OpenCode-connection account needs no file at all — but remember
the `chatgpt-token-sharing` caveat above: that card works only with a compatible legacy Codex login.

## Configuration

Options of the plugin entry in `~/.config/opencode/opencode.json`:

```jsonc
{
  "plugins": [
    {
      "package": "C:\\path\\to\\opencode-plan-meter",
      "options": {
        "enabled": ["chatgpt"],                  // readers to run (default: all)
        "codexConfigDir": "C:\\Users\\me\\.codex",     // Codex config dir (default: ~/.codex, or $CODEX_HOME)
        "chatgptAccounts": [                   // one card per account (see above)
          { "id": "personal", "label": "ChatGPT personal", "codexDir": "C:\\Users\\me\\.codex" },
          { "id": "work", "useOpencode": true }
        ]
      }
    }
  ]
}
```

`CODEX_HOME` is honoured as well. To check the reader from a terminal without OpenCode, `node scripts/smoke.ts`
prints labels and percentages only.
