"use strict";

const fs = require("fs");
const path = require("path");
require("dotenv").config();

const RUNTIME_DIR = path.join(__dirname, ".spx-runtime");
const BUNDLE_PATH = path.join(__dirname, ".primacy-runtime-loader.js");
const PARTS_DIR = path.join(__dirname, "runtime-source");

function loadBundledRuntime() {
    const parts = [
        "part-01.txt",
        "part-02.txt",
        "part-03.txt",
        "part-04.txt",
        "part-05.txt",
        "part-06.txt"
    ];

    const source = parts
        .map(file => fs.readFileSync(path.join(PARTS_DIR, file), "utf8"))
        .join("");

    if (!source.startsWith('"use strict";') || !source.includes("module.exports = function installRuntime")) {
        throw new Error("The bundled PRIMACY runtime failed its integrity check.");
    }

    fs.writeFileSync(BUNDLE_PATH, source, "utf8");
    fs.rmSync(RUNTIME_DIR, { recursive: true, force: true });

    try {
        const installRuntime = require(BUNDLE_PATH);
        installRuntime();
    } finally {
        delete require.cache[require.resolve(BUNDLE_PATH)];
        fs.rmSync(BUNDLE_PATH, { force: true });
    }

    const entryFile = path.join(RUNTIME_DIR, "index.js");
    const packageFile = path.join(RUNTIME_DIR, "package.json");

    if (!fs.existsSync(entryFile) || !fs.existsSync(packageFile)) {
        throw new Error("The bundled PRIMACY runtime is incomplete.");
    }

    console.log("[PRIMACY CORE] Self-contained runtime loaded.");
    require(entryFile);
}

try {
    loadBundledRuntime();
} catch (error) {
    console.error("[PRIMACY CORE] Startup failed:", error.message);
    process.exit(1);
}
