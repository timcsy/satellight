#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tools/web.sh
cp wasm/target/wasm32-unknown-unknown/release/satellight_mission.wasm runtime/mission.wasm
cp ../SateLink/station/store.mjs runtime/store.mjs
