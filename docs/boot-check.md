# boot-check

`tools/boot-check/boot-check.mjs <page.html> [--root dir]` runs a page's single inline `<script type="module">` under
[happy-dom](https://github.com/capricorn86/happy-dom) and fails if it throws at module level or reports an error in its first second.

**Problem:** a one-line change to a shared module changed its shape; a page that read the old shape threw at start-up, and every player saw
a black screen. The linter and the module loader were both happy, because nothing ever executed the page. This tool does.

How it works: absolute imports in the page (`"/js/rules.js?v=3"`) are rewritten to files under `--root`; the canvas, `WebSocket`, `Image`,
`Audio`, `AudioContext`, `matchMedia`, observers and `fetch` are stubbed so nothing needs a screen or a network. It is not a rendering test.

**Runs stand-alone.** `node tools/boot-check/example/run-example.mjs` boots `example/good.html` (passes) and `example/broken.html` (fails
with the real stack). The page needs exactly one inline module script. Add your own stubs in the `put` list if your page reaches for more at
start.
