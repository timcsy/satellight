import fs from "node:fs";
import path from "node:path";
const root = ".",
  web = root + "/app/station/",
  out = "dist/Satellight/";
const read = (p) => fs.readFileSync(web + p, "utf8");
const site = process.argv.includes("--site");
const module = fs.readFileSync(
  site
    ? "runtime/mission.wasm"
    : root + "/wasm/target/wasm32-unknown-unknown/release/satellight_mission.wasm",
);
const dir = process.env.SATELLIGHT_MAP;
if (site) fs.mkdirSync("public", { recursive: true });
else fs.mkdirSync(out, { recursive: true });
const maps = {},
  tiles = {};
if (dir) {
  for (const row of fs
    .readFileSync(path.join(dir, "br_map.cfg"), "utf8")
    .split(/\r?\n/)) {
    if (!row || row.startsWith(";")) continue;
    const [lat, lon, , , z, f] = row.split(",");
    if (
      ![lat, lon, z].every((v) => Number.isFinite(+v)) ||
      !f ||
      !/^\w+\.bmp$/i.test(f)
    )
      continue;
    tiles[f] =
      "data:image/bmp;base64," +
      fs.readFileSync(path.join(dir, f)).toString("base64");
    maps[f] = [+lat, +lon, +z];
  }
}
fs.writeFileSync(
  site ? "public/maps.js" : out + "maps.js",
  "const missionTiles=" + JSON.stringify(tiles) + ";",
);
const bridge = read("bridge.js")
  .replace("@MODULE@", module.toString("base64"))
  .replace("@MAPS@", JSON.stringify(JSON.stringify(maps)).slice(1, -1));
const store = fs
  .readFileSync(
    site ? "runtime/store.mjs" : "../SateLink/station/store.mjs",
    "utf8",
  )
  .replace("export async", "async");
for (const [page, js] of Object.entries({
  index: [
    bridge,
    store,
    read("archive.js"),
    read("balloon.js"),
    read("receiver.js"),
    read("controller.js"),
    read("app.js"),
    read("text-view.js"),
    read("portal.js"),
  ],
  workshop: [
    "const el = (id) => document.getElementById(id);",
    "const questions=" + fs.readFileSync("teacher/workshop.json", "utf8") + ";",
    fs.readFileSync("teacher/worksheet.js", "utf8"),
  ],
})) {
  const teacher = page === "workshop";
  const html = (
    teacher
      ? fs.readFileSync("teacher/workshop.html", "utf8")
      : read(page + ".html")
  )
    .replace(
      '<link rel="stylesheet" href="/style.css" />',
      () => "<style>" + read("style.css") + "</style>",
    )
    .replace(
      /<script src="[^"]+"><\/script>/,
      () =>
        (teacher ? "" : '<script src="maps.js"></script>') +
        "<script>\n" +
        js.join("\n;\n") +
        "\n</script>",
    );
  if (site) {
    if (!teacher) fs.writeFileSync("public/station.html", html);
    continue;
  }
  if (!teacher) {
    const portable = html.replace(
      '<script src="maps.js"></script>',
      () =>
        "<script>" +
        fs.readFileSync(out + "maps.js", "utf8").replaceAll("<", "\\u003c") +
        "</script>",
    );
    fs.writeFileSync("dist/Satellight.html", portable);
  }
  fs.writeFileSync((teacher ? "dist/" : out) + page + ".html", html);
}
console.log("Offline pages built, map count", Object.keys(maps).length);
