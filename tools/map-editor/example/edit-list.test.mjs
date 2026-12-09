/* node tools/map-editor/example/edit-list.test.mjs  -  runs the invented example; exits 1 on a failure */
import { SAMPLE_MAP, applyEdits, walkable, summarize, editKey } from "./edit-list.mjs";
let ok = 0, bad = 0;
const check = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };

const E = { tiles: { "4,5": ".", "5,5": "." }, add: [{ t: "rock", x: 4, y: 6, solid: true }], del: [editKey(SAMPLE_MAP.objs[0])] };
const out = applyEdits(SAMPLE_MAP, E);
check(out.grid[5].slice(4, 6) === "..", "water painted over with grass");
check(SAMPLE_MAP.grid[5].slice(4, 6) === "~~", "the input map is not changed");
check(!out.objs.some((o) => o.t === "tree"), "the tree is removed");
check(out.objs.some((o) => o.t === "rock" && o.x === 4 && o.y === 6), "a rock is placed");
check(walkable(out, 4, 5) && !walkable(out, 4, 6), "painted tile walks, the new rock blocks");
check(!walkable(SAMPLE_MAP, 4, 5), "water did not walk before");

/* lists stack: the later one wins */
const later = applyEdits(SAMPLE_MAP, [E, { tiles: { "4,5": "~" } }]);
check(later.grid[5][4] === "~", "a later list overrides an earlier one");

/* edits outside the map are ignored, not thrown */
const off = applyEdits(SAMPLE_MAP, { tiles: { "99,99": "." }, add: [{ t: "tree", x: -1, y: 0 }] });
check(off.objs.length === SAMPLE_MAP.objs.length, "off-map edits ignored");
check(summarize(E) === "2 tiles painted, 1 placed, 1 removed", "summary line: " + summarize(E));

console.log(`${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
