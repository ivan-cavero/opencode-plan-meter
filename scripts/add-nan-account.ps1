# Thin wrapper: the logic lives in add-nan-account.mjs, which also runs on Linux and macOS.
& node (Join-Path $PSScriptRoot "add-nan-account.mjs") @args
exit $LASTEXITCODE
