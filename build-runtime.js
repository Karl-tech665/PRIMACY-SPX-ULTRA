"use strict";

/*
 * Rebuild runtime-source/part-*.txt from a CORE source folder.
 *
 *   node build-runtime.js [path-to-CORE]     (default: ../PRIMACY-SPX-ULTRA-CORE)
 *
 * The bundle is a JS file holding every CORE file base64-encoded;
 * index.js joins the parts, runs installRuntime() to extract them
 * into .spx-runtime/, then requires .spx-runtime/index.js.
 * package.json is excluded (the installer copies the deploy repo's),
 * as are docs, node_modules, .env and session/auth data.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const coreDir = path.resolve(process.argv[2] || path.join(__dirname, "..", "PRIMACY-SPX-ULTRA-CORE"));
const partsDir = path.join(__dirname, "runtime-source");
const PART_SIZE = 850 * 1024;

const EXCLUDE_FILES = new Set(["package.json", "package-lock.json", "README.md", ".env"]);
const EXCLUDE_DIRS = new Set(["node_modules", ".git", "sessions", "session", "auth", ".spx-runtime"]);
const EXCLUDE_SUFFIX = [".md"];

function walk(dir, base = "") {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const rel = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            if (!EXCLUDE_DIRS.has(entry.name)) out.push(...walk(path.join(dir, entry.name), rel));
        } else if (entry.isFile()) {
            if (EXCLUDE_FILES.has(rel)) continue;
            if (EXCLUDE_SUFFIX.some(s => rel.endsWith(s))) continue;
            out.push(rel);
        }
    }
    return out;
}

if (!fs.existsSync(path.join(coreDir, "index.js"))) {
    console.error(`No index.js in ${coreDir} — pass the CORE folder path.`);
    process.exit(1);
}

const files = {};
for (const rel of walk(coreDir)) {
    files[rel] = fs.readFileSync(path.join(coreDir, rel)).toString("base64");
}

const stamp = new Date().toISOString();
const hash = crypto.createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12);

const source = [
    '"use strict";',
    `// Bundled PRIMACY SPX ULTRA runtime. Generated automatically.`,
    `// Built: ${stamp}  Bundle: ${hash}  Files: ${Object.keys(files).length}`,
    'const fs = require("fs");',
    'const path = require("path");',
    'const root = path.join(__dirname, ".spx-runtime");',
    `const files = ${JSON.stringify(files)};`,
    "module.exports = function installRuntime() {",
    "  for (const [name, encoded] of Object.entries(files)) {",
    "    const target = path.join(root, name);",
    "    fs.mkdirSync(path.dirname(target), { recursive: true });",
    '    fs.writeFileSync(target, Buffer.from(encoded, "base64"));',
    "  }",
    '  fs.copyFileSync(path.join(__dirname, "package.json"), path.join(root, "package.json"));',
    "  return root;",
    "};",
    ""
].join("\n");

fs.rmSync(partsDir, { recursive: true, force: true });
fs.mkdirSync(partsDir, { recursive: true });

let part = 1;
for (let i = 0; i < source.length; i += PART_SIZE, part++) {
    const name = `part-${String(part).padStart(2, "0")}.txt`;
    fs.writeFileSync(path.join(partsDir, name), source.slice(i, i + PART_SIZE), "utf8");
}
fs.writeFileSync(path.join(partsDir, "VERSION.txt"),
    `built=${stamp}\nbundle=${hash}\nfiles=${Object.keys(files).length}\nparts=${part - 1}\n`, "utf8");

console.log(`Bundled ${Object.keys(files).length} files into ${part - 1} parts (bundle ${hash}).`);
console.log("NOTE: index.js lists the part files explicitly — if the part count");
console.log("changed, update the parts array in index.js to match.");
