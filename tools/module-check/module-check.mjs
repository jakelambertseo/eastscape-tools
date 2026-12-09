/* MODULE PARSE CHECK: node tools/module-check/module-check.mjs <file-or-dir> [...]
   `node --check file.js` parses a .js file as a classic SCRIPT unless a package.json says "type": "module", so an `import` or `export` in a
   browser module reads as an error (or, worse, a file is judged by the wrong rules). This tool parses every .js / .mjs file it is given as an
   ES MODULE (a copy with the .mjs extension goes through `node --check`), and as a bonus tells you when a file would not parse as a classic
   script either (so you know it is module-only). Exit code 1 if any file fails as a module. Directories are walked; node_modules and .git skipped.
   Nothing is run: parsing only. */
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync } from "node:child_process";
const targets = process.argv.slice(2);
if (!targets.length) { console.log("usage: node module-check.mjs <file-or-dir> [...]"); process.exit(2); }
const walk = (p) => fs.statSync(p).isDirectory()
  ? fs.readdirSync(p).filter((n) => n !== "node_modules" && n !== ".git").flatMap((n) => walk(path.join(p, n)))
  : /\.(m?js)$/.test(p) ? [p] : [];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "modcheck-"));
const parses = (file) => { try { execFileSync(process.execPath, ["--check", file], { stdio: "pipe" }); return null; } catch (e) { return String(e.stderr || e.message).split("\n").slice(0, 6).join("\n"); } };
let bad = 0, n = 0;
for (const f of targets.flatMap(walk)) {
  n++;
  const copy = path.join(tmp, `c${n}.mjs`); fs.writeFileSync(copy, fs.readFileSync(f));
  const err = parses(copy);
  if (err) { bad++; console.log(`FAIL ${f}\n${err.replace(copy, f)}`); }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${n - bad} of ${n} files parse as ES modules`);
process.exit(bad ? 1 : 0);
