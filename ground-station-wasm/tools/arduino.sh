#!/bin/sh
# Import a clean dependency, then apply this application's public profile.
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -R ../../SateLink/arduino/SateLink "$work/"
lib="$work/SateLink"
cp profile/*.h "$lib/src/"
cp profile/README.md "$lib/"
cp -R ../flight/SateLink/examples/. "$lib/examples/"
mkdir -p dist/arduino
if [ -d dist/arduino/SateLink ]; then mv dist/arduino/SateLink "$work/old"; fi
mv "$lib" dist/arduino/
rm -f dist/Satellight-Arduino.zip
(cd dist/arduino && zip -qr ../Satellight-Arduino.zip SateLink -x '*/.DS_Store')
