/* node tools/boot-check/example/run-example.mjs  -  boots a good page (must pass) and a broken one (must fail), through the real boot-check */
import { spawnSync } from "node:child_process"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), tool = path.join(here, "..", "boot-check.mjs");
let bad = 0;
for (const [page, wantExit] of [["good.html", 0], ["broken.html", 1]]) {
  const r = spawnSync(process.execPath, [tool, path.join(here, page)], { encoding: "utf8" });
  console.log(`${page}: exit ${r.status} (wanted ${wantExit})\n${r.stdout.trim().split("\n").map((l) => "   " + l).join("\n")}`);
  if (r.status !== wantExit) { bad++; console.log("FAIL", page); }
}
console.log(bad ? `${bad} failed` : "boot-check example ok");
process.exit(bad ? 1 : 0);
