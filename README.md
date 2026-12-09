# eastscape-tools

Development tools extracted from EastScape, a browser game. **The game itself is private** (client, server, art, maps, accounts and data
are not here). This repository holds only the tools around it, cleaned of game content, so others can read them, borrow ideas and reuse
the parts that stand alone. The code was built with an AI coding agent (Claude Code), with the game's owner directing.

Not every tool runs on its own. Each is marked below as **runs stand-alone**, **partly stand-alone** or **reference code** (it needs the
private game, and says what it expects from it at the top of the file). Nothing is faked: where a tool needs the game, the examples in this
repository are small invented stand-ins, labelled as such.

Node 22 or newer. `npm install` (only `happy-dom` is needed, for the boot check). `npm test` runs every stand-alone example.

| Tool | What problem it solves | Status | Docs |
| --- | --- | --- | --- |
| [capture](tools/capture/capture.mjs) | Screenshots of a web page from headless Chrome at a fixed size, after real clicks, hovers and waits, with no dependencies | runs stand-alone (`--raw 1`); game-world shots need hooks from the host page | [docs/capture.md](docs/capture.md) |
| [boot-check](tools/boot-check/boot-check.mjs) | Catches "the page parses but throws at start-up and shows a black screen" by actually running the page's module under a fake DOM | runs stand-alone | [docs/boot-check.md](docs/boot-check.md) |
| [module-check](tools/module-check/module-check.mjs) | `node --check` reads `.js` as a classic script; this parses every file as an ES module | runs stand-alone | [docs/module-check.md](docs/module-check.md) |
| [balance-detectors](tools/balance-detectors/detectors.mjs) | Finds game activities that pay out of line with their neighbours (robust outliers, tier inversions, dominated choices) | detectors run stand-alone on rows you supply; building rows from a game's rules is not included | [docs/balance-detectors.md](docs/balance-detectors.md) |
| [asset-audit](tools/asset-audit/asset-audit.mjs) | Size by file kind, byte-identical duplicates and the largest files in an asset folder | runs stand-alone | [docs/asset-audit.md](docs/asset-audit.md) |
| [map-editor](tools/map-editor/mapedit.js) | An in-game tile map editor that produces one edit list the server lays over a map, plus a script that bakes saved lists into code | reference code; the edit-list format has a runnable invented example | [docs/map-editor.md](docs/map-editor.md) |

## Layout

```
tools/capture/            headless Chrome capture, with a runnable example
tools/boot-check/         boot check, with a good page and a broken page
tools/module-check/       ES module parse check
tools/balance-detectors/  detectors, invented sample rows, test
tools/asset-audit/        asset folder audit
tools/map-editor/         editor (reference), bake script (reference), invented 10x10 edit-list example and test
docs/                     one short page per tool
```

## What was left out, and why

The game's rules and data files, the server, art, maps, accounts and anything about players, money-like systems, backups, deploys or
administration are not published. Tools that depend mostly on those (the full balance audit runner and its telemetry reader, the
server-protocol load and perf scripts, the game-specific test suites) were left out rather than published half-working.

## License

MIT, see [LICENSE](LICENSE).
