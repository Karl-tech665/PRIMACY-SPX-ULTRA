"use strict";

// Load the private PRIMACY SPX ULTRA runtime, then start the original bot.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");
require("dotenv").config();

const CORE_REPO = process.env.CORE_REPO || "Karl-tech665/PRIMACY-SPX-ULTRA-CORE";
const CORE_BRANCH = process.env.CORE_BRANCH || "main";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const RUNTIME_DIR = path.join(__dirname, ".spx-runtime");
const STAGING_DIR = path.join(__dirname, `.spx-runtime-staging-${process.pid}`);
const ARCHIVE_PATH = path.join(os.tmpdir(), `primacy-ultra-core-${process.pid}.tar.gz`);

async function start() {
    if (!GITHUB_TOKEN) {
        throw new Error("GITHUB_TOKEN is missing. Add a read-only token with access to the private ULTRA core repository.");
    }

    if (CORE_REPO.split("/").length !== 2 || CORE_REPO.split("/").some(part => !/^[A-Za-z0-9_.-]+$/.test(part))) {
        throw new Error("CORE_REPO must use the owner/repository format.");
    }

    const archiveUrl = `https://api.github.com/repos/${CORE_REPO}/tarball/${encodeURIComponent(CORE_BRANCH)}`;
    const response = await fetch(archiveUrl, {
        headers: {
            Authorization: `Bearer ${GITHUB_TOKEN}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "primacy-spx-ultra-loader"
        }
    });

    if (!response.ok) {
        throw new Error(`GitHub returned HTTP ${response.status} while downloading ${CORE_REPO}@${CORE_BRANCH}. Check the repository name, branch, and token access.`);
    }

    const archive = Buffer.from(await response.arrayBuffer());
    if (!archive.length) throw new Error("GitHub returned an empty ULTRA core archive.");

    fs.rmSync(STAGING_DIR, { recursive: true, force: true });
    fs.mkdirSync(STAGING_DIR, { recursive: true });

    try {
        fs.writeFileSync(ARCHIVE_PATH, archive);
        execFileSync("tar", [
            "-xzf", ARCHIVE_PATH,
            "-C", STAGING_DIR,
            "--strip-components=1",
            "--no-same-owner"
        ], { stdio: "ignore" });

        const entryFile = path.join(STAGING_DIR, "index.js");
        const packageFile = path.join(STAGING_DIR, "package.json");
        if (!fs.existsSync(entryFile) || !fs.existsSync(packageFile)) {
            throw new Error("The private ULTRA core is incomplete: index.js or package.json is missing.");
        }

        // Replace the old extracted runtime only after the new core is verified.
        fs.rmSync(RUNTIME_DIR, { recursive: true, force: true });
        fs.renameSync(STAGING_DIR, RUNTIME_DIR);
    } finally {
        fs.rmSync(ARCHIVE_PATH, { force: true });
        fs.rmSync(STAGING_DIR, { recursive: true, force: true });
    }

    // Do not expose the repository credential to bot commands or child processes.
    delete process.env.GITHUB_TOKEN;
    console.log(`[PRIMACY CORE] Loaded ${CORE_REPO}@${CORE_BRANCH}`);
    require(path.join(RUNTIME_DIR, "index.js"));
}

start().catch(error => {
    console.error("[PRIMACY CORE] Startup failed:", error.message);
    process.exit(1);
});
