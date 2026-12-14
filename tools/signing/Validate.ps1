#requires -Version 7.4
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location "$PSScriptRoot/../.."
npm.cmd test
npm.cmd run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets --features custom-protocol -- -D warnings
npm.cmd run test:engine
cargo build --release --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol --example webview-check
node tools/desktop-test.mjs --release
node tools/restart-test.mjs --release
