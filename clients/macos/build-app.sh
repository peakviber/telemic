#!/bin/bash
# Builds build/Telemic.app (universal) with the Telemic driver inside.
# Needs Xcode 26: SwiftUI's @Observable and @State are macros, and their compiler plugin
# ships with Xcode, not the Command Line Tools. Signs ad hoc unless SIGN_ID is set.
set -euo pipefail
cd "$(dirname "$0")"

# Use Xcode even while xcode-select still points at the Command Line Tools.
if [ -z "${DEVELOPER_DIR:-}" ] && [[ "$(xcode-select -p 2>/dev/null)" != *.app/* ]]; then
  XCODE=/Applications/Xcode.app
  [ -d "$XCODE" ] || XCODE=$(ls -d /Applications/Xcode*.app 2>/dev/null | tail -1)
  [ -n "$XCODE" ] || { echo "Building Telemic needs Xcode (SwiftUI's macros aren't in the Command Line Tools)." >&2; exit 1; }
  export DEVELOPER_DIR="$XCODE/Contents/Developer"
fi

# Ensure cargo/rustup are on PATH when installed via Homebrew or rustup.
if ! command -v cargo >/dev/null 2>&1; then
  for d in "$HOME/.cargo/bin" /opt/homebrew/opt/rustup/bin /usr/local/opt/rustup/bin; do
    [ -x "$d/cargo" ] && export PATH="$d:$PATH" && break
  done
fi
command -v cargo >/dev/null 2>&1 || { echo "Building Telemic needs Rust (cargo not found on PATH)." >&2; exit 1; }

SIGN_ID="${SIGN_ID:--}"
OUT=build
APP="$OUT/Telemic.app"
CORE_DIR=../../core

./build.sh >/dev/null
./fetch-sparkle.sh

for rust_triple in aarch64-apple-darwin x86_64-apple-darwin; do
  MACOSX_DEPLOYMENT_TARGET=26.0 cargo build --release --manifest-path "$CORE_DIR/Cargo.toml" --target "$rust_triple"
done

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp App/Info.plist "$APP/Contents/Info.plist"
cp -R "$OUT/Telemic.driver" "$APP/Contents/Resources/Telemic.driver"
cp -R App/Resources/*.lproj "$APP/Contents/Resources/"
cp App/Resources/AppIcon.icns "$APP/Contents/Resources/"
cp -R App/Resources/MenuBar "$APP/Contents/Resources/MenuBar"
mkdir -p "$APP/Contents/Frameworks"
cp -R Vendor/Sparkle/Sparkle.framework "$APP/Contents/Frameworks/"

SOURCES=(App/Sources/*.swift)
for arch in arm64 x86_64; do
  rust_triple="aarch64-apple-darwin"
  [ "$arch" = "x86_64" ] && rust_triple="x86_64-apple-darwin"
  swiftc -O -parse-as-library -swift-version 5 \
    -target "$arch-apple-macos26.0" \
    -import-objc-header "$CORE_DIR/include/telemic.h" \
    -L "$CORE_DIR/target/$rust_triple/release" -ltelemic_core \
    -framework Security -framework SystemConfiguration -framework CoreFoundation \
    -F Vendor/Sparkle -framework Sparkle -Xlinker -rpath -Xlinker @executable_path/../Frameworks \
    -o "$OUT/Telemic-$arch" "${SOURCES[@]}"
done
lipo -create -output "$APP/Contents/MacOS/Telemic" "$OUT/Telemic-arm64" "$OUT/Telemic-x86_64"
rm -f "$OUT/Telemic-arm64" "$OUT/Telemic-x86_64"

SPARKLE="$APP/Contents/Frameworks/Sparkle.framework"
if [ "$SIGN_ID" = "-" ]; then
  for item in "$SPARKLE/Versions/B/Autoupdate" "$SPARKLE/Versions/B/Updater.app" "$SPARKLE"; do
    codesign --force --sign - --timestamp=none "$item"
  done
  codesign --force --sign - --timestamp=none "$APP/Contents/Resources/Telemic.driver"
  codesign --force --sign - --timestamp=none "$APP"
else
  # Real identity: hardened runtime + secure timestamp, as notarization requires.
  # Sparkle's helpers first (inside out), as Sparkle's docs describe.
  for item in "$SPARKLE/Versions/B/Autoupdate" "$SPARKLE/Versions/B/Updater.app" "$SPARKLE"; do
    codesign --force --sign "$SIGN_ID" --timestamp --options runtime "$item"
  done
  codesign --force --sign "$SIGN_ID" --timestamp --options runtime "$APP/Contents/Resources/Telemic.driver"
  codesign --force --sign "$SIGN_ID" --timestamp --options runtime --entitlements App/Telemic.entitlements "$APP"
fi

echo "Built $APP"
