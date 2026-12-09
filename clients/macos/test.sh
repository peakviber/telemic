#!/bin/bash
# Unit tests for macOS client logic & telemic-core FFI, then the app's end-to-end self-test.
# The self-test never feeds the real Telemic driver, so it is safe while the mic is in use.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
python3 -B Tests/release_tools_test.py

if ! command -v cargo >/dev/null 2>&1; then
  for d in "$HOME/.cargo/bin" /opt/homebrew/opt/rustup/bin /usr/local/opt/rustup/bin; do
    [ -x "$d/cargo" ] && export PATH="$d:$PATH" && break
  done
fi

HOST_ARCH=$(uname -m)
HOST_TRIPLE="aarch64-apple-darwin"
[ "$HOST_ARCH" = "x86_64" ] && HOST_TRIPLE="x86_64-apple-darwin"
CORE_DIR=../../core

if [ ! -f "$CORE_DIR/target/$HOST_TRIPLE/release/libtelemic_core.a" ]; then
  MACOSX_DEPLOYMENT_TARGET=26.0 cargo build --release --manifest-path "$CORE_DIR/Cargo.toml" --target "$HOST_TRIPLE"
fi

CORE=(App/Sources/Support.swift App/Sources/Migration.swift App/Sources/Receiver.swift App/Sources/UpdateChannel.swift)
swiftc -O -swift-version 5 \
  -import-objc-header "$CORE_DIR/include/telemic.h" \
  -L "$CORE_DIR/target/$HOST_TRIPLE/release" -ltelemic_core \
  -framework Security -framework SystemConfiguration -framework CoreFoundation \
  -o build/unit-tests "${CORE[@]}" Tests/Unit/main.swift
./build/unit-tests

if [ -x build/Telemic.app/Contents/MacOS/Telemic ]; then
  echo
  build/Telemic.app/Contents/MacOS/Telemic --selftest
fi
