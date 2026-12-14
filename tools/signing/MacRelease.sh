#!/bin/bash
# Run from a reviewed checkout on the macOS release workstation.
set -euo pipefail
cd "$(dirname "$0")/../.."

test "$(uname -s):$(uname -m)" = 'Darwin:arm64'
: "${APPLE_SIGNING_IDENTITY:?Set this to the Developer ID Application identity in Keychain}"
: "${STUDIO_NOTARY_PROFILE:?Set this to the local notarytool Keychain profile name}"
case "$APPLE_SIGNING_IDENTITY" in
  'Developer ID Application: '*) ;;
  *) echo 'A Developer ID Application signing identity is required.' >&2; exit 1 ;;
esac
export APPLE_SIGNING_IDENTITY
node tools/version.mjs
revision="$(git rev-parse HEAD)"
test -z "$(git status --porcelain)" || { echo "Commit changes before signing" >&2; exit 1; }

# Use Tauri for signing the app during packaging. Use the named Keychain
# profile for the outer DMG submission so credentials stay out of the shell.
unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID APPLE_API_ISSUER APPLE_API_KEY APPLE_API_KEY_PATH
npm run tauri -- build --ci
bundle_dir=src-tauri/target/release/bundle
app="$bundle_dir/macos/STLWarehouse Studio.app"
version="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")"
image="$bundle_dir/dmg/STLWarehouse Studio_${version}_aarch64.dmg"
test -f "$image"
codesign --verify --deep --strict "$app"
codesign --force --sign "$APPLE_SIGNING_IDENTITY" --timestamp "$image"
codesign --verify --strict "$image"
xcrun notarytool submit "$image" --keychain-profile "$STUDIO_NOTARY_PROFILE" --wait
xcrun stapler staple "$image"
xcrun stapler validate "$image"
spctl --assess --type open --context context:primary-signature "$image"
test "$version" = "$(node -p "require('./package.json').version")"
test "$(git rev-parse HEAD)" = "$revision" && test -z "$(git status --porcelain)"
stage="$(mktemp -d src-tauri/target/mac-signed.XXXXXXXX)"
name="STLWarehouse.Studio_${version}_arm64.dmg"
cp "$image" "$stage/$name"
(cd "$stage" && shasum -a 256 "$name" > SHA256SUMS)
printf '{"version":"%s","revision":"%s","notarized":true}\n' "$version" "$revision" > "$stage/build.json"
echo "Verified Mac package and receipt in $stage"
