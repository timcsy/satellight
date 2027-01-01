#!/bin/sh
# Import a clean dependency, then apply this application's public profile.
set -eu
cd "$(dirname "$0")/.."
node tools/import.mjs
rm -f dist/Satellight-Arduino.zip
(cd dist/arduino && zip -qr ../Satellight-Arduino.zip SateLink -x '*/.DS_Store')
