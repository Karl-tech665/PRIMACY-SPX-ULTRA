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

    // Preserve runtime data across the wipe below. Without this,
    // settings/database/data state (group settings, warnings,
    // autobio, reminders, anti-* toggles...) resets on EVERY
    // restart, because it lives inside .spx-runtime.
    // Guards (Silent's review): abort before wiping if preserving
    // fails; validate JSON; keep a last-known-good .bak outside the
    // runtime and restore it if the live copy is corrupt.
    const PRESERVE_FILES = ["config/settings.json", "config.js"];
    const PRESERVE_DIRS = ["database", "data"]; // *.json state only
    const BACKUP_DIR = path.join(__dirname, ".spx-state-backup");

    const preserveList = [...PRESERVE_FILES];
    for (const dir of PRESERVE_DIRS) {
        const abs = path.join(RUNTIME_DIR, dir);
        if (fs.existsSync(abs)) {
            for (const name of fs.readdirSync(abs)) {
                if (name.endsWith(".json")) preserveList.push(`${dir}/${name}`);
            }
        }
    }

    const preserved = new Map();
    for (const rel of preserveList) {
        const file = path.join(RUNTIME_DIR, rel);
        if (!fs.existsSync(file)) continue;

        let data = fs.readFileSync(file); // throws -> abort before wipe

        if (rel.endsWith(".json")) {
            try {
                JSON.parse(data.toString("utf8"));
                const bak = path.join(BACKUP_DIR, rel + ".bak");
                fs.mkdirSync(path.dirname(bak), { recursive: true });
                fs.writeFileSync(bak, data);
            } catch (_) {
                const bak = path.join(BACKUP_DIR, rel + ".bak");
                if (fs.existsSync(bak)) {
                    console.error(`[PRIMACY CORE] ${rel} is corrupt; restoring last-known-good backup.`);
                    data = fs.readFileSync(bak);
                } else {
                    console.error(`[PRIMACY CORE] ${rel} is corrupt and no backup exists; keeping corrupt copy aside.`);
                    const quarantine = path.join(BACKUP_DIR, `${rel}.corrupt-${Date.now()}`);
                    fs.mkdirSync(path.dirname(quarantine), { recursive: true });
                    fs.writeFileSync(quarantine, data);
                    continue;
                }
            }
        }
        preserved.set(rel, data);
    }

    fs.rmSync(RUNTIME_DIR, { recursive: true, force: true });

    try {
        const installRuntime = require(BUNDLE_PATH);
        installRuntime();
    } finally {
        delete require.cache[require.resolve(BUNDLE_PATH)];
        fs.rmSync(BUNDLE_PATH, { force: true });
    }

    for (const [rel, data] of preserved) {
        const file = path.join(RUNTIME_DIR, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, data);
    }
    if (preserved.size) {
        console.log(`[PRIMACY CORE] Restored ${preserved.size} preserved data file(s).`);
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
