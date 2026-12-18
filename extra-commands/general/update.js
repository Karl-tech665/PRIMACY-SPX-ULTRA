"use strict";

const axios = require("axios");
const path = require("path");

const packageInfo = require("../../package.json");

const REPO = "Karl-tech665/PRIMACY-SPX-ULTRA";
const RELEASE_URL = `https://api.github.com/repos/${REPO}/releases/latest`;

function extractVersion(release) {
    const tagVersion = String(release.tag_name || "")
        .match(/v?(\d+\.\d+\.\d+)/);

    if (tagVersion) return tagVersion[1];

    const bodyVersion = String(release.body || "")
        .match(/\bv?(\d+\.\d+\.\d+)\b/i);

    return bodyVersion ? bodyVersion[1] : null;
}

function compareVersions(current, latest) {
    const a = current.split(".").map(Number);
    const b = latest.split(".").map(Number);

    for (let i = 0; i < 3; i++) {
        if ((b[i] || 0) > (a[i] || 0)) return 1;
        if ((b[i] || 0) < (a[i] || 0)) return -1;
    }

    return 0;
}

module.exports = {
    name: "update",
    aliases: ["checkupdate", "versioncheck"],
    category: "general",
    description: "Check for official PRIMACY SPX ULTRA updates",
    usage: ".update",

    async execute(sock, msg, args, extra) {
        try {
            await extra.reply("🔎 Checking the official PRIMACY SPX ULTRA release...");

            const response = await axios.get(RELEASE_URL, {
                timeout: 15000,
                headers: {
                    Accept: "application/vnd.github+json",
                    "User-Agent": "PRIMACY-SPX-ULTRA-Updater"
                }
            });

            const release = response.data;
            const currentVersion = String(packageInfo.version || "0.0.0");
            const latestVersion = extractVersion(release);

            if (!latestVersion) {
                return extra.reply(
                    "⚠️ The latest GitHub release does not contain a valid version number.\n\n" +
                    "Please contact the bot developer."
                );
            }

            const comparison = compareVersions(
                currentVersion,
                latestVersion
            );

            let message =
                "╭━━〔 PRIMACY SPX ULTRA 〕━━╮\n\n" +
                `📦 *Installed version:* v${currentVersion}\n` +
                `🌐 *Latest release:* v${latestVersion}\n\n`;

            if (comparison === 0) {
                message +=
                    "✅ *Your bot is up to date!*\n\n";
            } else if (comparison < 0) {
                message +=
                    "🆕 *A new update is available!*\n\n" +
                    "The installed version is older than the latest published release.\n\n";
            } else {
                message +=
                    "ℹ️ *Your installed version is newer than the latest published release.*\n\n";
            }

            message +=
                `📅 *Published:* ${release.published_at
                    ? new Date(release.published_at).toLocaleDateString()
                    : "Unknown"}\n\n` +
                `🔗 *Official release:*\n${release.html_url}\n\n` +
                "╰━━━━━━━━━━━━━━━━━━━━╯";

            return extra.reply(message);

        } catch (error) {
            console.error("[PRIMACY UPDATE CHECK]", error.message);

            return extra.reply(
                "❌ Could not check for updates right now.\n\n" +
                "Please try again later."
            );
        }
    }
};
