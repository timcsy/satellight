#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
(cd . && cargo test --locked && cargo build --locked --release && cargo build --locked --release --lib --target wasm32-unknown-unknown)
test -f ../../SateLink/dist/SateLink.html || ../../SateLink/tools/build.sh
node tools/mission.mjs
tools/arduino.sh
cp ./target/release/satellight-mission dist/
# An explicit file list avoids carrying over assets from an earlier local build.
rm -f dist/Satellight-Offline.zip
(cd dist && zip -q Satellight-Offline.zip Satellight/index.html Satellight/lab.html Satellight/lesson.html Satellight/maps.js)
cp ./README.md tests/data/loss.bin dist/Satellight/
(cd dist && zip -q Satellight-Offline.zip Satellight/README.md Satellight/loss.bin)
tools/student.sh
