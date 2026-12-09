/* BAKE SAVED MAP EDITS INTO THE RULES FILE (reference code, extracted from a private browser game).
   The in-game map editor saves its edit lists to the game server's storage. That is enough on a dev server. To SHIP an edit it must become
   code: this script reads the saved lists, appends each map's list to a MAP_EDITS table in the game's rules file (a map may collect several
   lists over time; they are laid in order), and then clears them from the server so they are not laid twice.

   THIS DOES NOT RUN STAND-ALONE. It expects from the host game:
     - a dev server answering (the route name here is a stand-in; use your own) GET  <ES_DEV>/saved-edits               -> { edits: { <mapKey>: <edit list>, ... } }
                           and POST <ES_DEV>/saved-edits?clear=<mapKey> -> clears one map's saved list
     - a rules file (ES_RULES, an ES module) that holds a line of the form
         export const MAP_EDITS = {...};
       followed on the same line (after three spaces) by a block comment that begins with the text "{ map: [edit list"; the script finds the
       table by that marker (see the regex below), and optionally exports v16Ik(mapKey) to map a map's name to the key the rules read it under.
   The edit list shape is shown in ./example/edit-list.mjs.

     ES_DEV=http://localhost:PORT ES_RULES=path/to/rules.js node bake-edits.mjs [mapKey ...] [--dry]
   --dry shows what would be baked and changes nothing. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const args = process.argv.slice(2), dry = args.includes("--dry"), only = args.filter((a) => !a.startsWith("--"));
const base = process.env.ES_DEV, rulesPath = process.env.ES_RULES;
if (!base || !rulesPath) { console.log("Set ES_DEV (the dev server's URL) and ES_RULES (the rules file). See the header."); process.exit(2); }
const F = path.resolve(rulesPath);
const r = await fetch(`${base}/saved-edits`); if (!r.ok) throw new Error(`the dev server said ${r.status}: is it running?`);
const all = (await r.json()).edits || {}, maps = Object.keys(all).filter((k) => !only.length || only.includes(k));
if (!maps.length) { console.log("Nothing saved to bake."); process.exit(0); }
let s = fs.readFileSync(F, "utf8");
const m = /export const MAP_EDITS = (\{[\s\S]*?\});   \/\* \{ map: \[edit list/.exec(s); if (!m) throw new Error("MAP_EDITS not found in the rules file");
const cur = Function(`return (${m[1]})`)();
/* A map may be read under a different key than the one it was edited under (the game builds some maps from another map's name): ask the rules. */
const G = await import(pathToFileURL(F).href);
for (const k of maps) {
  const E = all[k], bk = G.v16Ik ? G.v16Ik(k) : k;
  console.log(`${k}${bk !== k ? ` (baked as ${bk})` : ""}: ${Object.keys(E.tiles || {}).length} tiles, ${(E.add || []).length} placed, ${(E.del || []).length} removed`);
  (cur[bk] ||= []).push(E);
}
if (dry) process.exit(0);
/* replace at the match itself: a plain string replace would hit the first "{}" in the file */
s = s.slice(0, m.index) + `export const MAP_EDITS = ${JSON.stringify(cur)};` + s.slice(m.index + `export const MAP_EDITS = ${m[1]};`.length);
fs.writeFileSync(F, s);
for (const k of maps) { const c = await fetch(`${base}/saved-edits?clear=${encodeURIComponent(k)}`, { method: "POST" }); console.log(`cleared ${k} on the server: ${c.status}`); }
console.log("Baked. Bump the rules file's cache version in the page, then ship.");
