#!/bin/bash
# Usage: ./scripts/release.sh v56
# Creates a release zip after verifying README.md entry and frozen devices exist.

set -e

VERSION="$1"
if [ -z "$VERSION" ]; then
  echo "Usage: $0 <version>  (e.g. $0 v56)"
  exit 1
fi

cd "$(dirname "$0")/.."

# Check README.md has an entry for this version
if ! grep -q "\[$VERSION\]" README.md; then
  echo "ERROR: No entry for $VERSION found in README.md"
  exit 1
fi

# Check frozen devices exist
DEVICES=(frozen/Knobbler4-${VERSION}*.amxd)
if [ ${#DEVICES[@]} -eq 0 ] || [ ! -f "${DEVICES[0]}" ]; then
  echo "ERROR: No frozen devices found matching frozen/Knobbler4-${VERSION}*.amxd"
  exit 1
fi

echo "Found ${#DEVICES[@]} device(s):"
printf "  %s\n" "${DEVICES[@]}"

# Freezing a node.script embeds the whole Node for Max package (~80 MB)
if ! python3 scripts/strip-n4m.py --check "${DEVICES[@]}"; then
  exit 1
fi

# Check README.txt exists
if [ ! -f frozen/README.txt ]; then
  echo "ERROR: frozen/README.txt not found"
  exit 1
fi

# Create zip: versioned devices at the top level, plus the same devices with
# the version dropped from the name under LATEST/ (Knobbler4-v80-P3SA.amxd ->
# LATEST/Knobbler4-P3SA.amxd), for users who replace one file per update.
ZIPNAME="Knobbler4-${VERSION}.zip"
rm -f "$ZIPNAME"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/LATEST"
cp frozen/README.txt "${DEVICES[@]}" "$STAGE/"
for dev in "${DEVICES[@]}"; do
  base="$(basename "$dev")"
  cp "$dev" "$STAGE/LATEST/${base/-${VERSION}/}"
done
ZIPPATH="$PWD/$ZIPNAME"
(cd "$STAGE" && zip -r "$ZIPPATH" README.txt "${DEVICES[@]##*/}" LATEST)

echo ""
echo "Created $ZIPNAME"
echo "Contents:"
unzip -l "$ZIPNAME"
