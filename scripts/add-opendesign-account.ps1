# Thin wrapper: the logic lives in add-opendesign-account.mjs, which also runs on Linux and macOS.
& node (Join-Path $PSScriptRoot "add-opendesign-account.mjs") @args
exit $LASTEXITCODE
