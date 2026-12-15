#!/bin/bash
# Imports one Live version's Push banks into src/pushBanks/<major.minor>.yaml.
# Run on the Mac (not in the devcontainer: it reads Live's bundle and starts its
# own container), then `node scripts/generateDeviceParams.js` in the
# devcontainer, and review the diff. Bluhand picks the table for the running
# Live's major.minor, or the closest older one.
#   scripts/push-banks/import.sh ["/Applications/Ableton Live 12 Suite.app"]
set -euo pipefail
LIVE="${1:-/Applications/Ableton Live 12 Suite.app}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
VERSION="$(defaults read "$LIVE/Contents/Info.plist" CFBundleShortVersionString)"
# "12.4.17 (...)" / "13.0b30 (...)" -> 12.4 / 13.0
KEY="$(echo "$VERSION" | sed -E 's/^([0-9]+)\.([0-9]+).*/\1.\2/')"
# Live 12 keeps Push's scripts in MIDI Remote Scripts; Live 13 in its Push3 helper.
PUSH2="$LIVE/Contents/App-Resources/MIDI Remote Scripts/Push2"
if [ ! -f "$PUSH2/custom_bank_definitions.pyc" ]; then
  PUSH2="$LIVE/Contents/Helpers/Push3.app/Contents/Resources/python/Push2"
fi
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/push2"
cp "$PUSH2"/*.pyc "$WORK/push2/"
# The bytecode only loads in the Python minor version Live ships; its magic
# number (the pyc's first two bytes, little-endian) says which.
MAGIC=$(( $(od -An -tu2 -N2 "$WORK/push2/custom_bank_definitions.pyc") ))
case $MAGIC in
  3495) PY=3.11 ;;
  3531) PY=3.12 ;;
  3571) PY=3.13 ;;
  3627) PY=3.14 ;;
  *) echo "Unknown pyc magic $MAGIC: add its Python version here" >&2; exit 1 ;;
esac
run() {
  docker run --rm -v "$HERE":/script:ro -v "$WORK":/work:ro "python:$PY-slim" \
    python -I "$@"
}
run /script/options.py /work/push2 > "$WORK/aliases.json"
mkdir -p "$REPO/src/pushBanks"
run /script/extract.py /work/push2/custom_bank_definitions.pyc "$VERSION" \
  /work/aliases.json > "$REPO/src/pushBanks/$KEY.yaml"
echo "Wrote src/pushBanks/$KEY.yaml from Live $VERSION (Python $PY)"
