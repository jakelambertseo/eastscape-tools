# capture

`tools/capture/capture.mjs` drives headless Chrome (or Edge) over the DevTools protocol with no dependencies except Node 22+ (built-in
`WebSocket` and `fetch`). It opens a page at a fixed size, runs the steps you list in order, and saves PNGs to `./captures/`.

**Problem:** a coding agent (or a person) needs the same screenshot at the same size every time, after the page is in a known state, without
fixed sleeps. Steps use real browser input (`Input.dispatchMouseEvent`), so hover cards and click handlers behave as for a user. Rendering is
software only (`--disable-gpu`, SwiftShader).

## Runs stand-alone

```
node tools/capture/capture.mjs --origin http://localhost:3000 --raw 1 --url /index.html \
  --click "#menu" --until "document.querySelector('#panel')" --ui menu-open --ui panel@#panel
```

Steps: `--ui name` (whole screen; `--full` for the whole page), `--ui name@selector` (one element), `--click`, `--hover`, `--eval`,
`--until` (poll an expression, up to 10 s), `--resize WxH`, `--size`, `--dpr`. Try it with the runnable example:
`node tools/capture/example/run-example.mjs`.

## Needs the host page

Without `--raw`, it waits for the page to expose `window.__es.cap` (`ready`, `view`, `region`, `screenOf`, `send`; listed in the file
header). This is how the game lets the tool photograph a map region one pixel per art pixel. `--scale` needs the optional package `sharp`.
Set `ES_CHROME` if Chrome is not in a standard place.
