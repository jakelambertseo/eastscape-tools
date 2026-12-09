/* DOES THE PAGE BOOT?   node tools/boot-check/boot-check.mjs <page.html> [--root <dir>]
   Extracted from a private browser game's dev tools. A one-line change once threw at start-up and left every player on a black screen: the
   syntax was fine and the shared modules loaded fine, but nothing ever RAN the page. This does. The page's one inline <script type="module">
   is executed under happy-dom (a DOM without a screen) with the modules it imports read from disk, the canvas, sockets, fetch, audio and
   images stubbed; anything thrown at module level, or reported to window.onerror inside the first second, fails the check (exit 1).
   It is deliberately not a test of what the page draws: the stubs return nothing. It is the difference between a page that starts and one
   that does not.

   --root <dir>   where absolute import paths in the page ("/js/rules.js") are found on disk (default: the folder holding the page)
   --url <url>    the address the page believes it has (default http://localhost/)
   The page must have exactly one inline <script type="module">. Needs the package happy-dom (npm install). A runnable example with a good
   page and a broken one is in ./example (node tools/boot-check/example/run-example.mjs). The stubs cover what a typical canvas game reaches
   for at start (2D canvas, WebSocket, Image, Audio, AudioContext, matchMedia, observers); add yours in the "put" list if the page needs more. */
import fs from "fs"; import os from "os"; import path from "path"; import { pathToFileURL } from "url";
const flag = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !(i > 0 && all[i - 1].startsWith("--")));
import { Window } from "happy-dom";
const file = path.resolve(positional[0] || "index.html"), ROOT = path.resolve(flag("root", path.dirname(file)));
if (!fs.existsSync(file)) { console.log("  !! no such page: " + file); process.exit(2); }
const html = fs.readFileSync(file, "utf8");
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!mod) { console.log("  !! no module script in the page"); process.exit(1); }

/* the page's imports name served URLs ("/js/rules.js?v=3"); on disk they are files under --root */
const local = (u) => pathToFileURL(path.join(ROOT, u.replace(/\?.*$/, ""))).href;
const code = mod[1].replace(/(["'`])(\/[^"'`]+?\.m?js(?:\?[^"'`]*)?)\1/g, (m, q, u) => (fs.existsSync(path.join(ROOT, u.replace(/\?.*$/, ""))) ? `${q}${local(u)}${q}` : m));

const win = new Window({ url: flag("url", "http://localhost/"), settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true, disableComputedStyleRendering: true } });
const doc = win.document; doc.write(html.replace(/<script type="module">[\s\S]*?<\/script>/, ""));
/* what the page reaches for at start that a DOM without a screen does not have */
const noop = () => {}, fn = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : fn()), apply: () => fn() });
const ctx2d = () => new Proxy({}, { get: (t, k) => (["canvas"].includes(k) ? doc.createElement("canvas") : typeof k === "symbol" ? undefined : (["getImageData", "measureText", "createRadialGradient", "createLinearGradient", "createPattern"].includes(k) ? () => ({ data: new Uint8ClampedArray(4), width: 1, addColorStop: noop }) : fn())), set: () => true });
win.HTMLCanvasElement.prototype.getContext = () => ctx2d();
win.HTMLCanvasElement.prototype.toDataURL = () => "data:,";
class FakeSocket { constructor() { this.readyState = 0; setTimeout(() => this.onerror?.(new Error("no network in the boot check")), 50); } send() {} close() {} addEventListener() {} }
class FakeImage { constructor() { this.complete = false; this.naturalWidth = 0; } set src(v) { this._src = v; } get src() { return this._src; } addEventListener() {} }
class FakeAudio { constructor() { this._a = {}; this.paused = true; this.volume = 1; } play() { return Promise.resolve(); } pause() {} load() {} getAttribute(k) { return this._a[k] ?? null; } setAttribute(k, v) { this._a[k] = String(v); } removeAttribute(k) { delete this._a[k]; }   /* the attribute calls the radio makes (radioSync) */ addEventListener() {} }
const G = globalThis;
/* Node already has read-only globals of some of these names (navigator, crypto), so each is defined rather than assigned */
const put = (k, v) => { try { Object.defineProperty(G, k, { value: v, configurable: true, writable: true }); } catch (e) { console.log(`  (could not define ${k}: ${e.message})`); } };
for (const [k, v] of Object.entries({ window: win, document: doc, navigator: win.navigator, location: win.location, localStorage: win.localStorage, sessionStorage: win.sessionStorage, history: win.history, screen: win.screen,
  HTMLElement: win.HTMLElement, HTMLCanvasElement: win.HTMLCanvasElement, Element: win.Element, Node: win.Node, Event: win.Event, CustomEvent: win.CustomEvent, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, DOMParser: win.DOMParser,
  Image: FakeImage, Audio: FakeAudio, WebSocket: FakeSocket, AudioContext: class { constructor() { this.state = "suspended"; this.destination = {}; this.currentTime = 0; this.sampleRate = 22050; } createGain() { return fn(); } createBuffer() { return fn(); } createBufferSource() { return fn(); } resume() { return Promise.resolve(); } },
  requestAnimationFrame: (f) => setTimeout(() => f(performance.now()), 16), cancelAnimationFrame: clearTimeout, devicePixelRatio: 1, innerWidth: 1280, innerHeight: 800,
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop }), ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} }, MutationObserver: win.MutationObserver,
  getComputedStyle: (el) => win.getComputedStyle(el), scrollTo: noop, alert: noop, confirm: () => false, open: () => null, addEventListener: (...a) => win.addEventListener(...a), removeEventListener: (...a) => win.removeEventListener(...a), dispatchEvent: (e) => win.dispatchEvent(e),
})) put(k, v);
G.webkitAudioContext = G.AudioContext;
G.fetch = async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => "", arrayBuffer: async () => new ArrayBuffer(0), headers: { get: () => null } });
const errors = [];
win.addEventListener("error", (e) => errors.push(e.error?.stack || e.message || String(e)));
process.on("uncaughtException", (e) => errors.push(e.stack || String(e)));
process.on("unhandledRejection", (e) => { const s = e?.stack || String(e); if (!/boot check|no network/.test(s)) errors.push(s); });

const tmp = path.join(os.tmpdir(), `boot-check-${process.pid}.mjs`); fs.writeFileSync(tmp, code);
let threw = null;
try { await import(pathToFileURL(tmp).href); } catch (e) { threw = e; } finally { fs.rmSync(tmp, { force: true }); }
await new Promise((r) => setTimeout(r, 1200));   /* the first second of timers and animation frames */
const all = [...(threw ? [threw.stack || String(threw)] : []), ...errors].filter((s) => !/no network in the boot check/.test(s));
if (all.length) { console.log(`  !! the page does not boot: ${all.length} error(s)`); for (const s of all.slice(0, 5)) console.log("     " + String(s).split("\n").slice(0, 4).join("\n     ")); process.exit(1); }
console.log(`  the page boots (module ran, ${Math.round(code.length / 1024)} KB, no errors in the first second)`);
await win.happyDOM.close();
process.exit(0);
