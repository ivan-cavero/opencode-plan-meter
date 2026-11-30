#Requires -Version 7
<#
.SYNOPSIS
  Installs OpenCode Plan Meter: registers the server plugin and links the Rune window plugin.
#>
param(
  [string]$ConfigDir = (Join-Path $HOME ".config\opencode")
)
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$config = Join-Path $ConfigDir "opencode.json"

# 1. Server part: add this folder to the global plugins list.
if (-not (Test-Path $config)) {
  New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
  '{ "$schema": "https://opencode.ai/config.json" }' | Set-Content -Path $config -Encoding utf8
}
$raw = Get-Content -Raw -Path $config
try { $json = $raw | ConvertFrom-Json -AsHashtable }
catch { throw ($config + " is not plain JSON (comments?). Add '" + $repo + "' to its plugins list by hand.") }
$plugins = @()
if ($json.ContainsKey("plugins")) { $plugins = @($json["plugins"]) }
$already = $plugins | Where-Object { ($_ -is [string] -and $_ -eq $repo) -or ($_ -is [hashtable] -and $_["package"] -eq $repo) }
if (-not $already) {
  Copy-Item $config "$config.bak" -Force
  $json["plugins"] = @($plugins + $repo)
  $json | ConvertTo-Json -Depth 64 | Set-Content -Path $config -Encoding utf8
  Write-Host "Registered server plugin in $config (backup: opencode.json.bak)"
} else {
  Write-Host "Server plugin already registered in $config"
}

# 2. Window part: link rune/ where OpenCode Rune looks for user plugins.
$pluginsDir = Join-Path $env:APPDATA "rune-opencode\plugins"
$link = Join-Path $pluginsDir "usage-meter"
New-Item -ItemType Directory -Force -Path $pluginsDir | Out-Null
if (Test-Path $link) { Remove-Item $link -Force -Recurse }
New-Item -ItemType Junction -Path $link -Target (Join-Path $repo "rune") | Out-Null
Write-Host "Linked $link -> $repo\rune"

Write-Host ""
Write-Host "Done. Quit OpenCode Rune completely, reopen it, enable 'Subscription usage' when asked,"
Write-Host "then open the Plans tab from the side panel's + menu or with Ctrl+Shift+U."
