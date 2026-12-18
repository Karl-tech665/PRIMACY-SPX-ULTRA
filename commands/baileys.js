
"use strict";

/*
 * SPX commands: baileys, site, update, session.
 */

const fs = require("fs");
const path = require("path");
const axios = require("axios");

const config = require("../config/config");
const APP_PACKAGE = require("../package.json");
const { isOwner } = require("../utils/auth");

const FOOTER = "> Powered by ⚜️PRIME⚜️";

const REPO_URL = `https://github.com/${config.GITHUB_USER}/${config.GITHUB_REPO}`;

const PAIR_SITE_URL =
    process.env.PAIR_SITE_URL || "https://primacy-spx-ultra.onrender.com";

const SESSION_ROOT =
    process.env.SESSION_DIR ||
    path.join(__dirname, "..", "session");

const say = (sock, from, msg, text) =>
    sock.sendMessage(from, { text }, { quoted: msg });

/* Version helpers */

function readPackage(name) {
    let current = require.resolve(name);

    while (current && current !== path.dirname(current)) {
        const packageFile = path.join(current, "package.json");

        if (fs.existsSync(packageFile)) {
            try {
                const pkg = JSON.parse(fs.readFileSync(packageFile, "utf8"));

                if (pkg.name === name) return pkg;
            } catch {
                // Keep looking in parent folders.
            }
        }

        current = path.dirname(current);
    }

    return null;
}

// 1 = a is newer, -1 = b is newer, 0 = same
function compareVersions(a, b) {
    const parts = value =>
        String(value || "0")
            .split("-")[0]
            .split(".")
            .map(n => parseInt(n, 10) || 0);

    const left = parts(a);
    const right = parts(b);

    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const x = left[i] || 0;
        const y = right[i] || 0;

        if (x > y) return 1;
        if (x < y) return -1;
    }

    return 0;
}

async function latestBaileysVersion() {
    try {
        const res = await axios.get(
            "https://registry.npmjs.org/@whiskeysockets/baileys/latest",
            { timeout: 8000 }
        );

        return res.data?.version || null;
    } catch {
        return null;
    }
}

async function remotePackage() {
    for (const branch of ["main", "master"]) {
        try {
            const res = await axios.get(
                `https://raw.githubusercontent.com/${config.GITHUB_USER}/${config.GITHUB_REPO}/${branch}/package.json`,
                { timeout: 10000, responseType: "json" }
            );

            if (res.data?.version) return res.data;
        } catch {
            // Try the next branch.
        }
    }

    return null;
}

/* .baileys */

const baileysCommand = {
    name: "baileys",
    aliases: ["baileysinfo", "libraryinfo"],
    description: "Show the installed Baileys version and the newest one available",
    category: "tools",

    async execute(sock, from, args, msg) {
        const pkg = readPackage("@whiskeysockets/baileys");

        if (!pkg) {
            return say(sock, from, msg, "❌ Unable to read the installed Baileys package information.");
        }

        const installed = pkg.version || "Unknown";
        const latest = await latestBaileysVersion();

        let status = "⚠️ Could not check for a newer version right now.";

        if (latest) {
            status = compareVersions(latest, installed) > 0
                ? `⬆️ *Update available:* v${latest}`
                : "✅ *Up to date*";
        }

        const author = typeof pkg.author === "string"
            ? pkg.author
            : pkg.author?.name || "Unknown";

        const license = typeof pkg.license === "string"
            ? pkg.license
            : "Unknown";

        const lines = [
            "╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣",
            "┃ 📦 *Baileys Info*",
            "┃",
            "┃ ╭━━〔 📦 *BAILEYS INFO* 〕━━⬣",
            "┃ ┃",
            "┃ ┃ 📚 *Library:* @whiskeysockets/baileys",
            `┃ ┃ 🧩 *Installed:* v${installed}`,
            `┃ ┃ 🆕 *Latest:* ${latest ? `v${latest}` : "unknown"}`,
            `┃ ┃ ${status}`,
            `┃ ┃ 👤 *Author:* ${author}`,
            `┃ ┃ 📄 *License:* ${license}`,
            "┃ ┃",
            `┃ ┃ 🟢 *Node:* ${process.version}`,
            "┃ ╰━━━━━━━━━━━━━━━━━━⬣"
        ];

        if (latest && compareVersions(latest, installed) > 0) {
            lines.push(
                "┃",
                "┃ To update: change the Baileys version in",
                "┃ package.json, commit it, and redeploy."
            );
        }

        lines.push(
            "┃",
            "┃ _PRIMACY SPX ULTRA • Baileys information_",
            "╰━━━━━━━━━━━━━━━━⬣",
            "",
            FOOTER
        );

        return say(sock, from, msg, lines.join("\n"));
    }
};

/* .site */

const PLATFORMS = [
    ["☁️ Deploy to Heroku", `https://heroku.com/deploy?template=${REPO_URL}`],
    ["🖥️ Deploy to Panels", "https://panel.daki.cc"],
    ["🚉 Deploy to Railway", "https://railway.app"],
    ["⚡ Deploy to Optiklink", "https://optiklink.com"],
    ["🔥 Deploy to Daki.cc", "https://daki.cc"],
    ["🟣 Deploy to Render", `https://render.com/deploy?repo=${REPO_URL}`]
];

const siteCommand = {
    name: "site",
    description: "Deployment links and the pairing site",
    category: "tools",

    async execute(sock, from, args, msg) {
        const text = [
            "┏━━『 *DEPLOYMENT TUTORIALS* 』━━",
            "",
            "✬ Choose a platform below to deploy",
            `  *${config.BOT_NAME}*`,
            "",
            "┃ *Available Platforms*",
            "☁️  Heroku",
            "🖥️  Panels (Pterodactyl)",
            "🚉  Railway",
            "⚡  Optiklink",
            "🔥  Daki.cc",
            "🟣  Render",
            "",
            `🔐 *Get your session ID:* ${PAIR_SITE_URL}`,
            `📂 *Repo:* ${REPO_URL}`,
            "",
            "┗━━━━━━━━━━━━━━━━"
        ].join("\n");

        try {
            const { sendButtons } = require("gifted-btns");

            await sendButtons(sock, from, {
                title: "📚 BOT TUTORIALS",
                text,
                footer: "Powered by ⚜️PRIME⚜️",
                buttons: PLATFORMS.map(([label, url]) => ({
                    name: "cta_url",
                    buttonParamsJson: JSON.stringify({
                        display_text: label,
                        url
                    })
                }))
            }, { quoted: msg });
        } catch (error) {
            console.log("Site buttons failed, sending plain text:", error.message);

            await say(
                sock,
                from,
                msg,
                `${text}\n\n${PLATFORMS.map(([label, url]) => `${label}\n${url}`).join("\n\n")}\n\n${FOOTER}`
            );
        }
    }
};

/* .update — CHECK ONLY, NO INSTALLATION */

const updateCommand = {
    name: "update",
    aliases: ["checkupdate", "versioncheck"],
    description: "Check the latest official PRIMACY SPX ULTRA version",
    category: "tools",

    async execute(sock, from, args, msg) {
        // Read the actual installed application version from package.json.
        const installed = String(APP_PACKAGE.version || "Unknown");
        const header = "╭━━〔 🔄 *UPDATE* 〕━━⬣";

        await say(sock, from, msg, [
            header,
            "┃ 🔎 Checking for updates...",
            `┃ Installed version: *v${installed}*`,
            "╰━━━━━━━━━━━━━━━━━━━━━━⬣"
        ].join("\n"));

        try {
            const remote = await remotePackage();

            if (!remote || !remote.version) {
                return say(
                    sock,
                    from,
                    msg,
                    [
                        header,
                        "┃ ❌ Could not reach the official update information.",
                        "┃ Please try again later.",
                        "╰━━━━━━━━━━━━━━━━━━━━━━⬣"
                    ].join("\n")
                );
            }

            const latest = String(remote.version);
            const comparison = compareVersions(latest, installed);

            let result;

            if (comparison === 0) {
                result = [
                    "┃",
                    `┃ ✅ You are using the latest version (*v${installed}*).`
                ];
            } else if (comparison > 0) {
                result = [
                    "┃",
                    "┃ 🆕 *A new update is available!*",
                    `┃ Installed: *v${installed}*`,
                    `┃ Latest: *v${latest}*`,
                    "┃",
                    "┃ Please contact your bot administrator",
                    "┃ to update the hosting installation."
                ];
            } else {
                result = [
                    "┃",
                    "┃ ℹ️ Your installed version is newer",
                    "┃ than the latest version listed on GitHub."
                ];
            }

            return say(
                sock,
                from,
                msg,
                [
                    header,
                    ...result,
                    "╰━━━━━━━━━━━━━━━━━━━━━━⬣",
                    "",
                    FOOTER
                ].join("\n")
            );

        } catch (error) {
            console.error("[PRIMACY UPDATE CHECK]", error.message);

            return say(
                sock,
                from,
                msg,
                [
                    header,
                    "┃ ❌ Update check failed.",
                    "┃ Please try again later.",
                    "╰━━━━━━━━━━━━━━━━━━━━━━⬣"
                ].join("\n")
            );
        }
    }
};

/* .session */

const sessionCommand = {
    name: "session",
    aliases: ["sessionid", "getsession"],
    description: "Send your session ID (private chat only)",
    category: "owner",

    async execute(sock, from, args, msg, extra = {}) {
        const sender = extra.sender || msg?.key?.participant || msg?.key?.remoteJid;

        if (!isOwner(sender, extra)) {
            return say(sock, from, msg, "❌ Owner only.");
        }

        if (String(from).endsWith("@g.us")) {
            return say(
                sock,
                from,
                msg,
                "❌ Use this command in a private chat, not in a group. " +
                "A session ID gives full access to your WhatsApp account."
            );
        }

        const number = String(extra.sessionOwner || "").replace(/\D/g, "");
        const file = path.join(SESSION_ROOT, `user_${number}`, "creds.json");

        if (!number || !fs.existsSync(file)) {
            return say(sock, from, msg, "❌ I could not find the saved login for this number yet.");
        }

        let json;

        try {
            json = fs.readFileSync(file, "utf8");
            JSON.parse(json);
        } catch {
            return say(sock, from, msg, "❌ The saved login could not be read. Try pairing again.");
        }

        const sessionId =
            "PRIMACY-SPX:~" + Buffer.from(json, "utf8").toString("base64");

        const warning =
            "🔐 *PRIMACY SPX ULTRA SESSION ID*\n\n" +
            "Keep this private. Anyone who has it can use your WhatsApp account. " +
            "Paste it as SESSION_ID when you deploy.";

        if (sessionId.length <= 50000) {
            return sock.sendMessage(
                from,
                { text: `${sessionId}\n\n${warning}` },
                { quoted: msg }
            );
        }

        return sock.sendMessage(
            from,
            {
                document: Buffer.from(sessionId, "utf8"),
                mimetype: "text/plain",
                fileName: "PRIMACY-SPX-SESSION.txt",
                caption: warning
            },
            { quoted: msg }
        );
    }
};

module.exports = [
    baileysCommand,
    siteCommand,
    updateCommand,
    sessionCommand
];
