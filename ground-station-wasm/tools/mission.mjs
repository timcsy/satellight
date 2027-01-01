import fs from "node:fs";
import path from "node:path";
const root = ".",
  web = root + "/web/",
  out = "dist/Satellight/";
const read = (p) => fs.readFileSync(web + p, "utf8");
const module = fs.readFileSync(
  root + "/target/wasm32-unknown-unknown/release/satellight_mission.wasm",
);
const dir = process.env.SATELLIGHT_MAP;
fs.mkdirSync(out, { recursive: true });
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
  out + "maps.js",
  "const missionTiles=" + JSON.stringify(tiles) + ";",
);
const bridge = read("bridge.js")
  .replace("@MODULE@", module.toString("base64"))
  .replace("@MAPS@", JSON.stringify(JSON.stringify(maps)).slice(1, -1));
const store = fs
  .readFileSync("../../SateLink/station/store.mjs", "utf8")
  .replace("export async", "async");
for (const [page, js] of Object.entries({
  index: [
    bridge,
    store,
    read("archive.js"),
    read("receiver.js"),
    read("controller.js"),
    read("app.js"),
  ],
  lab: [bridge, read("experiment.js"), read("lab.js")],
  lesson: [
    "const lessonData=" +
      read("lesson.json") +
      ";const questions=" +
      read("workshop.json") +
      ";",
    fs.readFileSync("../../SateLink/site/arduino-code.js","utf8"),
    read("lesson.js"),
    read("worksheet.js"),
  ],
})) {
  const html = read(page + ".html")
    .replace(
      '<link rel="stylesheet" href="/style.css" />',
      () => "<style>" + read("style.css") + fs.readFileSync("../../SateLink/site/arduino-code.css","utf8") + "</style>",
    )
    .replace(
      /<script src="[^"]+"><\/script>/,
      () =>
        (page === "lesson" ? "" : '<script src="maps.js"></script>') +
        "<script>\n" +
        js.join("\n;\n") +
        "\n</script>",
    );
  fs.writeFileSync(out + page + ".html", html);
}
console.log("Offline pages built, map count", Object.keys(maps).length);
