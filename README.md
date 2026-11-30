# OpenCode Plan Meter

See how much of your AI subscriptions you have left without leaving **OpenCode Rune**.
Plan Meter adds a **Plans** tab to the session side panel with one card per account: the 5-hour and weekly
allowance, when each window resets, and the wallet balance where the provider has one.

| Provider | What it shows | Where the numbers come from |
| --- | --- | --- |
| **OpenDesign** (Go plan) | 5-hour and weekly limits, wallet, billing period end | The `vela` CLI bundled with the Open Design app, already signed in |
| **Claude** (Pro / Max) | 5-hour session and weekly limits (plus per-model weekly limits when present) | Anthropic's OAuth usage endpoint, using Claude Code's saved sign-in |

Every percentage comes from the provider itself; nothing is estimated from local token counts.

## How it works

Plan Meter has two halves that live in this one repository:

```
OpenCode server                              OpenCode Rune window
+-------------------------------+   HTTP    +------------------------------+
| index.ts  (server plugin)     | <-------- | rune/init.luau (Luau plugin) |
|  RPC  usage.report            |  /api/rpc |  "Plans" side panel          |
|  src/quota/anthropic.ts       | --------> |  polls every 2 minutes       |
|  src/quota/opendesign.ts      |  numbers  |  Refresh, Ctrl+Shift+U       |
+-------------------------------+   only    +------------------------------+
```

- **Server part** (`index.ts`, `rpc.ts`, `src/quota/`) runs inside the OpenCode server. It reads credentials,
  calls each provider, and caches the result for 90 seconds so providers are not hammered.
- **Window part** (`rune/`) is a native Rune plugin written in Luau. It only receives labels, percentages and
  reset times. No token, cookie or key ever reaches the window.

## Requirements

- Windows. The Claude reader is portable; the OpenDesign reader only knows the Windows install paths of `vela`
  today (set `velaPath` or `VELA_BIN` elsewhere; contributions welcome).
- OpenCode Rune desktop app and PowerShell 7 for the install script.
- For Claude: Claude Code signed in (`~/.claude/.credentials.json` exists).
- For OpenDesign: the Open Design desktop app installed and signed in.

## Install

```powershell
git clone https://github.com/ivan-cavero/opencode-plan-meter.git
cd opencode-plan-meter
./scripts/install.ps1
```

The script:

1. Adds this folder to `plugins` in your global `~/.config/opencode/opencode.json` (backing it up to
   `opencode.json.bak` first), so the server part loads in every project.
2. Links `rune/` into `%APPDATA%\rune-opencode\plugins\usage-meter`, the folder Rune scans for user plugins.

Then fully quit and reopen OpenCode Rune. The first time, Rune asks whether to enable **Subscription usage**:
choose **Enable**. Open the panel from the side panel's **+** menu → **Plans**, or press **Ctrl+Shift+U**.

To remove it: `./scripts/uninstall.ps1`.

### Manual install

1. Add the absolute path of this folder to `plugins` in `~/.config/opencode/opencode.json`.
2. Create the Rune link:
   `New-Item -ItemType Junction -Path "$env:APPDATA\rune-opencode\plugins\usage-meter" -Target "<repo>\rune"`

## Configuration

Options go in the plugin entry of `opencode.json`; all are optional.

```jsonc
{
  "plugins": [
    {
      "package": "C:\\path\\to\\opencode-plan-meter",
      "options": {
        "enabled": ["claude", "opendesign"],          // readers to run (default: all)
        "anthropicConfigDir": "C:\\Users\\me\\.claude",  // Claude Code config dir (default: ~/.claude)
        "velaPath": "C:\\...\\vela.exe",               // Open Design CLI (default: auto-detected)
        "workspaceId": "..."                          // OpenDesign workspace (default: discovered)
      }
    }
  ]
}
```

The `VELA_BIN` and `CLAUDE_CONFIG_DIR` environment variables are honoured as well.

## Several OpenDesign accounts

Vela keeps one session per home folder (`<home>/.amr/config.json`), so each extra account gets its own folder:

```powershell
$home2 = "$HOME\.plan-meter\opendesign-work"
New-Item -ItemType Directory -Force $home2 | Out-Null
$env:USERPROFILE = $home2; $env:HOME = $home2
& "$env:LOCALAPPDATA\Programs\Open Design\resources\open-design\bin\vela.exe" login   # approve it in a private window
```

Then list the accounts in the plugin options; one card appears per entry. Without `home`, the account is the one signed in to the Open Design app. The plan name on each card (Free, Go, Pro...) comes from the account's own billing data.

```jsonc
"opendesignAccounts": [
  { "id": "personal", "label": "OpenDesign personal" },
  { "id": "work", "label": "OpenDesign work", "home": "C:\\Users\\me\\.plan-meter\\opendesign-work" }
]
```

Accounts in the same workspace share its plan limits, so their cards show the same numbers.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| No **Plans** entry in the + menu | Check *Settings → Extensions → Plugins* lists **Subscription usage** and that it is on. Make sure the link in `%APPDATA%\rune-opencode\plugins` exists, then restart Rune. |
| "Could not read usage" in red | The server part is not loaded: `opencode plugin list` must show `usage-panel`. |
| Claude card says the token expired | Open Claude Code once; it refreshes its own sign-in. Plan Meter never refreshes tokens itself. |
| OpenDesign card says not signed in | Run `vela login` or sign in from the Open Design app. |

Check the readers from a terminal without OpenCode: `npm install` then `bun scripts/smoke.ts`. It prints labels and
percentages only.

## Security

- Credentials are read from files the official tools already maintain; Plan Meter stores nothing.
- `vela` runs with an argument vector and no shell.
- The window half receives numbers and labels only, validated by the RPC schema in `rpc.ts`.
- Please report security issues privately with GitHub's *Report a vulnerability* button, not in a public issue.

## Contributing

Pull requests are welcome, especially new providers (OpenCode Go, Codex, Gemini...). See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Claude and Anthropic are trademarks of Anthropic, PBC; Open Design is a trademark of its owner.
Their logos only identify each account card. This project is not affiliated with either company.
