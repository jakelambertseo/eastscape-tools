// BALANCE DETECTORS: plain statistics for finding activities that pay out of line with their neighbours.
// Extracted from a private game's balance audit. A flag is a question for a person, never a verdict.
//
// A "row" is one activity (kill a monster, mine a rock, ...) with its modelled yield per active hour:
//   { id, sys, skill, act, lvl, boss?, perH: { pay, xp, val } }
//   sys/skill  what kind of activity it is (rows are only compared inside the same group)
//   lvl        the level it asks for
//   perH       per active hour: pay (currency), xp, val (value of the items it yields)
// Building the rows needs the host game's rules (monster stats, drop tables, recipes). That part is NOT included; see
// ./sample-rows.mjs for an invented set of rows, and detectors.test.mjs for a run.

export const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
export const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))] : 0; };

/** Robust z of log(metric) inside groups (same system and skill, same level band; bosses apart from monsters).
    cfg: { z, ratioHi, ratioLo, minGroup }. groupOf(row) names a row's group. side "hi": only the generous end is a question. */
export function robustOutliers(rows, metric, cfg, groupOf, side = "both") {
  const groups = {}, out = [];
  for (const r of rows) { const v = r.perH?.[metric]; if (!(v > 0)) continue; (groups[groupOf(r)] ||= []).push(r); }
  for (const [g, rs] of Object.entries(groups)) {
    if (rs.length < cfg.minGroup) continue;
    // median and MAD of the logs: one wild row cannot move the baseline it is judged against
    const logs = rs.map((r) => Math.log(r.perH[metric])), m = median(logs), mad = median(logs.map((x) => Math.abs(x - m))) || 0.05;
    for (const r of rs) {
      const z = (Math.log(r.perH[metric]) - m) / (1.4826 * mad), ratio = r.perH[metric] / Math.exp(m);
      if (Math.abs(z) >= cfg.z && (ratio >= cfg.ratioHi || (side !== "hi" && ratio <= cfg.ratioLo)))
        out.push({ kind: `outlier:${metric}`, id: `${r.id}:${metric}`, row: r.id, group: g, groupN: rs.length, value: r.perH[metric], baseline: Math.round(Math.exp(m)), ratio: +ratio.toFixed(2), z: +z.toFixed(1) });
    }
  }
  return out;
}

/** Inside one skill, a higher-level activity that pays LESS an hour than one below it (the reason to move up is gone).
    cfg: { inversion } e.g. 0.8 = flag when the best at a level pays under 80% of the best below it. */
export function tierInversions(rows, metric, cfg) {
  const by = {}, out = [];
  for (const r of rows) if (r.perH?.[metric] > 0) (by[r.skill] ||= []).push(r);
  for (const [sk, rs] of Object.entries(by)) {
    const levels = [...new Set(rs.map((r) => r.lvl))].sort((a, b) => a - b), bestAt = levels.map((l) => Math.max(...rs.filter((r) => r.lvl === l).map((r) => r.perH[metric])));
    let prevBest = 0, prevLvl = 0;
    levels.forEach((l, i) => {
      if (prevBest && bestAt[i] < prevBest * cfg.inversion) out.push({ kind: `inversion:${metric}`, id: `inv:${sk}:${l}:${metric}`, skill: sk, lvl: l, best: bestAt[i], below: prevBest, belowLvl: prevLvl, ratio: +(bestAt[i] / prevBest).toFixed(2) });
      if (bestAt[i] > prevBest) { prevBest = bestAt[i]; prevLvl = l; }
    });
  }
  return out;
}

/** A dominates B: no higher level needed, no worse on pay, xp and value an hour, better on one; within `window` levels.
    cfg: { window, margin, minBeaten }. A is flagged when it dominates at least minBeaten rows. */
export function pareto(rows, cfg) {
  const dims = ["pay", "xp", "val"], out = [], by = {};
  for (const r of rows) (by[`${r.sys}:${r.skill}`] ||= []).push(r);
  for (const rs of Object.values(by)) for (const a of rs) {
    const beaten = rs.filter((b) => b !== a && !b.boss === !a.boss && a.lvl <= b.lvl && b.lvl - a.lvl <= cfg.window
      && dims.every((d) => (a.perH[d] || 0) >= (b.perH[d] || 0) * cfg.margin) && dims.some((d) => (a.perH[d] || 0) > (b.perH[d] || 0) * 1.05));
    if (beaten.length >= cfg.minBeaten) out.push({ kind: "dominant", id: `dom:${a.id}`, row: a.id, beats: beaten.length, examples: beaten.slice(0, 5).map((b) => b.act) });
  }
  return out;
}

/** The thresholds the original audit started from. PROVISIONAL starting points, not design targets: tune them to your game. */
export const DEFAULT_CONFIG = {
  outlier: { z: 3, ratioHi: 2, ratioLo: 0.4, minGroup: 4, combatBand: 15, skillBand: 20 },
  inversion: 0.8,
  pareto: { window: 15, margin: 1.0, minBeaten: 3 },
};
