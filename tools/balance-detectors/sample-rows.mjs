// INVENTED sample rows for the detectors: made-up monsters and rocks with made-up numbers. Not from any real game.
// perH = per active hour: pay (currency), xp, val (value of items yielded).
const mob = (name, lvl, pay, xp, val, boss = false) => ({ id: `mob:${name}`, sys: "combat", skill: "melee", act: name, lvl, boss, perH: { pay, xp, val } });
const node = (skill, name, lvl, xp, val) => ({ id: `node:${skill}:${name}`, sys: "gather", skill, act: name, lvl, perH: { pay: 0, xp, val } });

export const MOBS = [
  // a band of level 1-15 monsters that pay roughly alike...
  mob("rat", 1, 100, 900, 40), mob("crow", 3, 115, 1000, 50), mob("slime", 5, 130, 1100, 55), mob("wolf", 8, 150, 1300, 70), mob("bandit", 11, 170, 1500, 80),
  // ...and one that pays far more than the rest for the same level
  mob("golden_goblin", 7, 900, 1250, 300),
  // a level-2 monster that is no worse than three harder ones on every number: they are pointless
  mob("easy_boar", 2, 400, 4000, 400), mob("sheep_a", 4, 200, 2000, 150), mob("sheep_b", 5, 210, 2100, 160), mob("sheep_c", 6, 220, 2200, 170),
];

export const NODES = [
  node("mining", "copper", 1, 1000, 100), node("mining", "tin", 10, 1400, 150), node("mining", "iron", 20, 2000, 260),
  // level 30 pays less xp an hour than level 20: no reason to move up
  node("mining", "coal", 30, 1200, 300), node("mining", "gold", 40, 3500, 600),
];

export const ROWS = [...MOBS, ...NODES];
