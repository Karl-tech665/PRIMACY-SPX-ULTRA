
"use strict";

const fs = require("fs");
const path = require("path");

const GITHUB_URL = "https://github.com/WhiskeySockets/Baileys";
const NPM_URL = "https://www.npmjs.com/package/@whiskeysockets/baileys";

function getPackageVersion() {
    try {
        let current = path.dirname(
            require.resolve("@whiskeysockets/baileys")
        );

        while (current !== path.dirname(current)) {
            const packageFile = path.join(current, "package.json");

            if (fs.existsSync(packageFile)) {
                const data = JSON.parse(
                    fs.readFileSync(packageFile, "utf8")
                );

                if (data.name === "@whiskeysockets/baileys") {
                    return data.version || "Unknown";
                }
            }

            current = path.dirname(current);
        }
    } catch (error) {
        console.error(
            "[PRIMACY] Could not read Baileys version:",
            error.message
        );
    }

    return "Unknown";
}

function getWhatsAppVersion(sock) {
    const version = sock?.version;

    if (Array.isArray(version) && version.length) {
        return version.join(".");
    }

    if (typeof version === "string" && version.trim()) {
        return version;
    }

    return "Not exposed by this connection";
}

module.exports = {
    name: "baileys",
    aliases: ["baileysinfo", "baileysversion"],

    async execute(sock, from, args, msg) {
        const libraryVersion = getPackageVersion();
        const nodeVersion = process.version;
        const waVersion = getWhatsAppVersion(sock);

        const caption = [
            "📦 *Baileys Info*",
            "",
            "╭━━〔 📦 *BAILEYS INFO* 〕━━⬣",
            "┃",
            "┃ 📚 *Library:* @whiskeysockets/baileys",
            `┃ 🧩 *Installed:* v${libraryVersion}`,
            `┃ 📥 *Source:* ${libraryVersion}`,
            "┃ 👤 *Author:* WhiskeySockets",
            "┃ 📄 *License:* MIT",
            "┃",
            "┃ 📝 *About:*",
            "┃ Baileys is a WebSocket library",
            "┃ for interacting with WhatsApp Web.",
            "┃",
            `┃ 🌐 *WA Web:* ${waVersion}`,
            `┃ 🟢 *Node:* ${nodeVersion}`,
            "╰━━━━━━━━━━━━━━━━━━⬣",
            "",
            "_PRIMACY SPX ULTRA • Baileys information_"
        ].join("\n");

        const buttons = [
            {
                index: 1,
                urlButton: {
                    displayText: "🌐 GitHub",
                    url: GITHUB_URL
                }
            },
            {
                index: 2,
                urlButton: {
                    displayText: "📦 npm",
                    url: NPM_URL
                }
            }
        ];

        try {
            return await sock.sendMessage(
                from,
                {
                    text: caption,
                    footer: "Baileys • WhatsApp Web Socket Library",
                    templateButtons: buttons
                },
                { quoted: msg }
            );
        } catch (error) {
            console.error(
                "[PRIMACY] Baileys button message failed:",
                error.message
            );

            return sock.sendMessage(
                from,
                {
                    text: `${caption}\n\n🌐 *GitHub:*\n${GITHUB_URL}\n\n📦 *npm:*\n${NPM_URL}`
                },
                { quoted: msg }
            );
        }
    }
};
