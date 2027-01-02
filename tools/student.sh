#!/bin/sh
# Narrow the example menu without changing public APIs or the wire format.
set -eu
cd "$(dirname "$0")/.."
root="$PWD"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/SateLink/examples" "$tmp/classroom"
cp -R dist/arduino/SateLink/src dist/arduino/SateLink/library.properties dist/arduino/SateLink/SateLink.rev "$tmp/SateLink/"
for demo in AutoMessage TelemetryBasic TelemetryBatch Signal MultiSensor RadioTemperature;do
 cp -R "dist/arduino/SateLink/examples/$demo" "$tmp/SateLink/examples/"
done
cp CLASSROOM.md "$tmp/SateLink/README.md"
cp CLASSROOM.md "$tmp/classroom/"
cp app/station/classroom.html "$tmp/classroom/index.html"
unzip -q dist/Satellight-Offline.zip -d "$tmp/classroom"
(cd "$tmp";zip -qr classroom/SateLink.zip SateLink -x '*/.DS_Store')
cp ../SateLink/dist/SateLink.html "$tmp/classroom/"
cp "$tmp/classroom/SateLink.zip" dist/SateLink.zip
rm -f dist/Satellight-Classroom.zip
(cd "$tmp/classroom";zip -qr "$root/dist/Satellight-Classroom.zip" ./*)
