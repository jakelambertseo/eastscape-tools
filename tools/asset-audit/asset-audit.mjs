/* ASSET AUDIT: node tools/asset-audit/asset-audit.mjs <dir> [--out report.json]
   Every file under <dir>: count and bytes by kind, byte-identical duplicates (same content, two paths), and the largest files.
   Prints the headline; with --out also writes the whole report as JSON. Reads files only. Works on any folder of assets. */
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const ROOT = process.argv[2] && !process.argv[2].startsWith("--") ? path.resolve(process.argv[2]) : null;
if (!ROOT || !fs.existsSync(ROOT)) { console.log("usage: node asset-audit.mjs <dir> [--out report.json]"); process.exit(2); }
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(ROOT).map((f) => ({ f: path.relative(ROOT, f).replace(/\\/g, "/"), b: fs.statSync(f).size }));
const kinds = {}; for (const x of files) { const k = path.extname(x.f).slice(1).toLowerCase() || "?"; (kinds[k] ||= { n: 0, mb: 0 }).n++; kinds[k].mb += x.b / 1048576; }
for (const k in kinds) kinds[k].mb = +kinds[k].mb.toFixed(1);
const byHash = new Map(); for (const x of files) { const h = crypto.createHash("sha1").update(fs.readFileSync(path.join(ROOT, x.f))).digest("hex"); (byHash.get(h) || byHash.set(h, []).get(h)).push(x); }
const dups = [...byHash.values()].filter((g) => g.length > 1).map((g) => ({ copies: g.length, kb: Math.round(g[0].b / 1024), wasteKB: Math.round(((g.length - 1) * g[0].b) / 1024), paths: g.map((x) => x.f).slice(0, 4) })).sort((a, b) => b.wasteKB - a.wasteKB);
const out = { files: files.length, mb: +(files.reduce((a, x) => a + x.b, 0) / 1048576).toFixed(1), kinds, duplicateGroups: dups.length, duplicateWasteMB: +(dups.reduce((a, d) => a + d.wasteKB, 0) / 1024).toFixed(1), topDuplicates: dups.slice(0, 25), largest: [...files].sort((a, b) => b.b - a.b).slice(0, 30).map((x) => ({ f: x.f, kb: Math.round(x.b / 1024) })) };
if (arg("out")) fs.writeFileSync(path.resolve(arg("out")), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ files: out.files, mb: out.mb, kinds: out.kinds, duplicateGroups: out.duplicateGroups, duplicateWasteMB: out.duplicateWasteMB }));
console.log(out.largest.slice(0, 12).map((x) => `  ${x.kb} KB  ${x.f}`).join("\n"));
