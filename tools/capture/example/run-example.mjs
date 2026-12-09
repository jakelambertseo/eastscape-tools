/* node tools/capture/example/run-example.mjs
   Starts a tiny page on a random local port, runs capture.mjs against it in --raw mode (click a button, wait for the result with --until,
   shoot the whole screen and one element) and checks that real PNG files came out. Needs Chrome or Edge installed (or ES_CHROME). */
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const page = `<!doctype html><meta charset=utf-8><title>capture example</title>
<body style="font:20px sans-serif;background:#223"><h1 style="color:#fc6">Capture example</h1>
<button id=go style="font-size:24px;padding:12px">Click me</button><p id=out style="color:#fff">waiting</p>
<script>document.getElementById("go").onclick = () => { document.getElementById("out").textContent = "clicked"; };</script>`;
const srv = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(page); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${srv.address().port}`;
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "capture-example-"));   // captures/ is written under the current directory
const run = await new Promise((res) => { let stdout = "", stderr = ""; const p = spawn(process.execPath, [path.join(here, "..", "capture.mjs"), "--origin", origin, "--raw", "1", "--size", "640x360",
  "--click", "#go", "--until", `document.getElementById("out").textContent === "clicked"`, "--ui", "page", "--ui", "button@#go"], { cwd }); p.stdout.on("data", (d) => (stdout += d)); p.stderr.on("data", (d) => (stderr += d)); p.on("close", () => res({ stdout, stderr })); });
srv.close();
console.log(run.stdout.trim()); if (run.stderr.trim()) console.log(run.stderr.trim());
let bad = 0; const check = (c, m) => { if (!c) { bad++; console.log("FAIL", m); } };
for (const [name, minW] of [["page.png", 640], ["button.png", 20]]) {
  const f = path.join(cwd, "captures", name), b = fs.existsSync(f) ? fs.readFileSync(f) : Buffer.alloc(0);
  check(b.length > 100 && b.toString("latin1", 1, 4) === "PNG", `${name} is a PNG`);
  check(b.length > 24 && b.readUInt32BE(16) >= (name === "page.png" ? minW : minW), `${name} has a sensible width (${b.length > 24 ? b.readUInt32BE(16) : "?"})`);
}
fs.rmSync(cwd, { recursive: true, force: true });
console.log(bad ? `${bad} failed` : "capture example ok");
process.exit(bad ? 1 : 0);
