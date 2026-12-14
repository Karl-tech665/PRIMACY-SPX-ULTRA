
"use strict";

const config = require("../config/config");
const { isOwner, isAdmin, isBotAdmin } = require("../utils/auth");
const { box, jidNum } = require("../utils/helpers");
const { displayUserTag } = require("../utils/jidHelper");

const say = (sock, from, msg, text, extra = {}) =>
    sock.sendMessage(from, { text, ...extra }, { quoted: msg });

function targetOf(args, msg) {
    const ctx = msg?.message?.extendedTextMessage?.contextInfo;
    const digits = String(args?.[0] || "").replace(/\D/g, "");

    return ctx?.mentionedJid?.[0] ||
        ctx?.participant ||
        (digits.length >= 8 ? `${digits}@s.whatsapp.net` : null);
}

async function guarded(sock, from, msg, extra, fn, { needBotAdmin = true } = {}) {
    if (!String(from || "").endsWith("@g.us")) {
        return say(sock, from, msg, "❌ This command only works in groups.");
    }

    const sender = extra?.sender || msg?.key?.participant || msg?.key?.remoteJid || "";

    if (!isOwner(sender, extra) && !(await isAdmin(sock, from, sender))) {
        return say(sock, from, msg, "❌ Only group admins can use this.");
    }

    if (needBotAdmin && !(await isBotAdmin(sock, from))) {
        return say(sock, from, msg, "❌ Make me a group admin first, then try again.");
    }

    try {
        return await fn();
    } catch (error) {
        console.error("[GROUP COMMAND]", error);
        return say(sock, from, msg, "❌ WhatsApp refused that action. Check my admin status and try again.");
    }
}

module.exports = [
    {
        name: "tagall",
        aliases: ["everyone"],
        async execute(sock, from, args, msg, extra = {}) {
            return guarded(sock, from, msg, extra, async () => {
                const metadata = await sock.groupMetadata(from);
                const participants = metadata.participants || [];
                const mentions = participants.map(p => p.id).filter(Boolean);
                const body = participants.map(p => `┃ @${displayUserTag(p.id, metadata)}`).join("\n");

                return sock.sendMessage(from, {
                    text: `📢 *${args.join(" ") || "Attention everyone!"}*\n\n╭━━〔 MEMBERS (${mentions.length}) 〕━━╮\n${body}\n╰━━━━━━━━━━━━━━━━━╯`,
                    mentions
                }, { quoted: msg });
            }, { needBotAdmin: false });
        }
    },
    {
        name: "hidetag",
        aliases: ["notify"],
        async execute(sock, from, args, msg, extra = {}) {
            return guarded(sock, from, msg, extra, async () => {
                const metadata = await sock.groupMetadata(from);
                const mentions = (metadata.participants || []).map(p => p.id).filter(Boolean);
                return sock.sendMessage(from, {
                    text: args.join(" ") || "📣",
                    mentions
                }, { quoted: msg });
            }, { needBotAdmin: false });
        }
    },
    {
        name: "groupinfo",
        aliases: ["ginfo"],
        async execute(sock, from, args, msg) {
            if (!String(from || "").endsWith("@g.us")) {
                return say(sock, from, msg, "❌ This command only works in groups.");
            }

            try {
                const metadata = await sock.groupMetadata(from);
                const participants = metadata.participants || [];
                const admins = participants.filter(p => p.admin).length;

                return say(sock, from, msg, box("GROUP INFO", [
                    `📛 *Name:* ${metadata.subject || "Unknown"}`,
                    `👥 *Members:* ${participants.length}`,
                    `👑 *Admins:* ${admins}`,
                    `📅 *Created:* ${metadata.creation ? new Date(metadata.creation * 1000).toLocaleDateString("en-GB") : "Unknown"}`,
                    `📝 *About:* ${(metadata.desc || "None").slice(0, 200)}`
                ]));
            } catch (error) {
                console.error("[GROUPINFO]", error);
                return say(sock, from, msg, "❌ Could not retrieve group information.");
            }
        }
    },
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
                    .filter(p => p.admin)
                    .map(p => p.id)
                    .filter(Boolean);

                return say(sock, from, msg,
                    `👑 *Group admins (${admins.length})*\n\n` +
                    admins.map(id => `• @${displayUserTag(id, metadata)}`).join("\n"),
                    { mentions: admins }
                );
            } catch (error) {
                console.error("[ADMINS]", error);
                return say(sock, from, msg, "❌ Could not retrieve the admin list.");
            }
        }
    },
    {
        name: "link",
        aliases: ["invite", "grouplink"],
        async execute(sock, from, args, msg, extra = {}) {
            return guarded(sock, from, msg, extra, async () => {
                const code = await sock.groupInviteCode(from);
                return say(sock, from, msg, `🔗 *Group link*\nhttps://chat.whatsapp.com/${code}`);
            });
        }
    },
    {
        name: "revoke",
        aliases: ["resetlink"],
        async execute(sock, from, args, msg, extra = {}) {
            return guarded(sock, from, msg, extra, async () => {
                const code = await sock.groupRevokeInvite(from);
                return say(sock, from, msg, `✅ Old link cancelled.\n🔗 New link: https://chat.whatsapp.com/${code}`);
            });
        }
    },
    {
        name: "setname",
        async execute(sock, from, args, msg, extra = {}) {
            const subject = args.join(" ").trim();
            if (!subject) return say(sock, from, msg, `❌ ${config.PREFIX}setname <new group name>`);

            return guarded(sock, from, msg, extra, async () => {
                await sock.groupUpdateSubject(from, subject);
                return say(sock, from, msg, "✅ Group name updated.");
            });
        }
    },
    {
        name: "setdesc",
        async execute(sock, from, args, msg, extra = {}) {
            const description = args.join(" ").trim();
            if (!description) return say(sock, from, msg, `❌ ${config.PREFIX}setdesc <new description>`);

            return guarded(sock, from, msg, extra, async () => {
                await sock.groupUpdateDescription(from, description);
                return say(sock, from, msg, "✅ Group description updated.");
            });
        }
    },

    // Group-wide lock; individual-member mute is handled by the advanced .mute command.
    {
        name: "close",
        async execute(sock, from, args, msg, extra = {}) {
            return guarded(sock, from, msg, extra, async () => {
                await sock.groupSettingUpdate(from, "announcement");
                return say(sock, from, msg, "🔇 Group closed. Only admins can send messages.");
            });
        }
    },
    {
        name: "open",
        async execute(sock, from, args, msg, extra = {}) {
            return guarded(sock, from, msg, extra, async () => {
                await sock.groupSettingUpdate(from, "not_announcement");
                return say(sock, from, msg, "🔊 Group opened. Everyone can send messages.");
            });
        }
    },
    {
        name: "add",
        async execute(sock, from, args, msg, extra = {}) {
            const target = targetOf(args, msg);
            if (!target) return say(sock, from, msg, `❌ ${config.PREFIX}add 2547XXXXXXXX`);

            return guarded(sock, from, msg, extra, async () => {
                const result = await sock.groupParticipantsUpdate(from, [target], "add");
                const status = result?.[0]?.status;
                const added = status === "200" || status === 200;

                return say(sock, from, msg,
                    added
                        ? `✅ Added @${jidNum(target)}`
                        : `⚠️ Could not add @${jidNum(target)}. Their privacy settings may block it; try sending them the group link.`,
                    { mentions: [target] }
                );
            });
        }
    },
    {
        name: "del",
        aliases: ["delete"],
        async execute(sock, from, args, msg, extra = {}) {
            const context = msg?.message?.extendedTextMessage?.contextInfo;
            if (!context?.stanzaId) {
                return say(sock, from, msg, `❌ Reply to the message you want deleted with ${config.PREFIX}del`);
            }

            return guarded(sock, from, msg, extra, async () =>
                sock.sendMessage(from, {
                    delete: {
                        remoteJid: from,
                        fromMe: Boolean(context.fromMe),
                        id: context.stanzaId,
                        participant: context.participant
                    }
                }, { quoted: msg })
            );
        }
    },
    {
        name: "poll",
        async execute(sock, from, args, msg) {
            const parts = args.join(" ").split("|").map(value => value.trim()).filter(Boolean);
            if (parts.length < 3) {
                return say(sock, from, msg, `❌ ${config.PREFIX}poll Best food? | Pizza | Burger | Rice`);
            }

            return sock.sendMessage(from, {
                poll: {
                    name: parts[0],
                    values: parts.slice(1, 13),
                    selectableCount: 1
                }
            }, { quoted: msg });
        }
    },
    {
        name: "leave",
        async execute(sock, from, args, msg, extra = {}) {
            if (!String(from || "").endsWith("@g.us")) {
                return say(sock, from, msg, "❌ This command only works in groups.");
            }

            const sender = extra.sender || msg?.key?.participant || msg?.key?.remoteJid || "";
            if (!isOwner(sender, extra)) return say(sock, from, msg, "❌ Owner only.");

            await say(sock, from, msg, "👋 Goodbye everyone!");
            return sock.groupLeave(from);
        }
    }
];
