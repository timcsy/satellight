// Assemble an application profile without writing into the dependency.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const core = path.resolve(
  process.argv.includes("--check")
    ? "../../SateLink"
    : process.env.SATELINK_ROOT || "../../SateLink",
);
const read = (p) => fs.readFileSync(p, "utf8");
const git = (...args) =>
  execFileSync("git", ["-C", core, ...args], { encoding: "utf8" }).trim();
const rev = read("SateLink.rev").trim();
assert.match(rev, /^[a-f0-9]{40}$/);
assert.equal(
  git("rev-parse", "HEAD"),
  rev,
  "Check out the SateLink.rev commit in the dependency checkout",
);
assert.equal(
  git(
    "status",
    "--porcelain",
    "--",
    "arduino",
    "station",
    "site",
    "tools",
    "knowledge",
    "tests",
  ),
  "",
  "Use a clean SateLink checkout",
);
if (process.argv.includes("--check")) process.exit(0);
const dest = "dist/arduino/SateLink";
const lib = core + "/arduino/SateLink";
const copy = (a, b) =>
  fs.cpSync(a, b, { recursive: true, filter: (p) => !p.endsWith(".DS_Store") });
fs.mkdirSync("dist/arduino", { recursive: true });
const temp = fs.mkdtempSync("dist/arduino/build-");
try {
  copy(lib, temp);
  copy(core + "/site/RadioTemperature", temp + "/examples/RadioTemperature");
  for (const f of fs.readdirSync("profile"))
    if (f.endsWith(".h")) copy("profile/" + f, temp + "/src/" + f);
  copy("profile/README.md", temp + "/README.md");
  for (const name of fs.readdirSync(temp + "/examples")) {
    const file = temp + "/examples/" + name + "/" + name + ".ino";
    let code = read(file).replaceAll('"SENSOR,', '"SECEP,');
    if (["AdaptiveRadio", "EventRecovery"].includes(name)) {
      const trigger =
        "if (t >= 10000 && !state.duration) state.trigger(FirstEvent,t);";
      assert(code.includes(trigger), "Review upstream event policy");
      code = code.replace(trigger, "state.observe(cm,t);");
    }
    fs.writeFileSync(file, code);
  }
  fs.writeFileSync(temp + "/SateLink.rev", rev + "\n");
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(temp, dest);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
console.log("Satellight Arduino profile", rev);
