#Requires -Version 7
<#
.SYNOPSIS
  Adds another OpenDesign account to Plan Meter: signs it in to its own folder and registers a card.
.EXAMPLE
  ./scripts/add-opendesign-account.ps1 -Id work -Label "OpenDesign work"
.NOTES
  Run it from a terminal. A sign-in link and code are printed; open the link in a private window so the
  browser's existing Open Design session is not reused, then approve it with the account to add.
#>
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9][a-z0-9-]*$')][string]$Id,
  [string]$Label = "OpenDesign $Id",
  [string]$Home2 = (Join-Path $HOME ".plan-meter\opendesign-$Id"),
  [string]$ConfigDir = (Join-Path $HOME ".config\opencode"),
  [string]$Vela
)
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$config = Join-Path $ConfigDir "opencode.json"
if (-not $Vela) { $Vela = Join-Path $env:LOCALAPPDATA "Programs\Open Design\resources\open-design\bin\vela.exe" }
if (-not (Test-Path $Vela)) { throw "vela not found at $Vela. Pass -Vela <path>." }
if (-not (Test-Path $config)) { throw "$config not found. Run scripts/install.ps1 first." }

# 1. Sign in with this account's own session folder (Vela keeps its session under the home folder).
New-Item -ItemType Directory -Force -Path $Home2 | Out-Null
$oldProfile = $env:USERPROFILE; $oldHome = $env:HOME
try {
  $env:USERPROFILE = $Home2; $env:HOME = $Home2
  & $Vela login
  if ($LASTEXITCODE -ne 0) { throw "vela login failed." }
} finally { $env:USERPROFILE = $oldProfile; $env:HOME = $oldHome }

# 2. Register the card in the plugin options.
try { $json = Get-Content -Raw -Path $config | ConvertFrom-Json -AsHashtable }
catch { throw "$config is not plain JSON (comments?). Add the account by hand, see docs/opendesign.md." }
$plugins = @($json["plugins"])
$index = -1
for ($i = 0; $i -lt $plugins.Count; $i++) {
  $p = $plugins[$i]
  if (($p -is [string] -and $p -eq $repo) -or ($p -is [hashtable] -and $p["package"] -eq $repo)) { $index = $i }
}
if ($index -lt 0) { throw "Plan Meter is not registered in $config. Run scripts/install.ps1 first." }
if ($plugins[$index] -is [string]) { $plugins[$index] = @{ package = $repo; options = @{} } }
if (-not $plugins[$index].ContainsKey("options")) { $plugins[$index]["options"] = @{} }
$options = $plugins[$index]["options"]
$accounts = @()
if ($options.ContainsKey("opendesignAccounts")) { $accounts = @($options["opendesignAccounts"]) }
if ($accounts | Where-Object { $_["id"] -eq $Id }) { throw "An account with id '$Id' already exists in the options." }
Copy-Item $config "$config.bak" -Force
$options["opendesignAccounts"] = @($accounts + @{ id = $Id; label = $Label; home = $Home2 })
$json["plugins"] = $plugins
$json | ConvertTo-Json -Depth 64 | Set-Content -Path $config -Encoding utf8
Write-Host "Added '$Label' ($Home2). Backup: opencode.json.bak"
Write-Host "Note: with extra accounts, add an entry for the account signed in to the Open Design app too,"
Write-Host "      for example { \"id\": \"main\", \"label\": \"OpenDesign main\" }, or it will not get a card."
Write-Host "Restart the OpenCode server (or Rune) to apply."
