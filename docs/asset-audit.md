# asset-audit

`node tools/asset-audit/asset-audit.mjs <dir> [--out report.json]` walks a folder and reports: file count and megabytes by extension,
groups of byte-identical files (SHA-1) with the space they waste, and the largest files. It only reads files.

**Problem:** art folders grow by copy and paste. Duplicates and a few huge files are the cheapest download-size wins, and this finds them.

**Runs stand-alone** on any folder, e.g. `node tools/asset-audit/asset-audit.mjs tools`.
