#!/usr/bin/env bash
# Use an interactive login session for the WKWebView tests.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s):$(uname -m)" = Darwin:arm64
chip=$(sysctl -n machdep.cpu.brand_string)
case "$chip" in
  "Apple M4"*) ;;
  *) echo "M4 qualification requires M4 hardware"; exit 1 ;;
esac
revision=$(git rev-parse HEAD)
test -z "$(git status --porcelain)"
mkdir -p src-tauri/target
log=$(mktemp "src-tauri/target/m4-check.XXXXXXXX")
exec > >(tee "$log") 2>&1
echo "$revision $chip $(sw_vers -productVersion)"
npm ci
npm test
npm run build
args=(--locked --manifest-path src-tauri/Cargo.toml --features custom-protocol)
cargo test --lib "${args[@]}"
cargo build --release --examples "${args[@]}"
node tools/engine-test.mjs
node tools/solid-test.mjs
node tools/desktop-test.mjs --release
node tools/restart-test.mjs --release
if [[ -n "${STUDIO_NAS_FIXTURE:-}" ]]; then
  cargo test --lib "${args[@]}" network_sample -- --nocapture
fi
if [[ -n "${STUDIO_VENDOR_CORPUS:-}" ]]; then
  node tools/vendor-corpus.mjs "$STUDIO_VENDOR_CORPUS"
fi
test "$(git rev-parse HEAD)" = "$revision"
if [[ "${1:-}" = --sign ]]; then
  bash tools/signing/MacRelease.sh
else
  npm run tauri -- build --ci --no-sign
  for image in src-tauri/target/release/bundle/dmg/*.dmg; do hdiutil verify "$image"; done
fi
echo "M4 checks passed for $revision. Log at $log"
