#Requires -Version 7
<# .SYNOPSIS Removes OpenCode Plan Meter's registration and Rune link. Leaves this folder untouched. #>
param(
  [string]$ConfigDir = (Join-Path $HOME ".config\opencode")
)
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$config = Join-Path $ConfigDir "opencode.json"

$link = Join-Path $env:APPDATA "rune-opencode\plugins\usage-meter"
if (Test-Path $link) { Remove-Item $link -Force -Recurse; Write-Host "Removed $link" }

if (Test-Path $config) {
  $json = Get-Content -Raw -Path $config | ConvertFrom-Json -AsHashtable
  if ($json.ContainsKey("plugins")) {
    $kept = @($json["plugins"] | Where-Object { -not (($_ -is [string] -and $_ -eq $repo) -or ($_ -is [hashtable] -and $_["package"] -eq $repo)) })
    if ($kept.Count -ne @($json["plugins"]).Count) {
      Copy-Item $config "$config.bak" -Force
      $json["plugins"] = $kept
      $json | ConvertTo-Json -Depth 64 | Set-Content -Path $config -Encoding utf8
      Write-Host "Removed server plugin from $config (backup: opencode.json.bak)"
    }
  }
}
Write-Host "Restart OpenCode Rune to finish."
