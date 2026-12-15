#!/bin/bash
# Regenerates src/pushBanks.yaml from the installed Live. Run on the Mac (not in
# the devcontainer: it reads Live's bundle and starts its own container), then
# `node scripts/generateDeviceParams.js` in the devcontainer, and review the diff.
#   scripts/push-banks/import.sh ["/Applications/Ableton Live 12 Suite.app"]
set -euo pipefail
LIVE="${1:-/Applications/Ableton Live 12 Suite.app}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
PYC="$LIVE/Contents/App-Resources/MIDI Remote Scripts/Push2/custom_bank_definitions.pyc"
VERSION="$(defaults read "$LIVE/Contents/Info.plist" CFBundleShortVersionString)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp "$PYC" "$WORK/cbd.pyc"
# Live 12 ships Python 3.11 bytecode; a different minor version can't load it.
docker run --rm -v "$HERE":/script:ro -v "$WORK":/work:ro python:3.11-slim \
  python -I /script/extract.py /work/cbd.pyc "$VERSION" > "$REPO/src/pushBanks.yaml"
echo "Wrote src/pushBanks.yaml from Live $VERSION"
