# Thin wrapper: the logic lives in install.mjs, which also runs on Linux and macOS.
& node (Join-Path $PSScriptRoot "install.mjs") @args
exit $LASTEXITCODE
