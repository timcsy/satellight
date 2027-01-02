#!/bin/sh
# Recreate only the frozen regression harness, outside the production source.
set -eu
cd "$(dirname "$0")/.."
rev=d152aefaeccd153e2396353df63c9064d53ac827
target=dist/compat
test -d dist/arduino/SateLink
git cat-file -e "$rev:frontend/legacy"
mkdir -p "$target/dist"
git archive "$rev:frontend" legacy flight history | tar -xf - -C "$target"
cp -R dist/arduino "$target/dist/"
(cd "$target/history/releases" && sha256sum -c SHA256SUMS)
