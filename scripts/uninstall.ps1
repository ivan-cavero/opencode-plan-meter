# Thin wrapper: the logic lives in uninstall.mjs, which also runs on Linux and macOS.
& node (Join-Path $PSScriptRoot "uninstall.mjs") @args
exit $LASTEXITCODE
