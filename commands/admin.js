
"use strict";

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const { getMediaTarget, download } = require("../utils/media");
const { box } = require("../utils/helpers");
const {
    findParticipant,
    tryFetchProfilePictureUrl,
    displayUserTag
} = require("../utils/jidHelper");

const say = (sock, from, msg, text, extra = {}) =>
    sock.sendMessage(from, { text, ...extra }, { quoted: msg });

const who = (msg, extra) =>
    extra.sender || msg.key.participant || msg.key.remoteJid;

function rawTarget(args, msg) {
    const ctx = msg.message?.extendedTextMessage?.contextInfo;
    const digits = args[0]?.replace(/\D/g, "");

    return ctx?.mentionedJid?.[0] ||
        ctx?.participant ||
        (digits && digits.length >= 8
            ? digits + "@s.whatsapp.net"
            : null);
}

async function extractTarget(args, msg, groupMetadata) {
    const raw = rawTarget(args, msg);
    if (!raw) return null;

    if (!groupMetadata?.participants) return raw;

    const match = findParticipant(groupMetadata.participants, raw);
    return match?.id || match?.lid || raw;
}

async function getGroupMetadataSafe(sock, from) {
    if (!from.endsWith("@g.us")) return null;

    try {
        return await sock.groupMetadata(from);
    } catch {
        return null;
    }
}

function ownerSwitch(name, icon, label, note) {
    return {
        name,
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const key = `${extra.sessionOwner}_${name}`;
            const current = Boolean(settingsStore.get(key, false));
            const option = String(args[0] || "").toLowerCase();

            if (option && !["on", "off"].includes(option)) {
                return say(sock, from, msg,
                    `❌ Use: ${config.PREFIX}${name} on | off`);
            }

            const value = option === "on" ? true :
                option === "off" ? false : !current;

            settingsStore.set(key, value);

            return say(sock, from, msg,
                `${icon} ${label}: *${value ? "ON" : "OFF"}*` +
                (note ? `\n_${note}_` : ""));
        }
    };
}

module.exports = [
    {
        name: "mode",
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const key = `${extra.sessionOwner}_mode`;
            const current = settingsStore.get(key, "public");
            const wanted = String(args[0] || "").toLowerCase();

            if (!["public", "private"].includes(wanted)) {
                return say(sock, from, msg, box("BOT MODE", [
                    `🛡️ *Now:* ${String(current).toUpperCase()}`,
                    "🌍 *public* – everyone can use the bot",
                    "🔒 *private* – only the owner can use it",
                    `✏️ ${config.PREFIX}mode public  or  ${config.PREFIX}mode private`
                ]));
            }

            settingsStore.set(key, wanted);
            return say(sock, from, msg,
                wanted === "public"
                    ? "🌍 Mode: *PUBLIC*. Everyone can use the bot."
                    : "🔒 Mode: *PRIVATE*. Only you can use the bot now.");
        }
    },

    {
        name: "settings",
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const on = key =>
                settingsStore.get(`${extra.sessionOwner}_${key}`, false)
                    ? "ON ✅" : "OFF ❌";

            return say(sock, from, msg, box("BOT SETTINGS", [
                `🛡️ *Mode:* ${String(settingsStore.get(`${extra.sessionOwner}_mode`, "public")).toUpperCase()}`,
                `🔑 *Prefix:* ${config.PREFIX}`,
                `👀 *Auto-read:* ${on("autoread")}`,
                `🟢 *Always online:* ${on("alwaysonline")}`,
                `📝 *Auto-bio:* ${on("autobio")}`
            ]));
        }
    },

    {
        name: "setprefix",
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            if (!args[0] || args[0].length > 3) {
                return say(sock, from, msg,
                    `❌ Usage: ${config.PREFIX}setprefix <1-3 symbols> e.g. ${config.PREFIX}setprefix !`);
            }

            config.PREFIX = args[0];
            return say(sock, from, msg,
                `✅ Prefix changed to: *${args[0]}*\n_This lasts until the bot restarts. To keep it, set PREFIX in your hosting variables._`);
        }
    },

    ownerSwitch("autoread", "👀", "Auto-read", "Marks incoming messages as read."),
    ownerSwitch("alwaysonline", "🟢", "Always online", "Keeps your number showing as online."),
    ownerSwitch("autobio", "📝", "Auto-bio", "Changes your About text every hour."),
    ownerSwitch("antidelete", "🗑️", "Antidelete", "Resends deleted messages where supported."),
    ownerSwitch("autoreact", "💫", "Auto-react", "Auto-reacts to incoming messages."),

    {
        name: "broadcast",
        aliases: ["bc"],
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const text = args.join(" ").trim();
            if (!text) {
                return say(sock, from, msg,
                    `❌ ${config.PREFIX}broadcast <message>`);
            }

            try {
                const groups = await sock.groupFetchAllParticipating();
                const ids = Object.keys(groups || {});
                await say(sock, from, msg,
                    `📣 Sending your broadcast to ${ids.length} groups...`);

                let sent = 0;
                for (const id of ids) {
                    try {
                        await sock.sendMessage(id, {
                            text: `📢 *BROADCAST*\n\n${text}`
                        });
                        sent++;
                    } catch (error) {
                        console.error(`[BROADCAST] Failed for ${id}:`, error.message);
                    }
                    await new Promise(resolve => setTimeout(resolve, 2500));
                }

                return say(sock, from, msg,
                    `✅ Broadcast sent to ${sent} of ${ids.length} groups.`);
            } catch (error) {
                console.error("[BROADCAST]", error);
                return say(sock, from, msg, "❌ Broadcast failed.");
            }
        }
    },

    {
        name: "block",
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const metadata = await getGroupMetadataSafe(sock, from);
            const target = await extractTarget(args, msg, metadata) ||
                (from.endsWith("@g.us") ? null : from);

            if (!target) {
                return say(sock, from, msg,
                    `❌ Reply to someone or provide a number: ${config.PREFIX}block 2547XXXXXXXX`);
            }

            try {
                await sock.updateBlockStatus(target, "block");
                return say(sock, from, msg,
                    `🚫 Blocked @${displayUserTag(target, metadata)}`,
                    { mentions: [target] });
            } catch (error) {
                console.error("[BLOCK]", error);
                return say(sock, from, msg, "❌ Could not block that number.");
            }
        }
    },

    {
        name: "unblock",
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const metadata = await getGroupMetadataSafe(sock, from);
            const target = await extractTarget(args, msg, metadata) ||
                (from.endsWith("@g.us") ? null : from);

            if (!target) {
                return say(sock, from, msg,
                    `❌ Reply to someone or provide a number: ${config.PREFIX}unblock 2547XXXXXXXX`);
            }

            try {
                await sock.updateBlockStatus(target, "unblock");
                return say(sock, from, msg,
                    `✅ Unblocked @${displayUserTag(target, metadata)}`,
                    { mentions: [target] });
            } catch (error) {
                console.error("[UNBLOCK]", error);
                return say(sock, from, msg, "❌ Could not unblock that number.");
            }
        }
    },

    {
        name: "setbio",
        aliases: ["setstatus"],
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const status = args.join(" ").trim();
            if (!status) {
                return say(sock, from, msg,
                    `❌ Usage: ${config.PREFIX}setbio <new About text>`);
            }

            try {
                await sock.updateProfileStatus(status.slice(0, 139));
                return say(sock, from, msg, "✅ Your About text was updated.");
            } catch (error) {
                console.error("[SETBIO]", error);
                return say(sock, from, msg, "❌ Could not update the About text.");
            }
        }
    },

    {
        name: "setpp",
        aliases: ["setdp"],
        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const target = getMediaTarget(msg);
            if (!target || target.kind !== "image") {
                return say(sock, from, msg,
                    `❌ Reply to a photo with ${config.PREFIX}setpp`);
            }

            try {
                const buffer = await download(sock, target);
                await sock.updateProfilePicture(sock.user.id, buffer);
                return say(sock, from, msg, "✅ Profile picture updated.");
            } catch (error) {
                console.error("[SETPP]", error);
                return say(sock, from, msg, "❌ Could not update the profile picture.");
            }
        }
    },

    {
        name: "getpp",
        aliases: ["pp", "profilepic"],
        async execute(sock, from, args, msg, extra = {}) {
            const metadata = await getGroupMetadataSafe(sock, from);
            const target = await extractTarget(args, msg, metadata) || who(msg, extra);

            try {
                const found = await tryFetchProfilePictureUrl(sock, target, metadata);
                if (!found?.url) throw new Error("No profile picture available");

                return sock.sendMessage(from, {
                    image: { url: found.url },
                    caption: `🖼️ Profile picture of @${displayUserTag(target, metadata)}`,
                    mentions: [target]
                }, { quoted: msg });
            } catch (error) {
                return say(sock, from, msg,
                    "❌ No profile picture found (it may be private or not set).");
            }
        }
    }
];
