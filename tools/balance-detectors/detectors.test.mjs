/* node tools/balance-detectors/detectors.test.mjs  -  runs the detectors on the invented sample rows and checks they flag what was planted */
import { robustOutliers, tierInversions, pareto, DEFAULT_CONFIG as C } from "./detectors.mjs";
import { MOBS, NODES } from "./sample-rows.mjs";
let ok = 0, bad = 0;
const check = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };

const band = (r) => `${r.boss ? "boss" : "mob"}:${Math.floor((r.lvl - 1) / C.outlier.combatBand) * C.outlier.combatBand + 1}+`;
const out = robustOutliers(MOBS, "pay", C.outlier, band);
console.log("outliers:", out.map((o) => `${o.row} x${o.ratio} (z ${o.z})`).join("; ") || "none");
check(out.some((o) => o.row === "mob:golden_goblin"), "the planted high payer is flagged");
check(!out.some((o) => o.row === "mob:rat"), "an ordinary monster is not flagged");
check(robustOutliers(MOBS.slice(0, 3), "pay", C.outlier, band).length === 0, "a group under minGroup is skipped");
check(robustOutliers(MOBS, "pay", C.outlier, band, "hi").every((o) => o.ratio >= C.outlier.ratioHi), "side=hi keeps only the generous end");

const inv = tierInversions(NODES, "xp", C);
console.log("inversions:", inv.map((i) => `${i.skill} lvl ${i.lvl} pays ${i.ratio} of lvl ${i.belowLvl}`).join("; ") || "none");
check(inv.length === 1 && inv[0].lvl === 30 && inv[0].belowLvl === 20, "the planted inversion at level 30 is the only one");

const dom = pareto(MOBS, C.pareto);
console.log("dominant:", dom.map((d) => `${d.row} beats ${d.beats}`).join("; ") || "none");
check(dom.some((d) => d.row === "mob:easy_boar" && d.beats >= 3), "the planted dominant monster is found");

console.log(`${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
