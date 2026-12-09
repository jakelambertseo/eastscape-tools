# balance-detectors

`tools/balance-detectors/detectors.mjs` holds three plain-statistics checks over "rows", one per activity (kill a monster, mine a rock):
`{ id, sys, skill, act, lvl, boss?, perH: { pay, xp, val } }` (yield per active hour).

- `robustOutliers`: log of the metric, median and MAD inside a group (same skill, same level band); flags rows far above (or below) the group.
- `tierInversions`: inside one skill, a higher level that pays less an hour than a lower one.
- `pareto`: an activity that is at least as good on every number, at no higher level, than several others.

**Problem:** with hundreds of monsters and recipes, a typo in a number (an extra zero) is invisible. A flag is a question for a person,
never a verdict. The thresholds in `DEFAULT_CONFIG` are provisional starting points.

**Runs stand-alone** on rows you supply. `sample-rows.mjs` has invented monsters and rocks with three planted problems;
`node tools/balance-detectors/detectors.test.mjs` checks that each is found and an ordinary row is not.

**Not included:** the original audit also built its rows from the game's rules (monster stats, drop tables, recipes), read observed
play data, and wrote reports. That part is tied to private game data and was left out. To use the detectors, build rows from your own game.
