
"use strict";

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const { box } = require("../utils/helpers");

function senderOf(msg, extra = {}) {
    return extra.sender || msg?.key?.participant || msg?.key?.remoteJid || "";
}

function reply(sock, from, msg, text) {
    return sock.sendMessage(from, { text }, { quoted: msg });
}

function ownerOnly(sock, from, msg, extra) {
    return isOwner(senderOf(msg, extra), extra);
}

module.exports = [
    {
        name: "botsettings",
        aliases: ["botconfig"],
        category: "owner",
        description: "Show owner-specific bot runtime settings",

        async execute(sock, from, args, msg, extra = {}) {
            if (!ownerOnly(sock, from, msg, extra)) {
                return reply(sock, from, msg, "❌ Owner only.");
            }

            const owner = String(extra.sessionOwner || "").replace(/\D/g, "");
            const read = key =>
                settingsStore.get(`${owner}_${key}`, false) ? "ON ✅" : "OFF ❌";

            const mode = settingsStore.get(
                `${owner}_mode`,
                config.MODE || "PUBLIC"
            );

            return reply(sock, from, msg, box("BOT SETTINGS", [
                `🛡️ *Mode:* ${String(mode).toUpperCase()}`,
                `🔑 *Prefix:* ${config.PREFIX}`,
                `👀 *Auto-read:* ${read("autoread")}`,
                `🟢 *Always online:* ${read("alwaysonline")}`,
                `📝 *Auto-bio:* ${read("autobio")}`,
                `💫 *Auto-react:* ${read("autoreact")}`
            ]));
        }
    },
    {
        name: "setprefix",
        category: "owner",
        description: "Change the command prefix until restart",

        async execute(sock, from, args, msg, extra = {}) {
            if (!ownerOnly(sock, from, msg, extra)) {
                return reply(sock, from, msg, "❌ Owner only.");
            }

            const prefix = String(args[0] || "").trim();
            if (!prefix || prefix.length > 3 || /\s/.test(prefix)) {
                return reply(
                    sock,
                    from,
                    msg,
                    `❌ Usage: ${config.PREFIX}setprefix <1-3 non-space characters>`
                );
            }

            config.PREFIX = prefix;
            return reply(
                sock,
                from,
                msg,
                `✅ Prefix changed to: *${prefix}*\n_This change lasts until the bot restarts. Set PREFIX in your hosting variables to make it permanent._`
            );
        }
    },
    {
        name: "setbio",
        aliases: ["setstatus"],
        category: "owner",
        description: "Update the WhatsApp profile About text",

        async execute(sock, from, args, msg, extra = {}) {
            if (!ownerOnly(sock, from, msg, extra)) {
                return reply(sock, from, msg, "❌ Owner only.");
            }

            const status = args.join(" ").trim();
            if (!status) {
                return reply(
                    sock,
                    from,
                    msg,
                    `❌ Usage: ${config.PREFIX}setbio <new About text>`
                );
            }

            try {
                await sock.updateProfileStatus(status.slice(0, 139));
                return reply(sock, from, msg, "✅ Your About text was updated.");
            } catch (error) {
                console.error("[SETBIO] Failed:", error);
                return reply(
                    sock,
                    from,
                    msg,
                    "❌ Could not update your About text. Check the bot logs."
                );
            }
        }
    }
];
