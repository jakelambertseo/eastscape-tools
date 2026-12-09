/* ============================================================
   MAP EDITOR (reference code, extracted from a private browser game).
   An in-game tile map editor: paint the ground, place and remove things, move spawns, undo/redo, a draft kept in the browser, and Save.
   Nothing here decides anything: it builds ONE edit list and sends it to the game server, which cleans it against the map's own build and
   lays it over the map for everyone standing in it. The list's shape is shown in ./example/edit-list.mjs (an invented 10x10 example).
   The working list is previewed by putting it in G.LIVE_EDITS for this map and rebuilding, so what you see is what the server will build;
   Discard puts the server's copy back.

   THIS FILE DOES NOT RUN STAND-ALONE. It is a factory that expects the host game to supply:
     createMapEdit({ G, $, esc, send, say, Z: () => Z, rebuild, T }) -> { on, open(), close(), down(tx, ty, e), move(tx, ty, e), up(), draw(...), synced(e), toggleGrid() }
       G       the game's rules module (about 40 members are read: LIVE_EDITS, EDIT_GROUND, EDIT_PROPS, EDIT_DECO, MOBS, walkableIn, sceneDef,
               mapEditCheck, editKeyOf, ... grep for "G." to list them)
       $, esc  a getElementById helper and an HTML escaper
       send    sends one message to the game server (this file sends { t: "medit", op: "save" | "clear" | ..., edits })
       Z()     the current map view (tile grid z.g, objects, scale)
       rebuild rebuilds the map view from G.LIVE_EDITS
     It also expects a stylesheet at /assets/css/mapedit.css (not included) and some art under /assets/art/ (not included).
   Read it for the design: a tool/mode state machine driven by down/move/up on map tiles, a diffable edit list with undo/redo, previewing by
   rebuilding, and a palette built from the game's own tables. Long comment-dense lines are the author's style; behaviour is unchanged.
   ============================================================ */
export function createMapEdit(E) {
  const { G, $, esc, send, say, rebuild } = E;
  /* (WM phase 5) every "are you sure" in the kit's modal confirm (focus held, the page inert, Escape = No, Cancel first); the browser's only if the kit is missing */
  const sure = (title, text, yes) => (globalThis.osConfirm ? osConfirm({ title, text, yes, no: "Keep them", danger: true }) : Promise.resolve(globalThis.confirm(text)));
  const SW = { ".": "#7aa15a", ",": "#b8966a", p: "#9a958c", "~": "#3f7fc2", s: "#dcc98e", i: "#c4e6f0", "#": "#2c2620" };
  const ls = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || "null"); localStorage.setItem(k, JSON.stringify(v)); } catch { return null; } };
  let win = null, key = null, W = 0, H = 0, orig = null, list = null, undo = [], redo = [], dirty = false, tool = "paint", ground = ".", brush = 1, tpl = null, solid = true, grid = ls("es_medit_grid") ?? true, drag = null, hover = null, base = null, tpls = [], probs = [], filter = "";
  /* (2026-10-11) what PLACE puts down next: which way a new prop faces (s, e, n, w) and whether it is mirrored (null: as drawn) */
  let face = "s", flip = null, scLvl = 10;   /* scLvl: the Agility a placed shortcut asks for */
  /* (v1.9) CONCENTRATED NODES: a palette key `deep~<template>` is that rock, tree or spot's concentrated twin; deepLook is the picture it is drawn as
     ("auto" or a G.DEEP_LOOKS key). A placed one is the template's copy with `deep: <look>` on the edit. */
  let deepLook = "auto";
  const isDeepT = (k) => String(k || "").startsWith("deep~"), realTpl = (k) => (isDeepT(k) ? String(k).slice(5) : k);
  const nodeAdd = (x, y) => { const r = realTpl(tpl); return { t: String(r).split("|").pop().split("@")[0], x, y, tpl: r, solid, ...(flip != null ? { flip } : {}), ...(isDeepT(tpl) ? { deep: deepLook } : {}) }; };
  /* (2026-10-11) PAINT MODES (brush, box, fill), SCATTER for Place, the BLOCKED view, RECENT
     things, a FREE CAMERA, a draft kept in this browser, and a window that folds up and remembers where it was put */
  let paintMode = ls("es_medit_pmode") || "brush", scatter = false, density = ls("es_medit_density") || 35, walkView = false, folded = !!ls("es_medit_min"), showKeys = false;
  let recent = (ls("es_medit_recent") || []).slice(0, 10), draftT = 0, draftOffer = null, saving = 0;
  /* (2026-10-12) the Mobs tool: the creature a click puts down, and the palette's search */
  let mobT = ls("es_medit_mob") || null, mobFind = "";
  const isSc = (k) => String(k || "").startsWith("sc:");
  const ART = "/assets/art/", FACES = G.PROP_FACES || ["s", "e", "n", "w"], FACE_NAME = { s: "front", e: "right side", n: "back", w: "left side" };
  const isProp = (k) => String(k || "").startsWith("prop:"), propOf = (k) => String(k).slice(5);
  /* (2026-10-18) GROUND DETAILS
     AND WALK-THROUGH PLANTS (G.EDIT_DECO): "deco:<key>" in Place. DV is the variant a click puts down (null: one at random); Scatter always takes a
     random variant, a small random nudge and a random mirror, so a patch never repeats. They never block walking. */
  const isDeco = (k) => String(k || "").startsWith("deco:"), decoOf = (k) => String(k).slice(5);
  let dv = null;
  const DECO = () => G.EDIT_DECO || {};
  function decoAdd(k, x, y, rnd) { const D = DECO()[k], N = G.DECO_NUDGE ?? 8, plant = D.kind === "plant";
    const e = { t: G.decoType(k), deco: k, v: rnd || dv == null ? Math.floor(Math.random() * D.n) : Math.min(D.n - 1, dv), x, y };
    if (rnd) { const ox = Math.round((Math.random() * 2 - 1) * N), oy = Math.round((Math.random() * 2 - 1) * (plant ? 3 : N)); if (ox) e.ox = ox; if (oy) e.oy = oy; }
    if (!rnd && flip != null ? flip : Math.random() < 0.5) e.flip = true; return e; }
  function scatterDeco(tx, ty, k) { const z = E.Z(), r = (brush - 1) >> 1, t = G.decoType(k), plant = t === "wplant", have = new Set();   /* one of the same type a square at most; a plant not on top of another thing */
    for (const o of z.objs) if (o.t === t || (plant && o.t !== "gdecal" && o.t !== "groundskin" && !o.edge)) for (let j = 0; j < (o.h || 1); j++) for (let i = 0; i < (o.w || 1); i++) have.add(`${o.x + i},${o.y + j}`);
    /* open ground only: a road or a paved court is left clear (the cobbles are drawn over the ground, so a detail there would never show); and only
       ground like the square clicked (the same letter and texture), so a patch keeps to its own ground: white cloud swirls stay off the storm cloud */
    const cells = z.objs.find((q) => q.t === "groundskin")?.cells || {}, sig = (x, y) => `${z.g[y]?.[x]}|${cells[`${x},${y}`] || ""}`, want = sig(tx, ty);
    for (let y = ty - r; y <= ty + r; y++) for (let x = tx - r; x <= tx + r; x++) { const c = z.g[y]?.[x]; if (Math.random() * 100 >= density || border(x, y) || c === "," || c === "p" || sig(x, y) !== want || !G.walkableIn(z.g, x, y) || have.has(`${x},${y}`)) continue; have.add(`${x},${y}`); list.add.push(decoAdd(k, x, y, true)); } }
  /* a piece's picture, cut from its area's sheet by CSS at one to one (no fractional scale, no grain) */
  function decoPic(k, v = 0, S = 0) { const D = DECO()[k]; if (!D) return `<img alt="">`; const C = G.DECO_CELL || 48, z = S ? S / C : 1, rows = Object.entries(DECO()).filter(([, q]) => q.area === D.area), row = rows.findIndex(([q]) => q === k), cols = Math.max(...rows.map(([, q]) => q.n));
    return `<i class="me-dcp" aria-hidden="true" style="display:block;flex:none;width:${C * z}px;height:${C * z}px;margin:${S ? 0 : -4}px auto;background:url(${ART}deco/deco_${D.area}.png?v=${G.DECO_V || 1}) -${v * C * z}px -${row * C * z}px/${cols * C * z}px ${rows.length * C * z}px no-repeat;image-rendering:${z < 1 ? "auto" : "pixelated"}"></i>`; }   /* S: a smaller size, shrunk smoothly (never a fractional nearest scale) */
  const curFlip = (o) => !!(E.flipOf ? E.flipOf(o) : o.flip);
  /* what Place would put down, as an object the page can draw (the ghost) */
  function pending(x, y) {
    if (isDeco(tpl)) { const k = decoOf(tpl), D = DECO()[k]; if (!D) return null; const v = Math.min(D.n - 1, dv ?? 0); return { t: G.decoType(k), deco: k, v, art: G.decoArt(k, v), x, y, w: 1, h: 1, ...(flip ? { flip: true } : {}) }; }
    if (isSc(tpl)) { const how = tpl.slice(3), C = G.EDIT_SC[how]; return { t: "shortcut", art: C.art, pocket: true, x, y, w: 1, h: 1, scFace: face === "s" ? "s" : "e" }; }
    if (isProp(tpl)) { const k = propOf(tpl), sz = G.propSize(k, face); return { t: "yprop", yprop: true, prop: k, face, art: `o_yp_${k}_${face}`, x, y, w: sz.w, h: sz.h, ...(flip != null ? { flip } : {}) }; }
    const t = tpls.find((q) => q.key === tpl)?.o; if (t && isDeepT(tpl)) return { ...G.makeDeep(structuredClone(t), deepLook), x, y, ...(flip != null ? { flip } : {}) };
    return t ? { ...t, x, y, ...(flip != null ? { flip } : {}) } : null;
  }
  const api = { on: false, gridOn: () => grid, cam: null };
  const fresh = () => ({ v: 1, tiles: {}, skin: {}, del: [], add: [] });
  const copy = (x) => JSON.parse(JSON.stringify(x));
  /* the map as built WITHOUT this map's live edits: where templates come from, and what "as built" means for a tile */
  function baseBuild() { const saved = G.LIVE_EDITS.get(key); G.LIVE_EDITS.delete(key); try { return G.buildScene(key); } finally { if (saved) G.LIVE_EDITS.set(key, saved); } }
  function preview() { clearTimeout(pend); pend = 0; G.LIVE_EDITS.set(key, list); rebuild(); const z = E.Z(); probs = z.g ? G.mapEditCheck(key, { g: z.g, objs: z.objs }) : []; render(); }
  /* mid-stroke: a whole rebuild is ~60 ms on a big map, so a drag redraws at most every 80 ms and the checks wait for the mouse to come up */
  let pend = 0; const previewSoon = () => { if (!pend) pend = setTimeout(() => { pend = 0; G.LIVE_EDITS.set(key, list); rebuild(); renderSum(); }, 80); };
  function renderSum() { const el = win?.querySelector(".me-sum"), st = win?.querySelector(".me-state"); if (!el) return; const [a, b, c] = saveLine(); el.textContent = b; if (st) { st.textContent = a; st.className = `me-state ${c}`; } }
  function change(fn) { undo.push(JSON.stringify(list)); if (undo.length > 200) undo.shift(); redo = []; fn(); dirty = true; preview(); keepDraft(); }
  /* a DRAFT of unsaved work, in this browser, so a refresh or a crash does not lose it; cleared by Save, Discard and the server's answer */
  const draftKey = () => `es_medit_draft_${key}`;
  function keepDraft() { clearTimeout(draftT); draftT = setTimeout(() => { if (dirty) ls(draftKey(), { at: Date.now(), list }); }, 1000); }
  function dropDraft() { clearTimeout(draftT); try { localStorage.removeItem(draftKey()); } catch { /* private window */ } }
  const objAt = (tx, ty) => { const z = E.Z(); for (let i = z.objs.length - 1; i >= 0; i--) { const o = z.objs[i]; if (o.decor) continue; if (tx >= o.x && tx < o.x + (o.w || 1) && ty >= o.y && ty < o.y + (o.h || 1)) return o; } return null; };
  const blocked = (g, x, y) => g[y]?.[x] === "#" || g[y]?.[x] === "P";
  const border = (x, y) => x < 2 || y < 2 || x >= W - 2 || y >= H - 2;
  /* taking a solid thing away opens its tiles back up (a wall under a thing becomes the ground around it); the outer border stays a wall */
  function openUnder(o) {
    const z = E.Z();
    for (let y = o.y; y < o.y + (o.h || 1); y++) for (let x = o.x; x < o.x + (o.w || 1); x++) {
      if (border(x, y)) continue; const c = z.g[y]?.[x];
      if (c === "P") list.tiles[`${x},${y}`] = "p";
      else if (c === "#") { const n = {}; for (const [dx, dy] of G.D8) { const t = z.g[y + dy]?.[x + dx]; if (t && ".,ps".includes(t)) n[t] = (n[t] || 0) + 1; } list.tiles[`${x},${y}`] = Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || "."; }
    }
  }
  /* take one thing away: a placed one leaves the add list, a built one goes on the delete list */
  function remove(o) {
    const z = E.Z(), wasSolid = !o.deco && blocked(z.g, o.x, o.y), k = G.editKeyOf(o), i = list.add.findIndex((a) => a.x === o.x && a.y === o.y && a.t === o.t && (!o.deco || (a.deco === o.deco && (a.v | 0) === (o.v | 0))));
    let from = k, was = null;
    if (i >= 0) { was = list.add[i]; from = was.tpl; list.add.splice(i, 1); } else if (!list.del.includes(k)) list.del.push(k);
    /* (2026-10-12) only a thing the map's CODE built leaves walls behind
       that need opening: one this list placed simply isn't placed any more, and one an earlier layer placed gives its squares back itself (_under) */
    if (wasSolid && i < 0 && o._under === undefined) openUnder(o);
    return { tpl: from, solid: wasSolid, prop: o.yprop ? o.prop : null, face: o.face, flip: o.flip ?? was?.flip ?? null, was, deco: o.deco ? { deco: o.deco, v: o.v | 0, ...(o.ox ? { ox: o.ox } : {}), ...(o.oy ? { oy: o.oy } : {}) } : null };
  }
  const again = (r, o, x, y, over = {}) => (r.deco ? { t: o.t, ...r.deco, x, y, ...(r.flip ? { flip: true } : {}), ...over } : r.was?.shortcut ? { ...r.was, x, y, ...over } : r.prop ? { t: "yprop", prop: r.prop, face: r.face, x, y, solid: r.solid, ...(r.flip != null ? { flip: r.flip } : {}), ...over }
    : { t: o.t, x, y, tpl: r.tpl, solid: r.solid, ...(r.flip != null ? { flip: r.flip } : {}), ...(r.was?.text ? { text: r.was.text } : {}), ...(r.was?.deep ? { deep: r.was.deep } : {}), ...over });
  /* ground textures from the build itself (a baked list): painting plain ground over one has to say "none here" */
  const baseSkin = (at) => base?.objs.find((q) => q.t === "groundskin")?.cells?.[at];
  function paintCell(x, y) { if (x < 0 || y < 0 || x >= W || y >= H || (border(x, y) && ground !== "#")) return; const at = `${x},${y}`; list.skin ||= {};
    if (ground === "skin:") { if (baseSkin(at)) list.skin[at] = ""; else delete list.skin[at]; }   /* "No texture": the ground underneath shows again, the tile itself untouched */
    /* a texture sets the square's own footing (unless something stands on it): a square left blocked by a thing that is gone, from any layer, was
       otherwise kept blocked, and a texture never goes on a blocked square, so the paint did nothing  */
    else if (ground.startsWith("skin:")) { const k = ground.slice(5), S = G.EDIT_SKINS?.[k]; list.skin[at] = k; if (S && !objAt(x, y)) list.tiles[at] = S.base; else delete list.tiles[at]; }
    else { list.tiles[at] = ground; if (baseSkin(at)) list.skin[at] = ""; else delete list.skin[at]; } }
  function paint(tx, ty) { const r = (brush - 1) >> 1; for (let y = ty - r; y <= ty + r; y++) for (let x = tx - r; x <= tx + r; x++) paintCell(x, y); }
  function paintRect(x0, y0, x1, y1) { for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) paintCell(x, y); }
  /* FILL: every square joined to this one (not corner to corner) that looks the same: the same ground letter and the same texture. At most 4,000. */
  function fillFrom(tx, ty) { const z = E.Z(), cells = z.objs.find((q) => q.t === "groundskin")?.cells || {}, sig = (x, y) => `${z.g[y]?.[x]}|${cells[`${x},${y}`] || ""}`, want = sig(tx, ty);
    const seen = new Set([`${tx},${ty}`]), q = [[tx, ty]]; let n = 0;
    while (q.length && n < 4000) { const [x, y] = q.pop(); paintCell(x, y); n++;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy, k = `${X},${Y}`; if (X < 0 || Y < 0 || X >= W || Y >= H || seen.has(k) || sig(X, Y) !== want) continue; seen.add(k); q.push([X, Y]); } }
    if (n >= 4000) say("Filled 4,000 squares and stopped: that patch runs on further.", ""); }
  api.down = (tx, ty, e) => {
    if (!api.on) return false; if (tx < 0 || ty < 0 || tx >= W || ty >= H) return true;
    if (e?.altKey && tool !== "pick") { pickAt(tx, ty); return true; }   /* Alt-click: the eyedropper, from any tool */
    if (tool === "paint" && paintMode === "box") drag = { box: true, x0: tx, y0: ty, x1: tx, y1: ty };
    else if (tool === "paint" && paintMode === "fill") change(() => fillFrom(tx, ty));
    else if (tool === "paint") { undo.push(JSON.stringify(list)); redo = []; paint(tx, ty); dirty = true; drag = { paint: true, last: `${tx},${ty}` }; preview(); }
    else if (tool === "place") { if (!tpl) { say("Pick a thing to put down first.", "bad"); return true; }
      if (isSc(tpl)) { change(() => list.add.push({ t: "shortcut", shortcut: true, how: tpl.slice(3), lvl: scLvl, face: face === "s" ? "s" : "e", x: tx, y: ty })); used(tpl); return true; }
      used(tpl);
      if (isDeco(tpl)) { const k = decoOf(tpl); if (DECO()[k]) change(() => (scatter ? scatterDeco(tx, ty, k) : list.add.push(decoAdd(k, tx, ty, false)))); return true; }
      if (scatter) { change(() => scatterAt(tx, ty)); return true; }
      change(() => list.add.push(isProp(tpl) ? { t: "yprop", prop: propOf(tpl), face, x: tx, y: ty, solid, ...(flip != null ? { flip } : {}) } : nodeAdd(tx, ty))); }
    else if (tool === "turn") { const o = objAt(tx, ty); if (o) change(() => { const fl = curFlip(o), r = remove(o);   /* a prop turns to its next side (shift: mirrors); anything else mirrors */
      if (r.was?.shortcut) list.add.push(again(r, o, o.x, o.y, { face: r.was.face === "s" ? "e" : "s" }));
      else if (o.yprop && !e?.shiftKey) list.add.push(again(r, o, o.x, o.y, { face: FACES[(FACES.indexOf(o.face) + 1) % 4] }));
      else list.add.push(again(r, o, o.x, o.y, { flip: !fl })); }); }
    else if (tool === "erase") drag = { ebox: true, x0: tx, y0: ty, x1: tx, y1: ty };   /* a click takes one thing; a drag takes everything in the box */
    else if (tool === "pick") pickAt(tx, ty);
    else if (tool === "mobs") mobClick(tx, ty, e);
    else if (tool === "block") blockToggle(tx, ty);
    else if (tool === "move") { const m = spawnAt(tx, ty), np = !m && npcAt(tx, ty); if (m) drag = { mob: m, at: { x: tx, y: ty } }; else if (np) drag = { npc: np, at: { x: tx, y: ty } }; else { const o = objAt(tx, ty); if (o) drag = { o, dx: tx - o.x, dy: ty - o.y, at: { x: tx, y: ty } }; } }
    return true;
  };
  /* (2026-10-12) BLOCK: a click switches a thing between walling off its squares and letting people
     walk through it. A thing the map's code built is taken away and put back as a copy with the other setting, the same way Turn mirrors one. */
  function blockToggle(tx, ty) {
    const o = objAt(tx, ty); if (!o || o.t === "groundskin") return;
    if (o.t === "shortcut") { say("A shortcut always blocks its square: that's the thing people climb over.", "bad"); return; }
    if (o.deco) { say(`${o.name || "That"}: ground details and walk-through plants never block walking.`, "bad"); return; }
    const was = blocked(E.Z().g, o.x, o.y);
    change(() => { const r = remove(o); list.add.push(again(r, o, o.x, o.y, { solid: !r.solid })); });
    say(was ? `${o.name || o.t}: people can walk through it now.` : `${o.name || o.t}: it blocks walking now.`, "good");
  }
  function pickAt(tx, ty) { const o = objAt(tx, ty); if (!o || o.t === "groundskin") return;
    if (o.deco && DECO()[o.deco]) { tpl = `deco:${o.deco}`; dv = o.v | 0; flip = o.flip ? true : null; solid = false; tool = "place"; render(); return; }
    const a = list.add.find((q) => q.x === o.x && q.y === o.y && q.t === o.t);
    if (a?.shortcut) { tpl = `sc:${a.how}`; face = a.face; scLvl = a.lvl; }
    else if (o.yprop) { tpl = `prop:${o.prop}`; face = o.face || "s"; } else { tpl = a ? a.tpl : G.editKeyOf(o); if (o.node === "concentrated" && tpls.some((q) => q.key === `deep~${tpl}`)) { tpl = `deep~${tpl}`; deepLook = a?.deep || "auto"; } }
    flip = o.flip ?? null; solid = blocked(E.Z().g, o.x, o.y); tool = "place"; render(); }
  /* SCATTER: the chosen thing on a share (density %) of the open, empty squares in the brush, by chance: woods, rock fields, flowerbeds */
  function scatterAt(tx, ty) { const z = E.Z(), r = (brush - 1) >> 1, t = pending(0, 0) || { w: 1, h: 1 }, taken = new Set();
    for (const o of z.objs) if (o.t !== "groundskin") for (let j = 0; j < (o.h || 1); j++) for (let i = 0; i < (o.w || 1); i++) taken.add(`${o.x + i},${o.y + j}`);
    for (let y = ty - r; y <= ty + r; y++) for (let x = tx - r; x <= tx + r; x++) { if (Math.random() * 100 >= density) continue; let ok = true;
      for (let j = 0; j < (t.h || 1) && ok; j++) for (let i = 0; i < (t.w || 1) && ok; i++) ok = !border(x + i, y + j) && G.walkableIn(z.g, x + i, y + j) && !taken.has(`${x + i},${y + j}`);
      if (!ok) continue; for (let j = 0; j < (t.h || 1); j++) for (let i = 0; i < (t.w || 1); i++) taken.add(`${x + i},${y + j}`);
      list.add.push(isProp(tpl) ? { t: "yprop", prop: propOf(tpl), face, x, y, solid } : nodeAdd(x, y)); } }
  function used(k) { recent = [k, ...recent.filter((q) => q !== k)].slice(0, 10); ls("es_medit_recent", recent); }
  api.move = (tx, ty, e) => {
    hover = { x: tx, y: ty }; if (!api.on) return;
    if (drag?.paint && e.buttons & 1) { const k = `${tx},${ty}`; if (k !== drag.last) {   /* a fast drag skips tiles between two moves: paint the line between them */
      const [lx, ly] = drag.last.split(",").map(Number), steps = Math.max(Math.abs(tx - lx), Math.abs(ty - ly));
      for (let i = 1; i <= steps; i++) paint(Math.round(lx + ((tx - lx) * i) / steps), Math.round(ly + ((ty - ly) * i) / steps));
      drag.last = k; previewSoon(); } }
    else if (drag?.o || drag?.mob || drag?.npc) drag.at = { x: tx, y: ty };
    else if (drag?.box || drag?.ebox) { drag.x1 = tx; drag.y1 = ty; }
    renderHover();
  };
  api.up = () => {
    if (!drag) return; const d = drag; drag = null; if (d.paint) return preview();
    if (d.box) return change(() => paintRect(d.x0, d.y0, d.x1, d.y1));
    if (d.ebox) { const X0 = Math.min(d.x0, d.x1), X1 = Math.max(d.x0, d.x1), Y0 = Math.min(d.y0, d.y1), Y1 = Math.max(d.y0, d.y1);
      if (X0 === X1 && Y0 === Y1) { const m = spawnAt(X0, Y0); if (m) { change(() => takeSpawn(m)); return; }   /* a spawn's marker first: it is drawn on top */
        const o = objAt(X0, Y0); if (o && o.t !== "groundskin") { change(() => remove(o)); return; }
        const c = spawnOfCreature(X0, Y0); if (c) { change(() => takeSpawn(c)); say(`Took away the ${G.MOBS[c[0]]?.name || c[0]} spawn at ${c[1]},${c[2]}.`, "good"); } return; }
      const z = E.Z(), hit = z.objs.filter((o) => o.t !== "groundskin" && !o.decor && o.x >= X0 && o.x <= X1 && o.y >= Y0 && o.y <= Y1 && !border(o.x, o.y));
      const mobsIn = spawns().filter((m) => m[1] >= X0 && m[1] <= X1 && m[2] >= Y0 && m[2] <= Y1);   /* a box takes the spawns in it too */
      if (hit.length || mobsIn.length) change(() => { for (const o of hit) remove(o); for (const m of mobsIn) takeSpawn(m); }); return; }
    if (d.npc) { const X = d.at.x, Y = d.at.y, n = d.npc.n; if (X === n.x && Y === n.y) return;
      const wet = E.Z().g[Y]?.[X] === "~" && E.boat?.(n);   /* (2026-10-12) Charon: his boat goes on the river */
      if (!(G.walkableIn(E.Z().g, X, Y) || wet) || X < 1 || Y < 1 || X >= W - 1 || Y >= H - 1) { say(`${n.name} needs a square they can stand on.`, "bad"); return; }
      change(() => { (list.npcMove ||= {})[d.npc.di] = { name: n.name, x: X, y: Y }; }); say(wet ? `${n.name} rows there when you save.` : `${n.name} walks there when you save.`, ""); return; }
    if (d.mob) { const X = d.at.x, Y = d.at.y; if (X === d.mob[1] && Y === d.mob[2]) return;
      if (X < 1 || Y < 1 || X >= W - 1 || Y >= H - 1) { say("Not on the map's edge.", "bad"); return; }   /* (2026-10-23) any square: on water or a wall it perches (putSpawn) */
      if (spawnAt(X, Y)) { say("There's already a spawn on that square.", "bad"); return; }
      change(() => { takeSpawn(d.mob); putSpawn(d.mob[0], X, Y, d.mob); }); return; }
    if (d.o && (d.at.x - d.dx !== d.o.x || d.at.y - d.dy !== d.o.y)) change(() => { const r = remove(d.o); list.add.push(again(r, d.o, d.at.x - d.dx, d.at.y - d.dy)); });
  };
  /* drawn over the map every frame: the grid, and what the tool would do on the tile under the mouse */
  api.draw = (ctx, sx, sy, S2, T) => {
    if (!api.on) return; const z = E.Z(); if (!z.g) return;   /* (2026-10-18) the grid is the editor's: it shows only while the editor is open (the Grid switch is remembered for next time) */
    const cs = T * S2, ox = sx(0), oy = sy(0), cw = ctx.canvas.width, ch = ctx.canvas.height, gw = G.gridW(z.g), gh = G.gridH(z.g);
    const x0 = Math.max(0, Math.floor(-ox / cs)), x1 = Math.min(gw, Math.ceil((cw - ox) / cs)), y0 = Math.max(0, Math.floor(-oy / cs)), y1 = Math.min(gh, Math.ceil((ch - oy) / cs));
    if (grid) {
      ctx.save(); ctx.lineWidth = 1;
      for (let x = x0; x <= x1; x++) { ctx.strokeStyle = x % 5 ? "rgba(0,0,0,.24)" : "rgba(255,225,120,.6)"; ctx.beginPath(); ctx.moveTo(ox + x * cs + 0.5, oy + y0 * cs); ctx.lineTo(ox + x * cs + 0.5, oy + y1 * cs); ctx.stroke(); }
      for (let y = y0; y <= y1; y++) { ctx.strokeStyle = y % 5 ? "rgba(0,0,0,.24)" : "rgba(255,225,120,.6)"; ctx.beginPath(); ctx.moveTo(ox + x0 * cs, oy + y * cs + 0.5); ctx.lineTo(ox + x1 * cs, oy + y * cs + 0.5); ctx.stroke(); }
      ctx.font = `700 ${Math.max(9, Math.round(cs * 0.28))}px Lora, sans-serif`; ctx.textBaseline = "top"; ctx.fillStyle = "rgba(255,240,170,.9)"; ctx.shadowColor = "#000"; ctx.shadowBlur = 3;
      for (let x = Math.ceil(x0 / 5) * 5; x < x1; x += 5) for (let y = Math.ceil(y0 / 5) * 5; y < y1; y += 5) ctx.fillText(`${x},${y}`, ox + x * cs + 2, oy + y * cs + 2);
      ctx.restore();
    }
    if (api.on && (walkView || tool === "block")) { ctx.save(); ctx.fillStyle = "rgba(220,40,40,.32)";   /* the BLOCKED view: every square nobody can stand on */
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (!G.walkableIn(z.g, x, y)) ctx.fillRect(ox + x * cs, oy + y * cs, cs, cs); ctx.restore(); }
    if (api.on && spawnTools.has(tool)) { ctx.save(); const added = new Set((list.mobAdd || []).map((m) => `${m.t}@${m.x},${m.y}`)), r = Math.max(6, cs * 0.34);   /* every spawn on the map: its home square, its level; a new one rings green */
      ctx.font = `800 ${Math.max(9, Math.round(cs * 0.3))}px Lora, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      for (const m of spawns()) { const [t, x, y] = m; if (x < x0 - 1 || x > x1 || y < y0 - 1 || y > y1) continue; if (drag?.mob && G.mobKeyOf(drag.mob) === G.mobKeyOf(m)) continue; const cx = ox + (x + 0.5) * cs, cy = oy + (y + 0.5) * cs, hot = hover && hover.x === x && hover.y === y && tool !== "move";
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = hot ? "rgba(230,70,60,.85)" : G.MOBS[t]?.aggro ? "rgba(150,30,30,.78)" : "rgba(40,28,16,.72)"; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = added.has(G.mobKeyOf(m)) ? "#5adc6e" : "#e9c060"; ctx.stroke(); ctx.fillStyle = "#fff3c8"; ctx.fillText(String(G.MOBS[t]?.lvl ?? "?"), cx, cy + 0.5); }
      ctx.restore(); }
    if (api.on && tool === "move") { ctx.save(); ctx.font = `800 ${Math.max(9, Math.round(cs * 0.26))}px Lora, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "bottom";   /* NPC homes: a blue tag; a moved one says so */
      const moved = list.npcMove || {};
      for (const { n, di } of npcHomes()) { const { x, y } = n; if (x < x0 - 1 || x > x1 || y < y0 - 1 || y > y1 || drag?.npc?.di === di) continue; const X = ox + x * cs, Y = oy + y * cs, hot = hover && hover.x === x && hover.y === y;
        ctx.fillStyle = hot ? "rgba(90,150,255,.45)" : "rgba(60,110,220,.25)"; ctx.strokeStyle = moved[di] ? "#5adc6e" : "#6aa0ff"; ctx.lineWidth = 2.5; ctx.fillRect(X + 2, Y + 2, cs - 4, cs - 4); ctx.strokeRect(X + 2, Y + 2, cs - 4, cs - 4);
        const label = String(n.name).split(" ")[0]; ctx.fillStyle = "#0e1a33"; ctx.fillText(label, X + cs / 2 + 1, Y + 1); ctx.fillStyle = "#cfe0ff"; ctx.fillText(label, X + cs / 2, Y); }
      ctx.restore(); }
    if (api.on && (drag?.box || drag?.ebox)) { const X0 = Math.min(drag.x0, drag.x1), Y0 = Math.min(drag.y0, drag.y1), w = Math.abs(drag.x1 - drag.x0) + 1, h = Math.abs(drag.y1 - drag.y0) + 1;
      ctx.save(); ctx.fillStyle = drag.ebox ? "rgba(230,70,60,.22)" : "rgba(233,192,96,.25)"; ctx.strokeStyle = drag.ebox ? "#e6463c" : "#e9c060"; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      ctx.fillRect(ox + X0 * cs, oy + Y0 * cs, w * cs, h * cs); ctx.strokeRect(ox + X0 * cs + 1, oy + Y0 * cs + 1, w * cs - 2, h * cs - 2); ctx.restore(); return; }
    if (api.on && flash) { const t = (performance.now() - flash.at) / 2400; if (t >= 1) flash = null; else { const cx = ox + (flash.x + 0.5) * cs, cy = oy + (flash.y + 0.5) * cs;   /* Show me: rings on the square the check named */
      ctx.save(); for (const k of [0, 0.5]) { const u = (t * 2 + k) % 1; ctx.globalAlpha = (1 - u) * (1 - t * 0.6); ctx.strokeStyle = "#ffd75a"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, cs * (0.4 + u * 1.4), 0, Math.PI * 2); ctx.stroke(); } ctx.restore(); } }
    if (!api.on || !hover) return;
    const box = (x, y, w, h, ok) => { ctx.fillStyle = ok ? "rgba(90,220,110,.28)" : "rgba(230,70,60,.3)"; ctx.strokeStyle = ok ? "#5adc6e" : "#e6463c"; ctx.lineWidth = 2; ctx.fillRect(ox + x * cs, oy + y * cs, w * cs, h * cs); ctx.strokeRect(ox + x * cs + 1, oy + y * cs + 1, w * cs - 2, h * cs - 2); };
    if (tool === "paint" && paintMode !== "brush") { ctx.strokeStyle = SW[ground] || "#e9c060"; ctx.lineWidth = 3; ctx.strokeRect(ox + hover.x * cs + 1, oy + hover.y * cs + 1, cs - 2, cs - 2); }
    else if (tool === "place" && scatter && tpl && !isSc(tpl)) { const r = (brush - 1) >> 1; ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = "#5adc6e"; ctx.lineWidth = 2; ctx.strokeRect(ox + (hover.x - r) * cs + 1, oy + (hover.y - r) * cs + 1, brush * cs - 2, brush * cs - 2); ctx.restore(); }
    else if (tool === "paint") { const r = (brush - 1) >> 1; ctx.strokeStyle = SW[ground] || "#e9c060"; ctx.lineWidth = 3; ctx.strokeRect(ox + (hover.x - r) * cs + 1, oy + (hover.y - r) * cs + 1, brush * cs - 2, brush * cs - 2); }
    else if (tool === "place" && tpl && isSc(tpl)) { const t = pending(hover.x, hover.y), dn = t.scFace === "s"; box(hover.x, hover.y, 1, 1, G.walkableIn(z.g, hover.x, hover.y));
      for (const [X, Y] of dn ? [[hover.x, hover.y - 1], [hover.x, hover.y + 1]] : [[hover.x - 1, hover.y], [hover.x + 1, hover.y]]) box(X, Y, 1, 1, true); E.ghost?.(t, hover.x, hover.y, ctx, sx, sy, S2); }
    else if (tool === "place" && tpl) { const t = pending(hover.x, hover.y) || { w: 1, h: 1 }; box(hover.x, hover.y, t.w || 1, t.h || 1, G.walkableIn(z.g, hover.x, hover.y)); E.ghost?.(t, hover.x, hover.y, ctx, sx, sy, S2);   /* at its new spot: a plain tree's shape comes from where it stands */ }
    else if (tool === "block") { const o = objAt(hover.x, hover.y); if (o && o.t !== "groundskin") box(o.x, o.y, o.w || 1, o.h || 1, !blocked(z.g, o.x, o.y)); }
    else if (tool === "mobs") { const at = spawnAt(hover.x, hover.y); if (at) box(hover.x, hover.y, 1, 1, false); else { box(hover.x, hover.y, 1, 1, G.walkableIn(z.g, hover.x, hover.y)); E.mobGhost?.(mobT, hover.x, hover.y, ctx, sx, sy, S2); } }
    else if (tool === "move" && drag?.npc) { const X = drag.at.x, Y = drag.at.y; box(X, Y, 1, 1, G.walkableIn(z.g, X, Y)); ctx.save(); ctx.font = `800 ${Math.max(10, Math.round(cs * 0.3))}px Lora, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "bottom"; ctx.fillStyle = "#cfe0ff"; ctx.shadowColor = "#000"; ctx.shadowBlur = 3; ctx.fillText(drag.npc.n.name, ox + (X + 0.5) * cs, oy + Y * cs - 2); ctx.restore(); }
    else if (tool === "move" && hover && !drag && npcAt(hover.x, hover.y)) box(hover.x, hover.y, 1, 1, true);
    else if (tool === "move" && drag?.mob) { const X = drag.at.x, Y = drag.at.y; box(X, Y, 1, 1, G.walkableIn(z.g, X, Y) && !spawnAt(X, Y)); E.mobGhost?.(drag.mob[0], X, Y, ctx, sx, sy, S2); }
    else if (tool === "move" && hover && spawnAt(hover.x, hover.y)) box(hover.x, hover.y, 1, 1, true);
    else if (tool === "erase" && hover && spawnAt(hover.x, hover.y)) box(hover.x, hover.y, 1, 1, false);
    else if (tool === "move" && drag?.o) { const X = drag.at.x - drag.dx, Y = drag.at.y - drag.dy; box(X, Y, drag.o.w || 1, drag.o.h || 1, true); E.ghost?.({ ...drag.o, x: X, y: Y }, X, Y, ctx, sx, sy, S2); }
    else { const o = objAt(hover.x, hover.y); if (o) box(o.x, o.y, o.w || 1, o.h || 1, tool !== "erase"); }
  };
  /* FREE CAMERA: while the editor is open the camera can leave you behind. The page's aimCamera reads api.cam (tiles) instead of you while it is set. */
  let pan = null;
  api.panStart = (e) => { const c = api.cam || E.myTile(); pan = { x: e.clientX, y: e.clientY, cx: c.px, cy: c.py }; };
  api.panMove = (e) => { if (!pan) return false; const k = E.tilePx(), px = pan.cx - (e.clientX - pan.x) / k, py = pan.cy - (e.clientY - pan.y) / k; if (Number.isFinite(px) && Number.isFinite(py)) api.cam = { px: Math.max(0, Math.min(W, px)), py: Math.max(0, Math.min(H, py)) }; return true; };
  api.panEnd = () => { pan = null; };
  const nudge = (dx, dy) => { const c = api.cam || E.myTile(); if (!Number.isFinite(c.px) || !Number.isFinite(c.py)) return; api.cam = { px: Math.max(0, Math.min(W, c.px + dx)), py: Math.max(0, Math.min(H, c.py + dy)) }; };
  /* ---------------------------------------------------------------- the window */
  /* (2026-10-17) the window's
     styles are their own sheet now, mapedit.css, on the shared grammar (--g-* tokens), so it is native in both looks; linked the first time the
     editor opens (lazy: nobody else fetches it). The window waits for it, so it never paints unstyled. Bump ?v= with the sheet. */
  let cssReady = null;
  function css() {
    if (cssReady) return cssReady; const l = document.createElement("link"); l.rel = "stylesheet"; l.id = "meditCss"; l.href = "/assets/css/mapedit.css";
    cssReady = new Promise((r) => { l.onload = r; l.onerror = r; setTimeout(r, 4000); }); document.head.append(l); return cssReady; }
  /* the window's line icons (drawn in currentColor, so each look colours them) */
  const ICON = { paint: '<path d="M4 20c2.6 0 4.6-1.7 4.6-4a2.6 2.6 0 00-4.4-1.9C3.4 15 4 17.5 4 20z"/><path d="M8.2 14.4L19 3.6a1.9 1.9 0 012.7 2.7L10.9 17.1"/>',
    place: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M12 8.5v7M8.5 12h7"/>', erase: '<path d="M4 15.5l9-9 6.5 6.5-6.5 6.5H8z"/><path d="M9.5 10l6.5 6.5M13 19h8"/>',
    move: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>',
    pick: '<path d="M14.5 5.5l4 4M16.5 3.5a2.1 2.1 0 013 0l1 1a2.1 2.1 0 010 3L18 10l-4-4z"/><path d="M14.5 7.5L6 16l-1 3.5 3.5-1L17 10"/>',
    turn: '<path d="M19.5 12a7.5 7.5 0 11-2.6-5.7"/><path d="M19.5 4v4.5H15"/>', mobs: '<path d="M6 10a6 6 0 0012 0V8l2-4-4.5 2a6 6 0 00-7 0L4 4l2 4z"/><path d="M9.5 11h.01M14.5 11h.01M10 14.5h4"/>',
    block: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>', undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>', redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/>',
    grid: '<rect x="3.5" y="3.5" width="17" height="17"/><path d="M3.5 9.2h17M3.5 14.8h17M9.2 3.5v17M14.8 3.5v17"/>', walk: '<rect x="3.5" y="3.5" width="17" height="17"/><path d="M3.5 13L13 3.5M8 20.5L20.5 8M14 20.5l6.5-6.5"/>',
    mirror: '<path d="M12 3v18"/><path d="M8.5 7L3.5 12l5 5zM15.5 7l5 5-5 5z"/>', home: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
    dockl: '<rect x="3.5" y="4.5" width="17" height="15"/><path d="M9.5 4.5v15"/><path d="M5.5 8.5h2M5.5 11h2"/>', dockr: '<rect x="3.5" y="4.5" width="17" height="15"/><path d="M14.5 4.5v15"/><path d="M16.5 8.5h2M16.5 11h2"/>',
    fold: '<path d="M6 12h12"/>', unfold: '<path d="M6 9l6 6 6-6"/>', keys: '<rect x="2.5" y="6" width="19" height="12" rx="1"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7.5 14h9"/>', close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>', more: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="3"/>', none: '<path d="M6 6l12 12M18 6L6 18"/>' };
  const ic = (k) => `<svg class="me-i" viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ""}</svg>`;
  /* the tools: the five everyone needs, then three for finer work; the hover line says what each does and its key */
  const TOOLS = [["paint", "Paint", "1", "Lay ground: click or drag; Box and Fill do an area. Banks form round water by themselves"], ["place", "Place", "2", "Put a thing down: R turns it, M mirrors it, Alt-click copies one from the map"], ["erase", "Erase", "3", "Take a thing or a spawn away; drag a box to clear an area"],
    ["move", "Move", "4", "Drag a thing, a spawn or an NPC to a new square"], ["pick", "Pick", "5", "Click a thing on the map to put more of it down (Alt-click from any tool)"]];
  const TOOLS2 = [["turn", "Turn", "6", "Turn a prop to its next side; Shift-click mirrors"], ["mobs", "Mobs", "7", "Add, take away and copy monster spawns"], ["block", "Block", "8", "Switch a thing between blocking and walk-through"]];
  const HINT = { paint: "Click or drag to paint. Banks form round water by themselves.", place: "Click a square to put it down. Alt-click copies a thing from the map.",
    erase: "Click a thing or a spawn marker to take it away, or drag a box to clear an area. A solid thing's squares open back up.", move: "Drag a thing, a spawn marker or an NPC's blue tag to its new square. NPCs walk there when you save.",
    pick: "Click any thing on the map to put more of it down.", turn: "Click a prop to turn it to its next side; Shift-click mirrors it. Anything else mirrors.",
    mobs: "Click a square to add a spawn, or a marker to take it away. Shift-click a marker to add more of that creature.", block: "Click a thing to switch it between blocking and walk-through. Red squares can't be stood on." };
  /* the textures, grouped by how they walk, with a search */
  let texFind = "";
  const TEX_GROUPS = [[".", "Grass and earth"], [",", "Roads and paths"], ["p", "Floors and paving"]];
  function texGrid() {
    const q = texFind.trim().toLowerCase(), all = Object.entries(G.EDIT_SKINS || {}).filter(([k, S]) => !q || String(S.name).toLowerCase().includes(q) || k.includes(q));
    const sw = ([k, S]) => `<button type="button" class="me-sw me-tex${ground === "skin:" + k ? " on" : ""}" data-a="gr" data-v="skin:${k}" title="${esc(S.name)} (walks like ${S.base === "." ? "grass" : "a path"})" aria-label="${esc(S.name)}">${S.bare ? `<i class="me-dirt"></i>` : `<img src="${ART}gs_${S.art || k}.png?v=2" alt="" loading="lazy">`}</button>`;
    const none = !q || "no texture".includes(q) ? `<button type="button" class="me-sw me-none${ground === "skin:" ? " on" : ""}" data-a="gr" data-v="skin:" title="No texture: paint to take a texture off and show the ground under it" aria-label="No texture">${ic("none")}</button>` : "";
    let first = none;   /* "No texture" leads the first group shown */
    const groups = TEX_GROUPS.map(([b, l]) => { const g = all.filter(([, S]) => (S.base === b) || (b === "p" && !TEX_GROUPS.some(([x]) => x === S.base))); if (!g.length) return ""; const lead = first; first = ""; return `<div><span class="me-sub">${l} · ${g.length}</span><div class="me-sws">${lead}${g.map(sw).join("")}</div></div>`; }).join("");
    return groups || (none ? `<div class="me-sws">${none}</div>` : `<p class="me-empty">No texture by that name.</p>`); }
  /* what changed since the last save, in plain words ("12 tiles, 3 things placed, 1 removed"); a thing taken away and put down again of the same
     kind (a move, a turn) reads as moved */
  function changes() {
    const o = orig || fresh(), L = list, parts = [], pl = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
    const sq = new Set([...Object.keys(o.tiles || {}), ...Object.keys(L.tiles || {}), ...Object.keys(o.skin || {}), ...Object.keys(L.skin || {})]);
    let tiles = 0; for (const k of sq) if ((o.tiles || {})[k] !== (L.tiles || {})[k] || (o.skin || {})[k] !== (L.skin || {})[k]) tiles++;
    const keyOf = (x) => (typeof x === "string" ? x : JSON.stringify(x)), less = (a, b) => { const m = new Map(); for (const x of b || []) m.set(keyOf(x), (m.get(keyOf(x)) || 0) + 1); const out = []; for (const x of a || []) { const k = keyOf(x), c = m.get(k) || 0; if (c) m.set(k, c - 1); else out.push(x); } return out; };
    const kind = (x) => (typeof x === "string" ? x.split("|").pop().split("@")[0] : x.deco ? `deco:${x.deco}` : x.shortcut ? `sc:${x.how}` : x.prop ? `prop:${x.prop}` : x.tpl ? String(x.tpl).split("|").pop().split("@")[0] : x.t);
    const pair = (put, gone) => { const g = gone.map(kind); let moved = 0; for (const p of put) { const i = g.indexOf(kind(p)); if (i >= 0) { g.splice(i, 1); moved++; } } return [put.length - moved, gone.length - moved, moved]; };
    const [placed, removed, moved] = pair([...less(L.add, o.add), ...less(o.del, L.del)], [...less(o.add, L.add), ...less(L.del, o.del)]);
    const asT = (k) => ({ t: String(k).split("@")[0] });
    const [sAdd, sTake, sMove] = pair([...less(L.mobAdd, o.mobAdd), ...less(o.mobDel, L.mobDel).map(asT)], [...less(o.mobAdd, L.mobAdd), ...less(L.mobDel, o.mobDel).map(asT)]);
    const nk = new Set([...Object.keys(o.npcMove || {}), ...Object.keys(L.npcMove || {})]); let npcs = 0; for (const k of nk) if (JSON.stringify((o.npcMove || {})[k]) !== JSON.stringify((L.npcMove || {})[k])) npcs++;
    if (tiles) parts.push(pl(tiles, "tile")); if (placed) parts.push(`${pl(placed, "thing")} placed`); if (removed) parts.push(`${removed} removed`); if (moved) parts.push(`${moved} moved`);
    if (sAdd) parts.push(`${pl(sAdd, "spawn")} added`); if (sTake) parts.push(`${pl(sTake, "spawn")} taken away`); if (sMove) parts.push(`${pl(sMove, "spawn")} moved`); if (npcs) parts.push(`${pl(npcs, "NPC")} moved`);
    return parts.join(", "); }
  const totals = () => `On this map in all: ${Object.keys(list.tiles).length + Object.keys(list.skin || {}).length} tiles painted · ${list.add.length} placed · ${list.del.length} removed${mobSum()}`;
  function saveLine() { const c = changes();
    if (dirty) return ["Unsaved", c || "Nothing different from what's saved", "dirty"];
    return n(list) ? ["Saved", "Everyone sees this map's edits", "saved"] : ["No edits yet", "This map is as its code builds it", ""]; }
  /* the check's line names a square when it can ("Rent Money Randy (20,10) is walled in"): Show me takes the camera there and rings it */
  const probAt = (p) => { const m = String(p).match(/\((\d+),\s?(\d+)\)/) || String(p).match(/\b(\d+),(\d+)\b/); return m ? [+m[1], +m[2]] : null; };
  let flash = null;
  let dock = ls("es_medit_dock") || "l";   /* "l" / "r": against that edge, under the top bar; "free": where the head was dragged to */
  function make() {
    win = document.createElement("section"); win.className = "win k-win"; win.id = "meditWin"; win.setAttribute("aria-label", "Map editor"); win.hidden = true;
    win.innerHTML = `<div class="k-head"><img src="/assets/art/ui/mapedit.png?v=1" alt=""><b id="meTitle">Map editor</b><small class="k-sub" id="meMap"></small><button type="button" class="me-x me-hb" id="meDock"></button><button type="button" class="me-x me-hb" id="meKeys" title="The keys" aria-label="The keys" aria-pressed="false">${ic("keys")}</button><button type="button" class="me-x me-hb" id="meFold"></button><button type="button" class="me-x me-hb" id="meClose" title="Close the editor (Esc)" aria-label="Close the editor">${ic("close")}</button></div><div class="me-tools" id="meTools" role="toolbar" aria-label="Tools"></div><div class="me-body k-paper" id="meBody"></div><div class="me-foot" id="meFoot"></div>`;
    if (folded) win.classList.add("folded");
    win.style.opacity = "0"; css().then(() => { if (win) win.style.opacity = ""; });   /* its sheet first: never an unstyled flash. Opacity, not visibility: the page's winHold (pictures-in curtain) saves and puts back visibility, and put "hidden" back after the sheet had loaded, so the editor never showed */
    (document.querySelector(".game") || document.body).append(win);
    { const head = win.querySelector(".k-head"); let d = null;   /* its own drag, like Watch's: a dragged panel floats where it is put */
      head.addEventListener("pointerdown", (e) => { if (e.button > 0 || e.target.closest("button")) return; e.stopPropagation(); e.preventDefault(); const r = win.getBoundingClientRect(), g = (win.offsetParent || document.body).getBoundingClientRect(); d = { dx: e.clientX - r.left, dy: e.clientY - r.top, g }; try { head.setPointerCapture(e.pointerId); } catch {} });
      head.addEventListener("pointermove", (e) => { if (!d) return; if (dock !== "free") { dock = "free"; ls("es_medit_dock", dock); win.classList.remove("dock-l", "dock-r"); headBtns(); } const r = win.getBoundingClientRect(); Object.assign(win.style, { left: `${Math.max(0, Math.min(d.g.width - r.width, e.clientX - d.g.left - d.dx))}px`, top: `${Math.max(0, Math.min(d.g.height - r.height, e.clientY - d.g.top - d.dy))}px`, right: "auto" }); });
      const end = () => { if (d && dock === "free") { const g = d.g, r = win.getBoundingClientRect(); ls("es_medit_pos", [+((r.left - g.left) / g.width).toFixed(4), +((r.top - g.top) / g.height).toFixed(4)]); } d = null; };   /* remembered, as a share of the game area */
      head.addEventListener("pointerup", end); head.addEventListener("pointercancel", end); }
    $("meClose").addEventListener("click", () => api.close());
    $("meDock").addEventListener("click", () => { dock = dock === "l" ? "r" : "l"; ls("es_medit_dock", dock); placeDock(); });
    $("meFold").addEventListener("click", () => fold()); $("meKeys").addEventListener("click", () => { showKeys = !showKeys; if (folded) fold(); else render(); });
    win.addEventListener("click", onClick); win.addEventListener("input", (e) => { if (e.target.id === "meFind") { filter = e.target.value.toLowerCase(); renderList(); } else if (e.target.id === "meCat") { cat = e.target.value; renderList(); } else if (e.target.id === "meTexFind") { texFind = e.target.value; const el = $("meTex"); if (el) el.innerHTML = texGrid(); } else if (e.target.id === "meMobFind") { mobFind = e.target.value; const el = $("meMobs"); if (el) { el.innerHTML = mobPanel(); fillMobPics(); } } else if (e.target.id === "meSolid") { solid = e.target.checked; render(); } else if (e.target.id === "meScLvl") scLvl = Math.max(1, Math.min(99, +e.target.value | 0 || 1)); else if (e.target.id === "meDensity") { density = Math.max(5, Math.min(100, +e.target.value | 0 || 35)); ls("es_medit_density", density); } else if (e.target.id === "meGrid") { grid = e.target.checked; ls("es_medit_grid", grid); } });
    headBtns();
  }
  /* the head's dock and fold buttons say what a click does next */
  function headBtns() { const d = $("meDock"), f = $("meFold"); if (!d || !f) return; const toR = dock !== "r";
    d.innerHTML = ic(toR ? "dockr" : "dockl"); d.title = toR ? "Dock the panel on the right" : "Dock the panel on the left"; d.setAttribute("aria-label", d.title);
    f.innerHTML = ic(folded ? "unfold" : "fold"); f.title = folded ? "Open the panel out (F)" : "Fold the panel up to its tools (F)"; f.setAttribute("aria-label", f.title); $("meKeys")?.setAttribute("aria-pressed", String(showKeys)); }
  function placeDock() { if (!win) return; win.classList.toggle("dock-l", dock === "l"); win.classList.toggle("dock-r", dock === "r");
    if (dock === "free") placeSaved(); else for (const k of ["left", "top", "right"]) win.style.removeProperty(k); headBtns(); }
  function fold() { folded = !folded; ls("es_medit_min", folded); win.classList.toggle("folded", folded); headBtns(); if (!folded) render(); }
  function placeSaved() { const p = ls("es_medit_pos"); if (!Array.isArray(p)) return; const g = (win.offsetParent || document.body).getBoundingClientRect(), r = win.getBoundingClientRect();
    Object.assign(win.style, { left: `${Math.max(0, Math.min(g.width - r.width, p[0] * g.width))}px`, top: `${Math.max(0, Math.min(g.height - 40, p[1] * g.height))}px` }); }
  function onClick(e) {
    const b = e.target.closest("button[data-a]"); if (!b) return; const a = b.dataset.a;
    { const dd = b.closest("details.me-more"); if (dd) dd.open = false; }   /* the More menu closes on its choice */
    if (a === "tool") { tool = b.dataset.v; render(); }
    else if (a === "gr") { ground = b.dataset.v; tool = "paint"; render(); }
    else if (a === "brush") { brush = +b.dataset.v; render(); }
    else if (a === "pmode") { paintMode = b.dataset.v; ls("es_medit_pmode", paintMode); render(); }
    else if (a === "scatter") { scatter = !scatter; if (scatter && brush < 3) brush = 5; render(); }
    else if (a === "walk") { walkView = !walkView; render(); }
    else if (a === "grid") { grid = !grid; ls("es_medit_grid", grid); render(); }
    else if (a === "show") { const x = +b.dataset.x, y = +b.dataset.y; api.cam = { px: x + 0.5, py: y + 0.5 }; flash = { x, y, at: performance.now() }; render(); }   /* the check's Show me */
    else if (a === "home") { api.cam = null; render(); }
    else if (a === "draft") { if (b.dataset.v === "use" && draftOffer) { undo.push(JSON.stringify(list)); list = draftOffer.list; dirty = true; preview(); } else dropDraft(); draftOffer = null; render(); }
    else if (a === "dlook") { deepLook = b.dataset.v; render(); }
    else if (a === "tpl") { if (tpl !== b.dataset.v) { face = String(b.dataset.v).startsWith("sc:") ? "e" : "s"; flip = null; dv = null; deepLook = "auto"; } tpl = b.dataset.v; const t = tpls.find((q) => q.key === tpl); solid = t ? t.solid : true; tool = "place"; if (t?.isDeco) E.decoLoad?.(t.area); render(); }
    else if (a === "dv") { dv = +b.dataset.v < 0 ? null : +b.dataset.v; render(); }   /* a ground detail's or plant's variant: one of them, or any */
    else if (a === "cat") { cat = b.dataset.v; renderList(); }
    else if (a === "mob") { mobT = b.dataset.v; ls("es_medit_mob", mobT); tool = "mobs"; render(); }
    else if (a === "turn") turnPending(); else if (a === "mirror") mirrorPending();
    else if (a === "undo") doUndo(); else if (a === "redo") doRedo();
    else if (a === "save") { saving = Date.now(); send({ t: "medit", op: "save", edits: list }); b.disabled = true; b.textContent = "Saving…";
      setTimeout(() => { if (saving && Date.now() - saving >= 6000) { saving = 0; render(); } }, 6100); }   /* no answer (refused, or the server is away): the button comes back */
    else if (a === "discard") { if (dirty) return void sure("Discard changes?", "Throw away the changes you haven't saved?", "Discard").then((ok) => { if (ok) { dirty = false; onClick({ target: b }); } }); list = orig ? copy(orig) : fresh(); undo = []; redo = []; dirty = false; dropDraft(); if (orig) G.LIVE_EDITS.set(key, orig); else G.LIVE_EDITS.delete(key); rebuild(); probs = G.mapEditCheck(key, { g: E.Z().g, objs: E.Z().objs }); render(); }
    else if (a === "clear") sure("Clear this map?", "Take EVERY saved edit off this map, for everyone? It goes back to how its code builds it.", "Clear it").then((ok) => { if (ok) send({ t: "medit", op: "clear" }); });
    else if (a === "copy") { const txt = JSON.stringify({ map: key, edits: list }); navigator.clipboard?.writeText(txt).then(() => say("Copied this map's edits.", "good"), () => globalThis.osPrompt ? osPrompt({ title: "Copy this", text: "Your browser blocked the clipboard: copy it from the box.", value: txt, max: txt.length + 1, ok: "Done" }) : prompt("Copy this:", txt)); }   /* the browser's prompt only without the kit */
  }
  /* R: the next side of a new prop (a thing with one drawing has no sides, so R mirrors it); M: mirror */
  function turnPending() { if (isSc(tpl)) face = face === "s" ? "e" : "s"; else if (isProp(tpl)) face = FACES[(FACES.indexOf(face) + 1) % 4]; else return mirrorPending(); render(); }
  function mirrorPending() { flip = !(flip ?? (tpl && !isProp(tpl) ? curFlip(tpls.find((q) => q.key === tpl)?.o || {}) : false)); render(); }
  function doUndo() { if (!undo.length) return; redo.push(JSON.stringify(list)); list = JSON.parse(undo.pop()); dirty = true; preview(); keepDraft(); }
  function doRedo() { if (!redo.length) return; undo.push(JSON.stringify(list)); list = JSON.parse(redo.pop()); dirty = true; preview(); keepDraft(); }
  const n = (l) => Object.keys(l.tiles).length + Object.keys(l.skin || {}).length + l.add.length + l.del.length + (l.mobAdd?.length || 0) + (l.mobDel?.length || 0) + Object.keys(l.npcMove || {}).length;
  function mobSum() { const a = list.mobAdd?.length || 0, d = list.mobDel?.length || 0, m = Object.keys(list.npcMove || {}).length;
    return (a || d ? ` · ${a ? `${a} spawn${a > 1 ? "s" : ""} added` : ""}${a && d ? ", " : ""}${d ? `${d} spawn${d > 1 ? "s" : ""} taken away` : ""}` : "") + (m ? ` · ${m} NPC${m > 1 ? "s" : ""} moved` : ""); }
  /* ---------------------------------------------------------------- MONSTER SPAWNS
     A spawn is a creature's HOME square: it stands up there and wanders near it. The map's own spawns come from its code; the edit list takes
     some away (mobDel, "type@x,y") and adds its own (mobAdd). Bosses, event and dungeon creatures have their own machinery and aren't offered. */
  const mobOk = (t) => G.mobEditOk ? G.mobEditOk(t) : (() => { const M = G.MOBS[t]; return !!M && !M.boss && !M.event && !M.held && !M.bag && !M.head; })();   /* (2026-10-23) the rules say (bosses too now) */
  const spawns = () => G.mobsWith(G.sceneDef(key)?.mobs, G.mapEditsOf(key));   /* as the preview stands (LIVE_EDITS holds the draft) */
  const spawnAt = (x, y) => spawns().find((m) => m[1] === x && m[2] === y);
  /* (2026-10-12) taking a spawn away and putting one down, shared by Mobs, Erase and Move */
  function takeSpawn(m) { const i = (list.mobAdd || []).findIndex((a) => a.t === m[0] && a.x === m[1] && a.y === m[2]);
    if (i >= 0) list.mobAdd.splice(i, 1); else (list.mobDel ||= []).push(G.mobKeyOf(m));
    if (!list.mobAdd?.length) delete list.mobAdd; if (!list.mobDel?.length) delete list.mobDel; }
  /* (2026-10-23) a spawn put on a square nobody can stand on PERCHES there (it never wanders, the Tear's geese's rule): only a bow or a spell reaches
     it. A moved spawn names where it came from (from), so it keeps its own settings: a boss its respawn, a perched one its perch */
  function putSpawn(t, x, y, was) { const k = `${t}@${x},${y}`, d = (list.mobDel || []).indexOf(k);
    if (d >= 0) { list.mobDel.splice(d, 1); if (!list.mobDel.length) delete list.mobDel; return; }
    const from = was ? (was[4] || G.mobKeyOf(was)) : null, perch = !G.walkableIn(E.Z().g, x, y);
    (list.mobAdd ||= []).push({ t, x, y, ...(from ? { from } : {}), ...(perch ? { perch: true } : {}) }); }
  /* a creature wanders off its spawn square: clicking the creature itself finds its spawn (the nearest one of its kind) */
  function spawnOfCreature(x, y) { const c = (E.Z().mobs || []).find((m) => !m.dead && Math.round(m.x) === x && Math.round(m.y) === y); if (!c) return null;
    let best = null, bd = 1e9; for (const m of spawns()) if (m[0] === c.t) { const d = Math.max(Math.abs(m[1] - x), Math.abs(m[2] - y)); if (d < bd) { bd = d; best = m; } } return bd <= 10 ? best : null; }
  const spawnTools = new Set(["mobs", "erase", "move"]);
  /* (2026-10-12) NPCs, numbered as the server numbers them: di is the place in the map's code
     list, the live ones are the same list less the Long Night's when it's off. Move drags one by its marker (its home) or by the NPC itself. */
  const npcHomes = () => G.npcsWith(G.sceneDef(key)?.npcs, G.mapEditsOf(key)).map((n, di) => ({ n, di })).filter(({ n }) => !n.event || G.hwOn?.());
  function npcAt(x, y) { const H = npcHomes(), h = H.find(({ n }) => n.x === x && n.y === y); if (h) return h;
    const live = (E.Z().npcs || []).find((q) => Math.round(q.x) === x && Math.round(q.y) === y); if (!live) return null; const i = +String(live.id).split("n").pop(); return H[i] || null; }
  function mobClick(tx, ty, e) {
    const at = spawnAt(tx, ty);
    if (at && e?.shiftKey) { mobT = at[0]; ls("es_medit_mob", mobT); render(); return; }   /* shift-click: take that creature as the one to put down */
    if (at) { change(() => takeSpawn(at)); return; }
    if (!mobT || !mobOk(mobT)) { say("Choose a creature to put down first.", "bad"); return; }
    /* (2026-10-23) any square: off the walkable ground it perches (putSpawn) */
    if (tx < 1 || ty < 1 || tx >= W - 1 || ty >= H - 1) { say("Not on the map's edge.", "bad"); return; }
    if ((list.mobAdd?.length || 0) >= (G.MOB_EDIT_CAP || 160)) { say("That's as many new spawns as one map takes.", "bad"); return; }
    change(() => putSpawn(mobT, tx, ty));
  }
  const mobPic = (t) => E.mobPic?.(t) || "";
  function mobPanel() {
    const q = mobFind.trim().toLowerCase(), all = Object.entries(G.MOBS).filter(([t, M]) => mobOk(t) && (!q || String(M.name).toLowerCase().includes(q) || t.includes(q)));
    const BANDS = [[1, 10], [11, 25], [26, 45], [46, 65], [66, 85], [86, 9999]], here = new Set(spawns().map((m) => m[0]));
    const card = ([t, M]) => { const u = mobPic(t); return `<button type="button" data-a="mob" data-v="${esc(t)}" class="me-ic${mobT === t ? " on" : ""}" title="${esc(M.name)} · level ${M.lvl}${M.aggro ? " · attacks on sight" : ""}"><img alt="" data-mob="${esc(t)}"${u ? ` src="${u}"` : ""}><span>${esc(M.name)}</span><small class="me-lv">${M.lvl}</small></button>`; };
    const onMap = all.filter(([t]) => here.has(t)).sort((a, b) => a[1].lvl - b[1].lvl);
    let html = onMap.length && !q ? `<div class="me-sub">On this map</div>${onMap.map(card).join("")}` : "";
    for (const [lo, hi] of BANDS) { const l = all.filter(([, M]) => (M.lvl || 1) >= lo && (M.lvl || 1) <= hi).sort((a, b) => a[1].lvl - b[1].lvl || String(a[1].name).localeCompare(String(b[1].name))); if (l.length) html += `<div class="me-sub">Level ${lo}${hi < 9999 ? `–${hi}` : "+"}</div>${l.map(card).join("")}`; }
    return html || `<p class="me-help">No creature by that name.</p>`;
  }
  function fillMobPics() { for (const im of $("meMobs")?.querySelectorAll("img[data-mob]:not([src])") || []) { const t = im.dataset.mob, go = (k) => { if (!im.isConnected) return; const u = mobPic(t); if (u) im.src = u; else if (k < 30) setTimeout(() => go(k + 1), Math.min(3000, 700 + k * 300)); }; go(0); } }
  function render() {
    if (!win || win.hidden) return; const def = G.sceneDef(key);
    { const m = $("meMap"); m.textContent = def?.name || key; m.title = `Editing ${def?.name || key}`; }
    const keep = $("meList")?.scrollTop || 0, keepMob = $("meMobs")?.scrollTop || 0, keepTex = $("meTex")?.scrollTop || 0;   /* the palette keeps its place across a redraw (it used to jump back to the top after every placement) */
    const focusId = win.contains(document.activeElement) && document.activeElement.id, caret = focusId && document.activeElement.selectionStart;   /* typing in a search survives a redraw */
    /* THE TOOLS: five big, three small; the key in the corner, what it does on hover */
    const tb = ([v, l, k, tip]) => `<button type="button" class="me-tool" data-a="tool" data-v="${v}" aria-pressed="${tool === v}" title="${l} (${k}): ${esc(tip)}">${ic(v)}<span>${l}</span><kbd>${k}</kbd></button>`;
    $("meTools").innerHTML = `<div class="me-t5">${TOOLS.map(tb).join("")}</div><div class="me-t3">${TOOLS2.map(tb).join("")}</div>`;
    /* THE BODY: the chosen tool's options and nothing else */
    const keysHtml = showKeys ? `<dl class="me-keys">${[[["1", "8"], "the tools"], [["R"], "turn what you place"], [["M"], "mirror it"], [["[", "]"], "brush size"], [["B"], "blocked squares"], [["G"], "grid"], [["F"], "fold the panel"],
      [["Alt"], "+ click: pick from any tool"], [["Ctrl", "Z"], "undo (Ctrl+Y redo)"], [["W", "A", "S", "D"], "pan (Shift: further); right- or middle-drag too"], [["C"], "camera back to you"], [["Esc"], "close"]]
      .map(([ks, l]) => `<dt>${ks.map((k) => `<kbd>${k}</kbd>`).join(ks[0] === "1" ? "–" : "")}</dt><dd>${l}</dd>`).join("")}</dl>` : "";
    const draftHtml = draftOffer ? `<div class="me-draft">An unsaved draft of this map from ${esc(new Date(draftOffer.at).toLocaleString())}.<div class="me-line"><button type="button" class="me-link" data-a="draft" data-v="use">Bring it back</button><button type="button" class="me-link bad" data-a="draft" data-v="drop">Throw it away</button></div></div>` : "";
    let body = "";
    if (tool === "paint") {
      const gName = ground === "skin:" ? "No texture" : ground.startsWith("skin:") ? G.EDIT_SKINS?.[ground.slice(5)]?.name || ground.slice(5) : (G.EDIT_GROUND.find(([c]) => c === ground)?.[1] || ground);
      body = `<div class="me-sec"><span class="g-eb">Brush</span><div class="me-line me-brush"><div class="k-seg">${[["brush", "Brush", "Click or drag"], ["box", "Box", "Drag a rectangle"], ["fill", "Fill", "Fill a joined patch of the same ground"]].map(([v, l, t]) => `<button type="button" data-a="pmode" data-v="${v}" aria-pressed="${paintMode === v}" title="${t}">${l}</button>`).join("")}</div>
        ${paintMode === "brush" ? `<div class="g-presets" title="Brush size ([ and ])">${[1, 3, 5, 7].map((s) => `<button type="button" data-a="brush" data-v="${s}" aria-pressed="${brush === s}" title="${s}×${s} squares">${s}</button>`).join("")}</div>` : ""}</div></div>
        <div class="me-sec"><span class="g-eb">Ground <small title="What a click paints">${esc(gName)}</small></span><div class="me-sws">${G.EDIT_GROUND.map(([c, l]) => `<button type="button" class="me-sw${ground === c ? " on" : ""}" data-a="gr" data-v="${esc(c)}" title="${esc(l)}" aria-label="${esc(l)}" style="--sw:${SW[c]}"></button>`).join("")}</div></div>
        <div class="me-sec me-grow"><span class="g-eb">Textures <small>${Object.keys(G.EDIT_SKINS || {}).length}</small></span><label class="g-search"><input type="search" id="meTexFind" placeholder="Find a texture…" value="${esc(texFind)}" autocomplete="off" aria-label="Find a texture"></label><div class="me-tex" id="meTex">${texGrid()}</div></div>`;
    } else if (tool === "place") {
      const opts = CATS.map(([c, l]) => { const k = c === "all" ? tpls.length : tpls.filter((t) => t.cat === c).length; return k ? `<option value="${c}"${cat === c ? " selected" : ""}>${esc(l)} (${k})</option>` : ""; }).join("");
      body = `${pickCard()}<div class="me-sec me-grow"><div class="me-findrow"><label class="g-search"><input type="search" id="meFind" placeholder="Find a thing on any map…" value="${esc(filter)}" autocomplete="off" aria-label="Find a thing"></label><select id="meCat" class="me-cat" aria-label="Which kind" title="Which kind of thing">${opts}</select></div><div class="me-list" id="meList"></div></div>`;
    } else if (tool === "mobs") {
      body = `<div class="me-sec me-grow"><label class="g-search"><input type="search" id="meMobFind" placeholder="Find a creature…" value="${esc(mobFind)}" autocomplete="off" aria-label="Find a creature"></label><div class="me-list me-mobs" id="meMobs">${mobPanel()}</div></div>`;
    }
    $("meBody").innerHTML = `${keysHtml}${draftHtml}${tool === "paint" || tool === "place" ? "" : `<p class="me-hint">${HINT[tool]}</p>`}${body}`;   /* paint and place show their options; the others a line on what a click does */
    /* THE FOOT: undo / redo / grid / blocked / mirror, the square under the mouse, the check, Save */
    const ib = (a, icon, t, on, off) => `<button type="button" class="me-ib" data-a="${a}" title="${t}" aria-label="${t}"${on == null ? "" : ` aria-pressed="${!!on}"`}${off ? " disabled" : ""}>${ic(icon)}</button>`;
    const mir = flip ?? false, canMirror = tool === "place" && !!tpl && !isSc(tpl);
    const [st, line, cls] = saveLine();
    const probHtml = probs.length ? `<details class="me-check"${probs.length <= 2 ? " open" : ""}><summary title="What the check found: a way in, an exit, a door or an NPC nobody can reach">${probs.length} thing${probs.length > 1 ? "s" : ""} to check</summary><ul>${probs.map((p) => { const at = probAt(p); return `<li><span>${esc(p)}</span>${at ? `<button type="button" class="me-link" data-a="show" data-x="${at[0]}" data-y="${at[1]}" title="Take the camera to ${at[0]},${at[1]}">Show me</button>` : ""}</li>`; }).join("")}</ul></details>` : "";
    $("meFoot").innerHTML = `<div class="me-aux" role="toolbar" aria-label="Edit and view">${ib("undo", "undo", "Undo (Ctrl+Z)", null, !undo.length)}${ib("redo", "redo", "Redo (Ctrl+Y)", null, !redo.length)}<i class="me-gap"></i>${ib("grid", "grid", "Grid (G)", grid)}${ib("walk", "walk", "Show the squares nobody can stand on (B)", walkView)}${ib("mirror", "mirror", canMirror ? "Mirror the thing you're placing (M)" : "Mirror: choose a thing to place first (M)", canMirror && mir, !canMirror)}<i class="me-push"></i>${probs.length ? "" : `<span class="me-ok" title="The check is clear: every way in and out of the map can still be walked to"><span>Check clear</span></span>`}${api.cam ? `<button type="button" class="me-ib me-home" data-a="home" title="Camera back to you (C)" aria-label="Camera back to you">${ic("home")}</button>` : ""}<details class="me-more"><summary class="me-ib" title="More: copy or clear this map's edits" aria-label="More">${ic("more")}</summary><div class="me-menu"><button type="button" data-a="copy" ${n(list) ? "" : "disabled"} title="Copy this map's edit list, as JSON">Copy the edit list</button><button type="button" class="bad" data-a="clear" ${orig ? "" : "disabled"} title="Take every saved edit off this map, for everyone">Clear saved edits…</button></div></details></div>
      <div class="me-where" id="meWhere">—</div>${probHtml}
      <div class="me-save"><div class="me-sumw" title="${esc(totals())}"><b class="me-state ${cls}">${st}</b><span class="me-sum">${esc(line)}</span></div><div class="me-btns"><button type="button" class="k-btn sec" data-a="discard" ${dirty ? "" : "disabled"} title="Throw away what you haven't saved">Discard</button><button type="button" class="k-btn" data-a="save" ${dirty && !saving ? "" : "disabled"} title="Save this map's edits: everyone standing in it sees them at once">${saving ? "Saving…" : "Save for everyone"}</button></div></div>`;
    if (tool === "place") { renderList(); const el = $("meList"); if (el) { el.scrollTop = keep; fillShown(); } }
    if (tool === "mobs") { const el = $("meMobs"); if (el) { el.scrollTop = keepMob; fillMobPics(); } }
    if (tool === "paint") { const el = $("meTex"); if (el) el.scrollTop = keepTex; }
    if (focusId && $(focusId)) { const f = $(focusId); f.focus(); try { if (caret != null) f.setSelectionRange(caret, caret); } catch { /* not a text field */ } }
    headBtns(); renderHover();
  }
  /* a thing's picture as an image URL, kept once its art has loaded (until then the cut from the map is shown, and asked for again next time) */
  const pics = new Map();
  function picOf(t) { const c = pics.get(t.key); if (c) return c; if (!E.thumb) return ""; let url = ""; try { const cv = E.thumb(t.o, 40); if (cv.art || !t.o.xmap) url = cv.toDataURL(); if (cv.art) pics.set(t.key, url); } catch { /* a map cut can fail on a tainted canvas: no picture */ } return url; }
  const picTag = (t, side = "s", mir = false) => { if (t.isSc) return `<img src="${ART}${t.o.art}.png" alt=""${side === "s" ? ` style="transform:rotate(90deg)"` : ""}>`; if (t.isProp) return `<img src="${ART}o_yp_${t.prop}_${side}.png" alt=""${mir ? ` style="transform:scaleX(-1)"` : ""}>`; const u = picOf(t); return u ? `<img src="${u}" alt=""${mir ? ` style="transform:scaleX(-1)"` : ""}>` : `<img alt="">`; };
  /* SCATTER, under the chosen thing: on, it sprinkles the thing over the brush's area */
  const scatterRow = () => `<div class="me-line me-pick-sc"><button type="button" class="me-tog" data-a="scatter" aria-pressed="${scatter}" title="Put the thing down on a share of the open squares in the brush, by chance: woods, rock fields, flowerbeds">Scatter</button>${scatter ? `<div class="g-presets" title="Area ([ and ])">${[3, 5, 7, 9].map((s) => `<button type="button" data-a="brush" data-v="${s}" aria-pressed="${brush === s}" title="${s}×${s} squares">${s}</button>`).join("")}</div><label class="me-check-l" title="How many of the open squares get one">Density <input type="number" class="me-num" id="meDensity" min="5" max="100" step="5" value="${density}">%</label>` : `<small>sprinkle it over an area</small>`}</div>`;
  function pickCard() { const t = tpls.find((q) => q.key === tpl); if (!t) return `<p class="me-empty">Choose a thing below to put down.</p>`; const sz = t.isProp ? G.propSize(t.prop, face) : t, mir = flip ?? false;
    if (t.isDeco) { const D = DECO()[t.deco], vb = (v, l, on) => `<button type="button" class="me-tog" data-a="dv" data-v="${v}" aria-pressed="${on}" title="${l}" style="padding:2px;min-width:0">${v < 0 ? `<span style="padding:0 6px">Any</span>` : decoPic(t.deco, v, 24)}</button>`;
      return `<div class="me-pick">${decoPic(t.deco, dv ?? 0)}<div style="min-width:0"><b title="${esc(t.label)}">${esc(t.label)}</b><small>${esc(G.DECO_AREAS?.[D.area] || D.area)} · ${D.kind === "plant" ? "walk-through plant: people stand in it" : "ground detail: drawn into the ground"} · never blocks walking${mir ? " · mirrored" : ""}</small>
        <div class="me-line" style="flex-wrap:wrap;gap:3px" title="Which one a click puts down (Scatter always mixes them)">${vb(-1, "Any of them, at random", dv == null)}${Array.from({ length: D.n }, (_, v) => vb(v, `Number ${v + 1}`, dv === v)).join("")}</div></div>${scatterRow()}</div>`; }
    if (t.isSc) return `<div class="me-pick">${picTag(t, face === "s" ? "s" : "e")}<div style="min-width:0"><b>${esc(t.label)}</b><small>Crosses ${face === "s" ? "north–south" : "east–west"}; stand either side</small>
      <div class="me-line"><label class="me-check-l" title="The Agility level it asks for">Agility <input type="number" class="me-num" id="meScLvl" min="1" max="99" value="${scLvl}"></label><button type="button" class="me-tog" data-a="turn" title="Turn it (R)">${ic("turn")}Turn <kbd>R</kbd></button></div></div></div>`;
    if (t.isDeepT) { const own = G.DEEP_ART?.has(G.deepBaseArt(t.base)), L = G.DEEP_LOOKS[t.dskill] || {}, lb = (v, l) => `<button type="button" class="me-tog" data-a="dlook" data-v="${v}" aria-pressed="${deepLook === v}">${esc(l)}</button>`;
      return `<div class="me-pick">${picTag(t, face, mir)}<div style="min-width:0"><b title="${esc(t.label)}">${esc(t.label)}</b><small>Concentrated: slow, steady, one click for a long session · same ${esc(G.SKILLS?.[t.dskill]?.name || t.dskill)} level and drops as the ordinary one</small>
        ${own ? "" : `<div class="me-line" style="flex-wrap:wrap;gap:3px" title="Which picture it is drawn as (this one has no big picture of its own yet)">${lb("auto", `Auto (${L[G.deepAutoLook(t.base)]?.[0] || "Plain"})`)}${Object.entries(L).map(([k, [l]]) => lb(k, l)).join("")}</div>`}
        <div class="me-line"><label class="me-check-l" title="Whether people can walk through it"><input type="checkbox" id="meSolid" ${solid ? "checked" : ""}> Blocks walking</label></div></div>${scatterRow()}</div>`; }
    return `<div class="me-pick">${picTag(t, face, mir)}<div style="min-width:0"><b title="${esc(t.label)}">${esc(t.label)}</b><small>${sz.w}×${sz.h}${t.isProp ? ` · ${FACE_NAME[face]}` : ""}${mir ? " · mirrored" : ""}${t.isProp ? "" : t.here ? ` · ${t.here} on this map` : ""}</small>
      <div class="me-line">${t.isProp ? `<button type="button" class="me-tog" data-a="turn" title="Turn it to its next side (R)">${ic("turn")}Turn <kbd>R</kbd></button>` : ""}<label class="me-check-l" title="Whether people can walk through it"><input type="checkbox" id="meSolid" ${solid ? "checked" : ""}> Blocks walking</label></div></div>${scatterRow()}</div>`; }
  let seen = null;
  function renderList() {
    const el = $("meList"); if (!el) return; const q = filter;
    const cell = (t) => `<button type="button" data-a="tpl" data-v="${esc(t.key)}" class="me-ic${tpl === t.key ? " on" : ""}" title="${esc(t.label)}${t.isDeco ? ` (${G.DECO_AREAS?.[t.area] || t.area}: ${DECO()[t.deco]?.n} versions, never blocks walking)` : t.isProp ? " (new: turns to four sides)" : t.isSc ? " (choose it, then set the Agility level it asks for)" : ` · ${t.here ? `${t.here} on this map` : "from " + [...(t.maps || [])].slice(0, 3).join(", ")}`}">${t.isDeco ? decoPic(t.deco) : t.isProp || t.isSc ? picTag(t) : `<img data-pk="${esc(t.key)}" alt="">`}<span>${esc(t.label)}</span>${t.cat === "res" ? `<small class="me-lv" title="${esc(t.skill || "")} ${t.lvl}">${t.lvl}</small>` : ""}</button>`;
    const hit = tpls.filter((t) => (!q || t.label.toLowerCase().includes(q) || t.t.toLowerCase().includes(q)) && (cat === "all" || q || t.cat === cat));
    const tiers = (g) => { const by = new Map(); for (const t of g) { const n = Math.min(9, Math.floor((t.lvl || 1) / 10)); (by.get(n) || by.set(n, []).get(n)).push(t); }
      const so = (t) => { const i = SKILL_ORDER.indexOf(t.skill); return i < 0 ? 9 : i; };
      return [...by.keys()].sort((a, b) => a - b).map((n) => `<b class="me-sub">Tier ${n + 1} · levels ${n ? n * 10 : 1}–${n * 10 + 9}</b>${by.get(n).sort((a, b) => so(a) - so(b) || a.lvl - b.lvl || a.label.localeCompare(b.label)).map(cell).join("")}`).join(""); };
    /* ground details and plants by area, this map's own area first */
    const byArea = (g) => { const here = G.decoAreaOf?.(key), order = Object.keys(G.DECO_AREAS || {}).sort((a, b) => (b === here) - (a === here));
      return order.map((A) => { const a = g.filter((t) => t.area === A); return a.length ? `<b class="me-sub">${esc(G.DECO_AREAS[A])}${A === here ? " · this map" : ""}</b>${a.map(cell).join("")}` : ""; }).join(""); };
    /* recently used first (within the kind chosen), then each kind under its own heading */
    const rec = q ? [] : recent.map((k) => tpls.find((t) => t.key === k)).filter((t) => t && (cat === "all" || t.cat === cat));
    el.innerHTML = (rec.length ? `<b class="me-sec-h">Recently used</b>${rec.map(cell).join("")}` : "")
      + (CATS.slice(1).map(([c, l]) => { const g = hit.filter((t) => t.cat === c); return g.length ? `<b class="me-sec-h">${esc(l)} <small>${g.length}</small></b>${c === "res" ? tiers(g) : c === "gdet" || c === "wplant" ? byArea(g) : g.map(cell).join("")}` : ""; }).join("") || `<p class="me-empty" style="grid-column:1/-1">Nothing by that name.</p>`);
    /* a picture is made only when its square scrolls into view: all of them at once would fetch every map's art */
    if (!seen || seen !== el) { seen = el; el.addEventListener("scroll", () => { clearTimeout(fillShown.t); fillShown.t = setTimeout(fillShown, 60); }, { passive: true }); }
    fillShown();
  }
  /* by hand rather than an IntersectionObserver, which some embedded browsers never fire: whatever is within the list's view (and a row past it) */
  function fillShown() { const el = $("meList"); if (!el) return; const r0 = el.getBoundingClientRect().top, h = el.clientHeight;
    for (const im of el.querySelectorAll("img[data-pk]:not([data-asked])")) { const y = im.getBoundingClientRect().top - r0; if (y >= -60 && y <= h + 120) { im.dataset.asked = "1"; fillPic(im, 0); } } }
  /* a thing the game draws in code (wheat, a rock with no picture of its own) shows its item's icon after a few seconds, until art turns up */
  const itemPic = (o) => (o.t === "wheat" ? "wheat" : (o.t === "rock" || o.t === "vein") && o.ore ? o.ore : null);
  function fillPic(im, tries) { if (!im.isConnected) return; const t = tpls.find((q) => q.key === im.dataset.pk); if (!t) return; const u = picOf(t); if (u) im.src = u;
    else if (tries >= 6 && !im.getAttribute("src") && itemPic(t.o)) im.src = `${ART}items/${itemPic(t.o)}.png?v=35`; if (!pics.has(t.key) && tries < 30) setTimeout(() => fillPic(im, tries + 1), Math.min(3000, 700 + tries * 300)); }   /* a fresh tab fetches twenty-odd maps' art for one list: keep asking for about a minute */
  function renderHover() { const el = $("meWhere"); if (!el) return; if (!hover) { el.textContent = "Point at a square to see what's there"; return; } const z = E.Z(), c = z.g?.[hover.y]?.[hover.x], o = objAt(hover.x, hover.y), sk = z.objs?.find((q) => q.t === "groundskin")?.cells?.[`${hover.x},${hover.y}`]; el.textContent = `${hover.x}, ${hover.y} · ${sk ? `${G.EDIT_SKINS[sk]?.name || sk} on ` : ""}${({ ".": "grass", ",": "road", p: "paving", P: "paving (blocked)", "~": "water", b: "bank", s: "sand", i: "ice", "#": "wall", e: "exit", v: "void" })[c] || c || "—"}${o ? ` · ${o.name || o.t}` : ""}${(() => { const m = spawnAt(hover.x, hover.y); if (m) return ` · spawn: ${G.MOBS[m[0]]?.name || m[0]} (level ${G.MOBS[m[0]]?.lvl ?? "?"})`; const np = tool === "move" && npcAt(hover.x, hover.y); if (np) return ` · NPC: ${np.n.name}`; const c = spawnTools.has(tool) && spawnOfCreature(hover.x, hover.y); return c ? ` · ${G.MOBS[c[0]]?.name || c[0]} from the spawn at ${c[1]},${c[2]}` : ""; })()}`; }
  /* the palette: one entry per kind of thing on the map as built, plus every distinct sign, rock ore and fishing spot, so each can be copied */
  /* a short name for the list: a thing's own name when it is a name ("Bank chest"), its kind when the name is an examine line ("A barrel. Something sloshes.") */
  const niceName = (o, sub) => { const n = String(o.name || ""), kind = o.t.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
    if (o.t === "sign") return `Sign: ${n.length > 28 ? n.slice(0, 28) + "…" : n || "blank"}`;
    const base = n && n.length <= 26 && !/[.!?:]/.test(n) ? n : kind, sw = String(sub || "").toLowerCase().split(/\s+/)[0];   /* "Emerald rock (Emerald ore)" says it twice: a name that already has the first word of the thing is left as it is */
    return sub && !base.toLowerCase().includes(sw) ? `${base} (${sub})` : base; };
  /* (2026-10-11) */
  /* The palette's categories: [key, label] pairs, and which prop types fall in which. The game's real tables are long; these are INVENTED EXAMPLES. */
  const CATS = [["all", "All"], ["gdet", "Ground details"], ["wplant", "Walk-through plants"], ["nature", "Trees & plants"], ["res", "Resources"], ["furn", "Furniture & clutter"], ["fence", "Fences & walls"], ["light", "Lights & signs"], ["station", "Stations & services"], ["door", "Doors & travel"], ["other", "Everything else"]];
  const CAT_OF = {}; for (const [c, l] of Object.entries({
    nature: "tree bush palm willow",
    res: "rock vein spot",
    furn: "barrel crate bench table",
    fence: "fenceH fenceV railH railV",
    light: "lamppost sign banner",
    station: "anvil furnace counter",
    door: "house walldoor gate boat",
  })) for (const t of l.split(" ")) CAT_OF[t] = c;
  const catOf = (t) => CAT_OF[t] || (/door|gate|boat|ladder|arch|vortex/i.test(t) ? "door" : /^altar|board$|stall$/i.test(t) ? "station" : /sign|lamp|torch|banner|brazier|candle/i.test(t) ? "light"
    : /fence|rail|rope|cage|wall|post|pillar|column/i.test(t) ? "fence" : /tree|bush|pine|palm|ash$|wood|plant|flower|willow/i.test(t) ? "nature" : /grave|skel|bone|skull|crypt|coffin|sarcoph|gargoyle/i.test(t) ? "spooky" : "other");
  /* (2026-10-11) a node's skill and level: its own req, a lockbox's lvl, a mushroom's Fungiculture rung */
  const SKILL_OF_T = { rock: "mining", vein: "mining", stormcrystal: "mining", spot: "fishing", shroom: "fungiculture", lockbox: "thieving", olive: "harvesting", vine: "harvesting", wheat: "harvesting", hive: "harvesting", plot: "harvesting", fbed: "fungiculture" };
  const skillOf = (o) => o.req?.skill || (o.log ? "woodcutting" : SKILL_OF_T[o.t]) || null;
  const lvlOf = (o) => o.req?.lvl ?? o.lvl ?? (o.t === "shroom" ? G.FUNGI?.[`spawn_${o.k}`]?.lvl : null) ?? 1;
  const SKILL_ORDER = ["woodcutting", "fishing", "mining", "harvesting", "fungiculture", "thieving"];
  const walkOver = (o) => !!(o.flat || o.soft) || /^(spot|rug|plot|fbed|tuft|mark|l_|wetfloor|bloodpool|sandpit|lava|steam|hole|carnlitter)/.test(o.t);
  let cat = "all";
  function palette() {
    /* this map's own things first (its copy is the template, with its real "blocks walking"), then every other map's, copied from their raw builds */
    const by = new Map(), add = (m, o, here) => {
      if (o.decor || o.edge || o.yprop || o.deco || o.t === "groundskin" || o.t === "mark" || o.sc || o.bw || o.gp || o.t === "stunt") return;   /* a copied shortcut, back way, grapple or course stunt would follow its home map's route */
      const sub = o.t === "rock" || o.t === "vein" ? o.ore : o.t === "spot" ? o.fish : o.t === "sign" ? o.name : o.t === "shroom" ? o.k : o.log ? `${o.log}|${o.art || ""}` : o.t === "tree" ? o.wood || o.kind || o.art : o.art || "", k = `${o.t}|${sub || ""}`;
      let e = by.get(k); if (!e) by.set(k, (e = { key: here ? G.editKeyOf(o) : `${m}|${G.editKeyOf(o)}`, t: o.t, o: here ? o : { ...o, xmap: true }, n: 0, here: 0, maps: new Set(), solid: here ? blocked(base.g, o.x, o.y) : !walkOver(o), label: niceName(o, o.t === "rock" || o.t === "vein" || o.t === "spot" ? (G.ITEMS?.[sub]?.name || sub) : o.t === "sign" ? sub : ""), w: o.w || 1, h: o.h || 1, cat: skillOf(o) && (o.req || o.log || SKILL_OF_T[o.t]) ? "res" : catOf(o.t), skill: skillOf(o), lvl: lvlOf(o) }));
      e.n++; if (here) e.here++; e.maps.add(G.sceneDef(m)?.name || m); };
    for (const o of base.objs) add(key, o, true);
    for (const m of Object.keys(G.SCENES)) if (m !== key && !m.includes(":")) for (const o of G.templateBuild(m).values()) add(m, o, false);
    tpls = [...Object.entries(G.EDIT_PROPS || {}).map(([k, P]) => ({ key: `prop:${k}`, t: "yprop", prop: k, isProp: true, n: 0, solid: true, label: P.name, w: P.w, h: P.h, o: { t: "yprop", yprop: true, prop: k, face: "s", art: `o_yp_${k}_s`, w: P.w, h: P.h } })),
      ...[...by.values()].sort((a, b) => a.label.localeCompare(b.label))];
    /* (v1.9) every rock, resource tree and fishing spot gets its concentrated twin, right after it (same heading, skill and level) */
    if (G.makeDeep) tpls = tpls.flatMap((t) => { const sk = !t.isProp && G.deepSkillOf(t.o); if (!sk) return [t]; const o = G.makeDeep(structuredClone(t.o), "auto");
      return [t, { ...t, key: `deep~${t.key}`, isDeepT: true, dskill: sk, base: t.o, o, n: 0, here: 0, label: `${o.name} (concentrated)`, cat: "res", skill: sk }]; });
    for (const t of tpls) if (t.isProp) t.cat = G.EDIT_PROPS[t.prop]?.cat || "new";   /* (2026-10-13) a prop may name its heading (the courtyard sets) */
    tpls.unshift(...Object.entries(DECO()).map(([k, D]) => ({ key: `deco:${k}`, t: G.decoType(k), deco: k, isDeco: true, n: 0, solid: false, label: D.name, w: 1, h: 1, area: D.area, cat: D.kind === "plant" ? "wplant" : "gdet",
      o: { t: G.decoType(k), deco: k, v: 0, art: G.decoArt(k, 0), w: 1, h: 1 } })));   /* (2026-10-18) the ground details and plants, each kind once */
    tpls.push(...Object.entries(G.EDIT_SC || {}).map(([how, C]) => ({ key: `sc:${how}`, t: "shortcut", isSc: true, n: 0, solid: true, label: `Shortcut: ${C.name}`, w: 1, h: 1, cat: "agility", o: { t: "shortcut", art: C.art, pocket: true, w: 1, h: 1 } })));
  }
  api.open = () => {
    const z = E.Z(); if (!z.key || !z.g) return; if (!win) make();
    key = z.key; W = G.gridW(z.g); H = G.gridH(z.g); base = baseBuild(); palette();
    orig = G.LIVE_EDITS.get(key) ? copy(G.LIVE_EDITS.get(key)) : null; list = orig ? copy(orig) : fresh(); undo = []; redo = []; dirty = false; tpl ||= tpls[0]?.key || null;
    probs = G.mapEditCheck(key, { g: z.g, objs: z.objs });
    E.decoLoad?.(G.decoAreaOf?.(key)); { const t = tpls.find((q) => q.key === tpl); if (t?.isDeco) E.decoLoad?.(t.area); }   /* (2026-10-18) this map's ground details and plants, for the ghost */
    E.load?.([...[...(G.DEEP_ART || [])].map((k) => `${k}_deep`), ...Object.values(G.DEEP_LOOKS || {}).flatMap((L) => Object.values(L).map(([, a]) => a)), ...Object.keys(G.EDIT_PROPS || {}).flatMap((k) => FACES.map((f) => `o_yp_${k}_${f}`)), ...Object.entries(G.EDIT_SKINS || {}).filter(([, S]) => !S.bare).map(([k, S]) => `gs_${S.art || k}`)]).catch(() => {});
    { const d = ls(draftKey()); draftOffer = d?.list && JSON.stringify(d.list) !== JSON.stringify(list) ? d : null; }
    api.on = true; win.hidden = false; document.addEventListener("keydown", onKey, true); render(); placeDock();
  };
  addEventListener("beforeunload", (e) => { if (api.on && dirty) { keepDraft(); e.preventDefault(); e.returnValue = ""; } });   /* leaving with unsaved work asks first (and the draft is kept anyway) */
  api.close = (force) => {
    if (!api.on) return; if (dirty && !force) return void sure("Close the editor?", "Close the editor and throw away the changes you haven't saved?", "Close").then((ok) => { if (ok) api.close(true); });
    if (dirty) { if (orig) G.LIVE_EDITS.set(key, orig); else G.LIVE_EDITS.delete(key); rebuild(); }
    if (dirty) dropDraft(); api.on = false; api.cam = null; drag = null; if (win) win.hidden = true; document.removeEventListener("keydown", onKey, true);
  };
  api.toggle = () => (api.on ? api.close() : api.open());
  /* the server's answer to a save or a clear (or another editor's save while this is open) */
  api.synced = (e) => {
    if (!api.on || e.key !== key) return;
    orig = e.edits ? copy(e.edits) : null;
    /* (2026-10-12) the answer to OUR save is the saved list, in the server's own
       tidied shape (it never compares equal to ours), so it is taken as it is and nothing is left unsaved */
    if (saving || !dirty || !e.edits) { saving = 0; list = orig ? copy(orig) : fresh(); dirty = false; dropDraft(); }
    base = baseBuild(); palette(); probs = G.mapEditCheck(key, { g: E.Z().g, objs: E.Z().objs }); render();
  };
  api.left = (newKey) => { if (!api.on || newKey === key) return; if (dirty) { if (orig) G.LIVE_EDITS.set(key, orig); else G.LIVE_EDITS.delete(key); say("The map editor closed: you left the map, and its unsaved changes went with it.", "bad"); }
    dirty = false; api.on = false; api.cam = null; drag = null; if (win) win.hidden = true; document.removeEventListener("keydown", onKey, true); };
  function onKey(e) {
    if (globalThis.ESWM?.modals().length) return;   /* (WM phase 5) a confirm is up: its keys are its own */
    if (!api.on || e.target.closest?.("input, textarea, select")) return; const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); e.stopPropagation(); return e.shiftKey ? doRedo() : doUndo(); }
    if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); e.stopPropagation(); return doRedo(); }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const T = { 1: "paint", 2: "place", 3: "erase", 4: "move", 5: "pick", 6: "turn", 7: "mobs", 8: "block" }[k];
    if (T) { e.preventDefault(); e.stopPropagation(); tool = T; render(); }
    else if (k === "r" && (tool === "place" || tool === "pick")) { e.preventDefault(); e.stopPropagation(); turnPending(); }
    else if (k === "m" && (tool === "place" || tool === "pick")) { e.preventDefault(); e.stopPropagation(); mirrorPending(); }
    else if (k === "g") { e.preventDefault(); e.stopPropagation(); grid = !grid; ls("es_medit_grid", grid); render(); }
    else if (k === "b") { e.preventDefault(); e.stopPropagation(); walkView = !walkView; render(); }
    else if (k === "f") { e.preventDefault(); e.stopPropagation(); fold(); }
    else if (k === "c") { e.preventDefault(); e.stopPropagation(); api.cam = null; render(); }
    else if (k === "[" || k === "]") { e.preventDefault(); e.stopPropagation(); const S = scatter ? [3, 5, 7, 9] : [1, 3, 5, 7], i = Math.max(0, S.indexOf(brush)); brush = S[Math.max(0, Math.min(S.length - 1, i + (k === "]" ? 1 : -1)))]; render(); }
    else if (["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d"].includes(k)) { e.preventDefault(); e.stopPropagation(); const [dx, dy] = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] }[k]; const step = e.shiftKey ? 6 : 2; nudge(dx * step, dy * step); if (!win?.querySelector('[data-a="home"]')) render(); }
    else if (k === "escape") { e.preventDefault(); e.stopPropagation(); api.close(); }
  }
  return api;
}
