#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for archive in Satellight-Arduino SateLink;do
  unzip -q "dist/$archive.zip" -d "$tmp/$archive"
  lib="$tmp/$archive/SateLink"
  for dir in "$lib"/examples/*;do
    name=$(basename "$dir")
    src="$dir/$name.ino"
    for mode in 0 1;do
      if [ "$mode" = 1 ];then
        grep -q '^#define BINARY_MODE 0' "$src" || continue
        sed 's/^#define BINARY_MODE 0/#define BINARY_MODE 1/' "$src" > "$tmp/next"
        mv "$tmp/next" "$src"
      fi
      echo "$archive $name mode $mode"
      arduino-cli compile --jobs 4 --fqbn teensy:avr:teensy41:usb=serial --library "$lib" "$dir"
    done
  done
done
