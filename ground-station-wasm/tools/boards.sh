#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unzip -q dist/Satellight-Arduino.zip -d "$tmp"
lib="$tmp/SateLink"
for example in "$lib"/examples/*;do
 [ "$(basename "$example")" != RadioTemperature ] || continue
 board=uno
 case "$(basename "$example")" in AdaptiveRadio|EventRecovery) board=mega ;; esac
 for mode in 0 1;do
 arduino-cli compile --fqbn "arduino:avr:$board" --library "$lib" --build-property "compiler.cpp.extra_flags=-DBINARY_MODE=$mode" "$example"
 done
done
for flag in PROGRESSIVE LAYERED SLIDING FOUNTAIN ADAPTIVE HYBRID ARQ;do
 arduino-cli compile --fqbn arduino:avr:mega --library "$lib" --build-property "compiler.cpp.extra_flags=-DSATELINK_$flag=1" "$lib/examples/EventRecovery"
done
[ "${1:-}" != --full-only ] || exit 0
mkdir "$tmp/student"
unzip -q dist/SateLink.zip -d "$tmp/student"
lib="$tmp/student/SateLink"
for sample in TelemetryBasic Signal MultiSensor;do
 arduino-cli compile --fqbn arduino:avr:uno --library "$lib" "$lib/examples/$sample"
done
