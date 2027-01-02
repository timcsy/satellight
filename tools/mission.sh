#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
unset SATELINK_ROOT
node tools/import.mjs --check
(cd . && cargo test --manifest-path wasm/Cargo.toml --locked && cargo build --manifest-path wasm/Cargo.toml --locked --release && cargo build --manifest-path wasm/Cargo.toml --locked --release --lib --target wasm32-unknown-unknown)
../SateLink/tools/build.sh
node tools/mission.mjs
# Retire only the obsolete generated tutorial from earlier builds.
node -e 'for (const page of ["lesson","lab"]) require("fs").rmSync("dist/Satellight/"+page+".html", {force:true})'
tools/arduino.sh
cp ./wasm/target/release/satellight-mission dist/
# An explicit file list avoids carrying over assets from an earlier local build.
rm -f dist/Satellight-Offline.zip
(cd dist && zip -q Satellight-Offline.zip Satellight/index.html Satellight/maps.js)
cp STATION.md dist/Satellight/README.md
cp tests/data/loss.bin dist/Satellight/
(cd dist && zip -q Satellight-Offline.zip Satellight/README.md Satellight/loss.bin)
tools/student.sh
