#!/bin/bash
# Packages build/Telemic.app into dist/Telemic-<version>.dmg: a styled drag-to-install window
# (app icon left, Applications right, arrow between) on a background drawn for this version by
# dmg/background.swift. The window layout is written headless by dmgbuild (dmg/settings.py),
# so this runs the same on a Mac and in CI.
# Unsigned unless SIGN_ID is set; release.sh notarizes and staples the result.
set -euo pipefail
cd "$(dirname "$0")"

APP=build/Telemic.app
[ -d "$APP" ] || ./build-app.sh
VERSION=$(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist")
mkdir -p dist
DMG="dist/Telemic-$VERSION.dmg"

# dmgbuild (pip): use one on PATH (CI installs it), else a private venv under build/.
DMGBUILD=$(command -v dmgbuild || true)
if [ -z "$DMGBUILD" ]; then
  VENV=build/dmgbuild-venv
  if ! "$VENV/bin/dmgbuild" --help >/dev/null 2>&1 \
      || ! cmp -s dmg/requirements.txt "$VENV/requirements.txt"; then
    echo "dmgbuild not found; installing it (dmg/requirements.txt) into $VENV…"
    rm -rf "$VENV"
    python3 -m venv "$VENV"
    "$VENV/bin/pip" install --quiet --disable-pip-version-check -r dmg/requirements.txt \
      || { echo "Could not install dmgbuild. Install it yourself: pip3 install -r dmg/requirements.txt" >&2; exit 1; }
    cp dmg/requirements.txt "$VENV/requirements.txt"
  fi
  DMGBUILD="$VENV/bin/dmgbuild"
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
swift dmg/background.swift "$VERSION" "$WORK"

rm -f "$DMG"
"$DMGBUILD" -s dmg/settings.py -D app="$APP" -D background="$WORK/background.png" \
  "Telemic $VERSION" "$DMG" >/dev/null
if [ -n "${SIGN_ID:-}" ] && [ "$SIGN_ID" != "-" ]; then codesign --force --sign "$SIGN_ID" --timestamp "$DMG"; fi
echo "Built $DMG"
