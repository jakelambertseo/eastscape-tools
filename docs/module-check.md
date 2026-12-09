# module-check

`node tools/module-check/module-check.mjs <file-or-dir> ...` parses every `.js` and `.mjs` file as an **ES module** and exits 1 if any fails.

**Problem:** `node --check file.js` parses a `.js` file as a classic script unless a `package.json` says `"type": "module"`. For browser
modules that gives false failures on `import`/`export`, or checks a file under the wrong rules. This tool copies each file to a temporary
`.mjs` and runs `node --check` on the copy. Nothing is executed. `node_modules` and `.git` are skipped.

**Runs stand-alone:** `node tools/module-check/module-check.mjs tools`. While this repository was being built it caught a block comment closed early by a `*/` inside a header.
