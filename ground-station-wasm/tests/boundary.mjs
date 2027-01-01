import assert from "node:assert/strict";
import fs from "node:fs";
import {execFileSync} from "node:child_process";
const core = "../../SateLink/";
const list = (zip) => execFileSync("unzip",["-Z1",zip],{encoding:"utf8"});
assert.ok(!fs.existsSync(core+"missions"));
const app = /satellight|SECEP|BalloonReceiver|Workshop\.h|FlightPolicy\.h/i;
for (const file of fs.readdirSync(core,{recursive:true})) {
  if (!/^(arduino|station|tools|tests|history|\.github)\//.test(file) ||
      file.includes("/target/") || file.endsWith(".DS_Store")) continue;
  assert.doesNotMatch(file,app);
  if(fs.statSync(core+file).isFile()) assert.doesNotMatch(fs.readFileSync(core+file,"utf8"),app,file);
}
assert.doesNotMatch(list(core+"dist/SateLink.zip"),app);
assert.match(list("dist/SateLink.zip"),/src\/Workshop.h/);
assert.match(list("dist/Satellight-Classroom.zip"),/Satellight\/lesson.html/);
console.log("Dependency and package boundaries OK");
execFileSync("c++",["-std=c++11","-Idist/arduino/SateLink/src","tests/workshop.cpp","-o","dist/workshop-test"]);
execFileSync("dist/workshop-test");
console.log("Workshop J/K compatibility OK");
