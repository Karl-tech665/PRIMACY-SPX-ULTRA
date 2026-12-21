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

function sessionPrefix(extra = {}) {
    const owner = String(extra.sessionOwner || "").replace(/\D/g, "");
    const stored = owner
        ? settingsStore.get(`${owner}_prefix`, null)
        : null;

    return stored === null || stored === undefined
        ? (process.env.PREFIX || config.PREFIX || ".")
        : String(stored);
}

function displayPrefix(prefix) {
    return prefix.toLowerCase() === "none"
        ? "NONE (prefixless)"
        : prefix;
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
                `🔑 *Prefix:* ${displayPrefix(sessionPrefix(extra))}`,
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
        description: "Set this session's command prefix, or disable it with none",

        async execute(sock, from, args, msg, extra = {}) {
            if (!ownerOnly(sock, from, msg, extra)) {
                return reply(sock, from, msg, "❌ Owner only.");
            }

            const owner = String(extra.sessionOwner || "").replace(/\D/g, "");
            if (!owner) {
                return reply(
                    sock,
                    from,
                    msg,
                    "❌ Could not identify this bot session. Prefix was not changed."
                );
            }

            const requested = String(args[0] || "").trim();
            const prefix = requested.toLowerCase() === "none"
                ? "none"
                : requested;

            if (
                !prefix ||
                (prefix !== "none" && (prefix.length > 3 || /\s/.test(prefix)))
            ) {
                return reply(
                    sock,
                    from,
                    msg,
                    "❌ Usage: setprefix <1-3 non-space characters|none>"
                );
            }

            settingsStore.set(`${owner}_prefix`, prefix);

            return reply(
                sock,
                from,
                msg,
                prefix === "none"
                    ? "✅ Prefix disabled for this session. You can now use recognised commands without a prefix, for example: *menu* or *ping*.\n\nUse *setprefix .* to restore the dot prefix."
                    : `✅ Prefix for this session changed to: *${prefix}*\n\nOther paired sessions are not affected. The setting is saved and survives restarts.`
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
                    `❌ Usage: ${sessionPrefix(extra) === "none" ? "" : sessionPrefix(extra)}setbio <new About text>`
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
