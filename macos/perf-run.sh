#!/bin/bash
# TEMPORARY measurement harness. Not for merging.
# Builds a separate "TelemicPerf" copy (own bundle ID, throwaway key, loopback only, no driver
# output) and runs it once per variant. Each run streams a tone from its own child process,
# keeps the panel closed for 20 s, open for 20 s, closed again for 20 s, then quits.
# Results: /tmp/telemic-perf-<variant>.log (+ .top, and .sample-*.txt when allowed).
# Never touches the installed Telemic, the Keychain, or anything needing a password.
set -euo pipefail
cd "$(dirname "$0")"

./build-app.sh
APP=build/TelemicPerf.app
rm -rf "$APP"
cp -R build/Telemic.app "$APP"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.peakviber.telemic.perf" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName TelemicPerf" "$APP/Contents/Info.plist"
codesign --force --sign - --timestamp=none "$APP"
BIN="$PWD/$APP/Contents/MacOS/Telemic"
WS=$(pgrep -x WindowServer | head -1)

SAMPLE=0
if DevToolsSecurity -status 2>/dev/null | grep -q "enabled"; then SAMPLE=1; fi
echo "sample allowed: $SAMPLE"

for variant in ${VARIANTS:-main labelfix labelfix-noanim nolive}; do
  # Fresh settings each run: the sender pins the receiver's (throwaway) key per address.
  defaults delete com.peakviber.telemic.perf 2>/dev/null || true
  extra=()
  [ "$variant" = nolive ] && extra+=(TELEMIC_PERF_NOLIVE=1)
  case "$variant" in *noanim*) extra+=(TELEMIC_PERF_NOANIM=1) ;; esac
  case "$variant" in *labelfix*) extra+=(TELEMIC_PERF_LABELFIX=1) ;; esac
  env TELEMIC_PERF="$variant" ${extra[@]+"${extra[@]}"} "$BIN" &
  PID=$!
  top -l 13 -s 5 -pid "$PID" -pid "$WS" -stats pid,command,cpu > "/tmp/telemic-perf-$variant.top" 2>&1 &
  TOP=$!
  if [ "$SAMPLE" = 1 ] && [ "$variant" = main ]; then
    for spec in 8:closed 28:open 48:reclosed; do
      (sleep "${spec%%:*}"; sample "$PID" 4 -file "/tmp/telemic-perf-$variant.sample-${spec##*:}.txt" >/dev/null 2>&1 || true) &
    done
  fi
  wait "$PID" || true
  kill "$TOP" 2>/dev/null || true
  wait 2>/dev/null || true
  pkill -f -- "--perf-sender" 2>/dev/null || true
  echo "=== $variant ==="
  cat "/tmp/telemic-perf-$variant.log"
done
defaults delete com.peakviber.telemic.perf 2>/dev/null || true
