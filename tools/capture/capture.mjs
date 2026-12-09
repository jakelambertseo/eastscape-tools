/* BROWSER CAPTURE: drive headless Chrome over the DevTools protocol (no dependencies but node 22+ for the built-in WebSocket and fetch)
   and take screenshots of a web page at a fixed size, after running steps you give it. Extracted from a private browser game's dev tools.

   WHAT IT DOES STAND-ALONE: with --raw 1 it opens any page you can reach, runs your --eval / --click / --hover / --until / --resize steps with
   real browser input, and saves PNGs (--ui, whole screen or one element via --ui name@selector). That needs nothing from the page.
   WHAT NEEDS THE HOST GAME: without --raw, it waits for the page to expose  window.__es.cap  (a small test hook the game provides):
        cap.ready() -> true once the player is in and the map is drawn
        cap.view() -> data URL of the world as drawn, one pixel per art pixel          (--view)
        cap.region(map, x, y, w, h, setup?) -> data URL of any map's tiles             (--region)
        cap.screenOf(x, y) -> { x, y } the screen point of a map tile                  (--hover tile:x,y)
        cap.send(msg) -> sends a message through the page's own socket                 (--send)
   Without those hooks use --raw 1. --scale (nearest-neighbour blow-up of --view / --region shots) needs the optional package "sharp".

   Where it runs: pass --origin http://host:port (or set ES_ORIGIN). Chrome is found in the usual install places, or set ES_CHROME.
   Rendering is always SOFTWARE (--disable-gpu, SwiftShader): slower, but it cannot touch the graphics driver.
   Shots go to ./captures/ (ignore that folder in git). Options:
     --ui <name>                     the whole screen: the world AND the page's own windows, bars and text (Page.captureScreenshot)
     --view <name>                   the world on screen, one pixel per art pixel (__es.cap.view)
     --region <map,x,y,w,h>:<name>   any map's tiles, one pixel per art pixel (__es.cap.region)
     --click <css selector | x,y>    a real left click there, then wait 0.9 s
     --hover <css | x,y | tile:x,y> move a real pointer onto the first visible match, that point, or that map tile (hover cards, title tips), then wait 0.9 s
     --eval "<js>"                   run in the page first (may await; e.g. open a window); repeatable, in order
     --setup "<js>"                  a function body run on the map (Z) after a --region loads it, before the shot: e.g. hide an object before the shot
     --out <file>                    also save the last --eval result whole to captures/<file>
     --scale <n>                     blow world captures up n x, nearest (default 1)
     --full                          with --ui: the whole page, not just the screen (up to 16,000px tall)
     --raw 1                         any page that is not the game (a picker, a mockup): no wait for the game's hooks; --ui and --eval work
     --dpr <n>                       device pixel ratio (a Windows display scale: 1.25, 1.5); screenshots come out at that many pixels per CSS pixel
     --send '<json>'                 a game message through the page's own socket (__es.cap.send), e.g. '{"t":"ping"}'
     --until "<js>"                  poll that expression every 100 ms (up to 10 s) until it is truthy: wait for the thing, never a fixed sleep
     --ui <name>@<css selector>      a UI shot cropped to that element (plus 8px), e.g. --ui panel@#settings: smaller, quicker to read
     --resize <WxH>                  the window resized to that size mid-run (windows stay open), then wait 0.9 s
     --wait <ms>                     the most to wait for the game to come up (default 15000); the steps start as soon as it is in   --as <name> (a test login, sent as ?as=)   --size WxH   --url <path+query>
   Example (any page):  node tools/capture/capture.mjs --origin http://localhost:3000 --raw 1 --url /index.html --ui home
*/
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const argv = process.argv.slice(2), opt = { as: "", size: "1280x760", wait: 15000, scale: 1, url: "/", steps: [] };
for (let i = 0; i < argv.length; i++) { const a = argv[i], v = argv[i + 1];
  if (a === "--full") { opt.full = true; continue; } if (a === "--ui" || a === "--send" || a === "--until" || a === "--view" || a === "--region" || a === "--eval" || a === "--hover" || a === "--click" || a === "--resize") { opt.steps.push([a.slice(2), v]); i++; }
  else if (a.startsWith("--")) { opt[a.slice(2)] = v; i++; } }
const [VW, VH] = opt.size.split("x").map(Number), OUT = path.resolve("captures"); fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.ES_CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));
if (!CHROME) { console.log("no Chrome or Edge found: set ES_CHROME to its path"); process.exit(2); }
/* port 0: Chrome takes a free port and writes it to DevToolsActivePort in its profile. A random port let two captures run side by side
   attach to the same Chrome and shoot each other's page. */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "es-capture-"));
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--remote-debugging-port=0", `--user-data-dir=${DATA}`, `--window-size=${VW},${VH}`, "--hide-scrollbars", "--mute-audio", "--no-first-run", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target; for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { const PORT = fs.readFileSync(path.join(DATA, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0].trim(); const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = l.find((t) => t.type === "page"); } catch { /* not up yet */ } }
if (!target) { await quit(); throw new Error("headless Chrome did not start"); }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0; const waiting = new Map(), events = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { const [r, j] = waiting.get(d.id); waiting.delete(d.id); d.error ? j(new Error(d.error.message)) : r(d.result); } else if (d.method) events.push(d.method); };
const send = (method, params = {}) => new Promise((r, j) => { const id = ++seq; waiting.set(id, [r, j]); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expr) => { const r = await send("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const save = async (name, dataUrl, scale = 1) => { let buf = Buffer.from(dataUrl.replace(/^data:image\/\w+;base64,/, ""), "base64");
  if (scale > 1) { const sharp = (await import("sharp")).default; const m = await sharp(buf).metadata(); buf = await sharp(buf).resize(m.width * scale, m.height * scale, { kernel: "nearest" }).png().toBuffer(); }
  const f = path.join(OUT, name.endsWith(".png") ? name : `${name}.png`); fs.writeFileSync(f, buf); console.log("saved", path.relative(process.cwd(), f)); };
try {
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: VW, height: VH, deviceScaleFactor: +(opt.dpr || 1), mobile: false });   /* --dpr 1.25: a Windows display scale */
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });   /* a headless page counts as hidden otherwise, and the game stops drawing */
  const ORIGIN = opt.origin || process.env.ES_ORIGIN; if (!ORIGIN) throw new Error("say where the page is: --origin http://host:port (or ES_ORIGIN)");
  const join = (u) => `${u}${u.includes("?") ? "&" : "?"}`;
  const url = opt.raw ? `${ORIGIN}${opt.url}` : `${ORIGIN}${opt.url}${opt.as || opt.wsport ? join(opt.url).slice(opt.url.length) : ""}${opt.as ? `as=${encodeURIComponent(opt.as)}` : ""}${opt.as && opt.wsport ? "&" : ""}${opt.wsport ? `wsport=${opt.wsport}` : ""}`;   /* --as and --wsport are passed to the page as query parameters, for a host game that wants them */
  await send("Page.navigate", { url }); for (let i = 0; i < 100 && !events.includes("Page.loadEventFired"); i++) await sleep(100);
  /* poll until the character is in and its map drawn (__es.cap.ready), not a flat 6 s; then half a second to settle */
  let ready = !!opt.raw; if (opt.raw) await sleep(1000);
  else { for (const t0 = Date.now(); Date.now() - t0 < +opt.wait && !ready; ) { await sleep(150); ready = await evaluate("return !!window.__es?.cap?.ready?.()").catch(() => false); } await sleep(500); } if (!ready) throw new Error("the game did not come up (does the page expose window.__es.cap? use --raw 1 for any other page)");
  for (const [kind, arg] of opt.steps) {
    if (kind === "eval") { const v = await evaluate(arg); if (v !== undefined) { if (opt.out) { fs.writeFileSync(path.join(OUT, opt.out), typeof v === "string" ? v : JSON.stringify(v)); console.log("saved", path.join("captures", opt.out)); } console.log("eval:", typeof v === "string" && v.length > 200 ? v.slice(0, 200) + "..." : v); } }
    else if (kind === "send") { await evaluate(`window.__es.cap.send(${arg}); return undefined`); await sleep(250); }
    else if (kind === "until") { let ok = false; for (const t0 = Date.now(); Date.now() - t0 < 10000 && !ok; ) { ok = await evaluate(`return !!(${arg})`).catch(() => false); if (!ok) await sleep(100); } if (!ok) console.log("until: still false after 10 s:", arg); await sleep(150); }
    else if (kind === "ui" && arg.includes("@")) { const name = arg.slice(0, arg.indexOf("@")), sel = arg.slice(arg.indexOf("@") + 1); await sleep(200);   /* cropped to one element */
      const box = await evaluate(`const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.offsetParent || getComputedStyle(x).position === "fixed"); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: r.width + 16, height: r.height + 16, scale: 1 };`);
      if (!box) console.log("ui: nothing matches", sel); else { const r = await send("Page.captureScreenshot", { format: "png", clip: box }); await save(name, `data:image/png;base64,${r.data}`); } }
    else if (kind === "ui") { await sleep(300); const r = await send("Page.captureScreenshot", { format: "png", ...(opt.full ? { captureBeyondViewport: true, clip: await evaluate("return { x: 0, y: 0, width: document.documentElement.scrollWidth, height: Math.min(16000, document.documentElement.scrollHeight), scale: 1 }") } : {}) }); await save(arg, `data:image/png;base64,${r.data}`); }
    else if (kind === "hover") { /* a REAL pointer over an element (the CSS selector's first visible match), through the browser's own input, so hover cards and title tips behave as they do for a person; then a short wait */
      const at = /^tile:\d+,\d+$/.test(arg) ? await evaluate(`const p = window.__es.cap.screenOf(${arg.slice(5)}); return [p.x, p.y];`) : /^\d+,\d+$/.test(arg) ? arg.split(",").map(Number) : await evaluate(`const e = [...document.querySelectorAll(${JSON.stringify(arg)})].find((x) => x.offsetParent || getComputedStyle(x).position === "fixed"); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];`);   /* or "x,y" on the page, or a map tile */
      if (!at) console.log("hover: nothing matches", arg); else { for (const [dx, dy] of [[-6, -6], [-2, -2], [0, 0]]) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0] + dx, y: at[1] + dy }); await sleep(900); } }
    else if (kind === "click") { /* a REAL left click through the browser's own input on the selector's first visible match (or "x,y") */
      const at = /^\d+,\d+$/.test(arg) ? arg.split(",").map(Number) : await evaluate(`const e = [...document.querySelectorAll(${JSON.stringify(arg)})].find((x) => x.offsetParent || getComputedStyle(x).position === "fixed"); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];`);
      if (!at) console.log("click: nothing matches", arg); else { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] }); await send("Input.dispatchMouseEvent", { type: "mousePressed", x: at[0], y: at[1], button: "left", clickCount: 1 }); await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at[0], y: at[1], button: "left", clickCount: 1 }); await sleep(900); } }
    else if (kind === "resize") { const [w, h] = arg.split("x").map(Number); await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: +(opt.dpr || 1), mobile: false }); await sleep(900); }   /* the window resized mid-run, then 0.9 s */
    else if (kind === "view") await save(arg, await evaluate("return window.__es.cap.view()"), +opt.scale);
    else if (kind === "region") { const [spec, name] = arg.split(":"), [m, x, y, w, h] = spec.split(","); await save(name, await evaluate(`return await window.__es.cap.region(${JSON.stringify(m)}, ${+x}, ${+y}, ${+w}, ${+h}${opt.setup ? `, (Z) => { const now = Date.now(); ${opt.setup} }` : ""})`), +opt.scale); }
  }
} finally { ws.close(); await quit(); }
/* THE PROFILE MUST GO. Killing only the browser left its child processes (renderer, GPU) holding the profile on Windows, so the delete
   failed silently and every capture left ~20 MB in Temp: 2,160 of them filled the disk. Kill the whole tree, then retry the delete for a few seconds. */
async function quit() {
  try { if (process.platform === "win32") (await import("node:child_process")).execFileSync("taskkill", ["/pid", String(chrome.pid), "/T", "/F"], { stdio: "ignore" }); else chrome.kill(); } catch { /* already gone */ }
  for (let i = 0; i < 20; i++) { try { fs.rmSync(DATA, { recursive: true, force: true }); if (!fs.existsSync(DATA)) return; } catch { /* still held */ } await sleep(250); }
}
