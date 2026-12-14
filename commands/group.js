
"use strict";

const config = require("../config/config");
const { isOwner, isAdmin, isBotAdmin } = require("../utils/auth");
const { displayUserTag } = require("../utils/jidHelper");

const say = (sock, from, msg, text, extra = {}) =>
    sock.sendMessage(from, { text, ...extra }, { quoted: msg });

function senderOf(msg, extra = {}) {
    return extra.sender || msg?.key?.participant || msg?.key?.remoteJid || "";
}

async function guarded(sock, from, msg, extra, action, options = {}) {
    if (!String(from || "").endsWith("@g.us")) {
        return say(sock, from, msg, "❌ This command only works in groups.");
    }

    const sender = senderOf(msg, extra);

    if (!isOwner(sender, extra) && !(await isAdmin(sock, from, sender))) {
        return say(sock, from, msg, "❌ Only group admins can use this command.");
    }

    if (options.needBotAdmin !== false && !(await isBotAdmin(sock, from))) {
        return say(sock, from, msg, "❌ Make me a group admin first, then try again.");
    }

    try {
        return await action();
    } catch (error) {
        console.error(`[GROUP:${options.command || "command"}]`, error);
        return say(sock, from, msg,
            "❌ WhatsApp refused that action. Check my permissions and try again.");
    }
}

module.exports = [
    {
        name: "admins",
        aliases: ["listadmins"],

        async execute(sock, from, args, msg) {
            if (!String(from || "").endsWith("@g.us")) {
                return say(sock, from, msg, "❌ This command only works in groups.");
            }

            try {
                const metadata = await sock.groupMetadata(from);
                const admins = (metadata.participants || [])
                    .filter(participant => participant.admin)
                    .map(participant => participant.id || participant.lid)
                    .filter(Boolean);

                const lines = admins.map(id =>
                    `• @${displayUserTag(id, metadata)}`
                );

                return say(sock, from, msg,
                    `👑 *Group admins (${admins.length})*\n\n${lines.join("\n") || "No admins found."}`,
                    { mentions: admins }
                );
            } catch (error) {
                console.error("[GROUP:admins]", error);
                return say(sock, from, msg, "❌ Could not retrieve the admin list.");
            }
        }
    },

    {
        name: "revoke",
        aliases: ["resetlink"],

        async execute(sock, from, args, msg, extra = {}) {
            return guarded(sock, from, msg, extra, async () => {
                const code = await sock.groupRevokeInvite(from);
                return say(sock, from, msg,
                    `✅ Previous invite link revoked.\n🔗 New link: https://chat.whatsapp.com/${code}`);
            }, { command: "revoke" });
        }
    },

    {
        name: "setname",

        async execute(sock, from, args, msg, extra = {}) {
            const subject = args.join(" ").trim();

            if (!subject) {
                return say(sock, from, msg,
                    `❌ Usage: ${config.PREFIX}setname <new group name>`);
            }

            return guarded(sock, from, msg, extra, async () => {
                await sock.groupUpdateSubject(from, subject);
                return say(sock, from, msg, "✅ Group name updated.");
            }, { command: "setname" });
        }
    },

    {
        name: "setdesc",

        async execute(sock, from, args, msg, extra = {}) {
            const description = args.join(" ").trim();

            if (!description) {
                return say(sock, from, msg,
                    `❌ Usage: ${config.PREFIX}setdesc <new group description>`);
            }

            return guarded(sock, from, msg, extra, async () => {
                await sock.groupUpdateDescription(from, description);
                return say(sock, from, msg, "✅ Group description updated.");
            }, { command: "setdesc" });
        }
    },

    {
        name: "del",
        aliases: ["delete"],

        async execute(sock, from, args, msg, extra = {}) {
            const context = msg?.message?.extendedTextMessage?.contextInfo;

            if (!context?.stanzaId) {
                return say(sock, from, msg,
                    `❌ Reply to the message you want deleted with ${config.PREFIX}del`);
            }

            return guarded(sock, from, msg, extra, async () => {
                return sock.sendMessage(from, {
                    delete: {
                        remoteJid: from,
                        fromMe: Boolean(context.fromMe),
                        id: context.stanzaId,
                        participant: context.participant
                    }
                }, { quoted: msg });
            }, { command: "del" });
        }
    },

    {
        name: "poll",

        async execute(sock, from, args, msg) {
            const parts = args.join(" ")
                .split("|")
                .map(part => part.trim())
                .filter(Boolean);

            if (parts.length < 3) {
                return say(sock, from, msg,
                    `❌ Usage: ${config.PREFIX}poll Question? | Option 1 | Option 2`);
            }

            if (parts.length > 13) {
                return say(sock, from, msg, "❌ A poll can have at most 12 options.");
            }

            try {
                return await sock.sendMessage(from, {
                    poll: {
                        name: parts[0].slice(0, 255),
                        values: parts.slice(1),
                        selectableCount: 1
                    }
                }, { quoted: msg });
            } catch (error) {
                console.error("[GROUP:poll]", error);
                return say(sock, from, msg, "❌ Could not create the poll.");
            }
        }
    }
];
