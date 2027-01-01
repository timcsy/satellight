import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const core = "../../SateLink/";
const list = (zip) => execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" });
assert.ok(!fs.existsSync(core + "missions"));
const app = /satellight|SECEP|BalloonReceiver|Workshop\.h|FlightPolicy\.h/i;
for (const file of fs.readdirSync(core, { recursive: true })) {
  if (
    !/^(arduino|station|tools|tests|history|\.github)\//.test(file) ||
    file.includes("/target/") ||
    file.endsWith(".DS_Store")
  )
    continue;
  assert.doesNotMatch(file, app);
  if (!fs.statSync(core + file).isFile()) continue;
  let source = fs.readFileSync(core + file, "utf8");
  // Only the known serial test input may carry the classroom prefix.
  if (file === "tests/serial-lesson.mjs")
    source = source.replace('"SECEP,42,TEMP,26."', '""');
  assert.doesNotMatch(source, app, file);
}
assert.doesNotMatch(list(core + "dist/SateLink.zip"), app);
assert.match(list("dist/SateLink.zip"), /src\/Workshop.h/);
for (const zip of ["Satellight-Classroom", "Satellight-Offline"]) {
  const entries = list("dist/" + zip + ".zip");
  assert.match(entries, /Satellight\/index.html/);
  assert.doesNotMatch(entries, /lab\.html|lesson\.html|workshop\.html|media\/|\.mp4/);
}
console.log("Dependency and package boundaries OK");
execFileSync("c++", [
  "-std=c++11",
  "-Idist/arduino/SateLink/src",
  "tests/workshop.cpp",
  "-o",
  "dist/workshop-test",
]);
execFileSync("dist/workshop-test");
console.log("Workshop J/K compatibility OK");

assert(!fs.existsSync("../flight/SateLink/src"));
for (const header of fs.readdirSync(core + "arduino/SateLink/src")) {
  if (header === "SateLinkConfig.h") continue;
  assert.deepEqual(
    fs.readFileSync("dist/arduino/SateLink/src/" + header),
    fs.readFileSync(core + "arduino/SateLink/src/" + header),
    header,
  );
}
for (const name of ["AdaptiveRadio", "EventRecovery"]) {
  const src = fs.readFileSync(
    "dist/arduino/SateLink/examples/" + name + "/" + name + ".ino",
    "utf8",
  );
  assert(src.includes("state.observe(cm,t)"));
  assert(!src.includes("FirstEvent"));
}
console.log("Unmodified core headers and flight policy OK");
