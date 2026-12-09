/* AN INVENTED EXAMPLE of the map editor's edit list, with a tiny applier so the shape can be run and tested stand-alone.
   This is an illustration written for this repository. It is NOT the game's own implementation (that lives in the private rules file);
   the real one also cleans lists against a map's build, handles spawns (mobAdd / mobDel), ground details, shortcuts and more.

   Map: rows of characters, one per tile.   "." grass   "," dirt   "~" water   "#" wall
   Edit list: { tiles: { "x,y": char },            paint a tile
                add:   [{ t, x, y, solid }],        put an object down
                del:   [ "type@x,y" ] }             take a built object away (key = editKey)
   Lists stack: a map may hold several, laid in order, so a later list wins. */

export const SAMPLE_MAP = {
  grid: [
    "##########",
    "#........#",
    "#..,,,...#",
    "#..,,,...#",
    "#........#",
    "#...~~...#",
    "#...~~...#",
    "#........#",
    "#........#",
    "##########",
  ],
  /* the objects the map's own code builds */
  objs: [{ t: "tree", x: 2, y: 1, solid: true }, { t: "rock", x: 7, y: 7, solid: true }],
};

export const editKey = (o) => `${o.t}@${o.x},${o.y}`;

/** Lay one or more edit lists over a map. Returns a new map; the input is not changed. */
export function applyEdits(map, lists) {
  const grid = map.grid.map((r) => r.split(""));
  let objs = map.objs.map((o) => ({ ...o }));
  for (const E of [].concat(lists)) {
    for (const [k, ch] of Object.entries(E.tiles || {})) {
      const [x, y] = k.split(",").map(Number);
      if (grid[y]?.[x] !== undefined) grid[y][x] = ch;
    }
    const gone = new Set(E.del || []);
    objs = objs.filter((o) => !gone.has(editKey(o)));
    for (const a of E.add || []) if (grid[a.y]?.[a.x] !== undefined) objs.push({ t: a.t, x: a.x, y: a.y, solid: !!a.solid });
  }
  return { grid: grid.map((r) => r.join("")), objs };
}

/** Can something stand on the tile? (not a wall, not water, no solid object) */
export const walkable = (map, x, y) =>
  map.grid[y]?.[x] !== undefined && !"#~".includes(map.grid[y][x]) && !map.objs.some((o) => o.solid && o.x === x && o.y === y);

/** What an edit list changes, in words: the kind of line the editor's Save button shows. */
export function summarize(E) {
  const n = (a) => (a ? a.length : 0);
  return `${Object.keys(E.tiles || {}).length} tiles painted, ${n(E.add)} placed, ${n(E.del)} removed`;
}
