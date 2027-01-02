#!/bin/sh
# Build the offline app only. No Python, Arduino CLI or server is required.
set -eu
cd "$(dirname "$0")/.."
node tools/import.mjs --check
cargo build --manifest-path wasm/Cargo.toml --locked --release --lib --target wasm32-unknown-unknown
node tools/mission.mjs
echo "Open $PWD/dist/Satellight.html"
