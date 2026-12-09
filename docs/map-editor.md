# map-editor

**Reference code. It does not run stand-alone.** The runnable part is the edit-list format.

## What it is

`tools/map-editor/mapedit.js` is the in-game tile map editor: tools to paint ground (brush, box, fill), place and scatter objects, erase,
move, toggle blocking, place monster spawns and move NPC homes; undo/redo; a grid and a "blocked squares" view; a palette built from the
game's own tables; a draft kept in the browser; and Save.

**Problem:** describing a map change in words ("make it look like X") is slow. Editing on the real map with the real art, and getting one
small list of changes out, is faster, and the list can be reviewed, stacked and shipped as code.

## How it plugs into a game

`createMapEdit({ G, $, esc, send, say, Z, rebuild, T })` is a factory. `G` is the game's rules module (about 40 members are read; grep the
file for `G.`). The editor never decides anything itself: it builds one edit list and `send`s it to the server, which cleans it against the
map's own build and checks who may edit. It previews by putting the working list in `G.LIVE_EDITS` and calling `rebuild`, so the preview is
exactly what the server will build. It expects a stylesheet at `/assets/css/mapedit.css` and art under `/assets/art/`, neither included.
The palette category tables in the file were shortened to invented examples.

## The edit list (runnable)

```
{ tiles: { "x,y": char }, add: [{ t, x, y, solid }], del: [ "type@x,y" ] }
```

`tools/map-editor/example/edit-list.mjs` is an **invented** 10x10 map with a tiny applier (stacked lists, later wins, off-map edits
ignored). It is an illustration, not the game's implementation. Run `node tools/map-editor/example/edit-list.test.mjs`.

## bake-edits.mjs (reference)

Saved edit lists live in the dev server's storage. `bake-edits.mjs` appends them to a `MAP_EDITS` table in the rules file so they ship as
code, then clears them from the server. It needs `ES_DEV` (the dev server URL) and `ES_RULES` (the rules file) and the two server routes
described in its header; `--dry` shows what would change.
