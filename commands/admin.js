
"use strict";

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const groupSettings = require("../utils/groupSettingsStore");
const { isOwner, isAdmin, isBotAdmin } = require("../utils/auth");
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

function nextValue(arg, current) {
    const value = String(arg || "").toLowerCase();

    if (value === "on") return true;
    if (value === "off") return false;

    return !current;
}

function ownerSwitch(name, icon, label, note) {
    return {
        name,

        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const key = `${extra.sessionOwner}_${name}`;
            const value = nextValue(args[0], settingsStore.get(key, false));

            settingsStore.set(key, value);

            return say(
                sock,
                from,
                msg,
                `${icon} ${label}: *${value ? "ON" : "OFF"}*` +
                (note ? `\n_${note}_` : "")
            );
        }
    };
}

function groupSwitch(name, label, defaultOn = false, settingKey = name) {
    return {
        name,

        async execute(sock, from, args, msg, extra = {}) {
            if (!from.endsWith("@g.us")) {
                return say(sock, from, msg, "❌ Group only.");
            }

            const sender = who(msg, extra);

            if (
                !isOwner(sender, extra) &&
                !(await isAdmin(sock, from, sender))
            ) {
                return say(sock, from, msg, "❌ Admin/Owner only.");
            }

            const value = nextValue(
                args[0],
                groupSettings.get(from, settingKey, defaultOn)
            );

            groupSettings.set(from, settingKey, value);

            return say(
                sock,
                from,
                msg,
                `🛡️ ${label}: *${value ? "ON" : "OFF"}*`
            );
        }
    };
}

function memberAction(name, action, doneText) {
    return {
        name,

        async execute(sock, from, args, msg, extra = {}) {
            if (!from.endsWith("@g.us")) {
                return say(sock, from, msg, "❌ Group only.");
            }

            const sender = who(msg, extra);

            if (
                !isOwner(sender, extra) &&
                !(await isAdmin(sock, from, sender))
            ) {
                return say(sock, from, msg, "❌ Admin only.");
            }

            if (!(await isBotAdmin(sock, from))) {
                return say(
                    sock,
                    from,
                    msg,
                    "❌ Make me a group admin first, then try again."
                );
            }

            const groupMetadata = await getGroupMetadataSafe(sock, from);
            const target = await extractTarget(args, msg, groupMetadata);

            if (!target) {
                return say(
                    sock,
                    from,
                    msg,
                    `❌ Mention or reply to a user: ${config.PREFIX}${name} @user`
                );
            }

            try {
                await sock.groupParticipantsUpdate(
                    from,
                    [target],
                    action
                );

                return say(
                    sock,
                    from,
                    msg,
                    `✅ ${doneText} @${displayUserTag(target, groupMetadata)}`,
                    { mentions: [target] }
                );
            } catch {
                return say(
                    sock,
                    from,
                    msg,
                    "❌ WhatsApp refused that action."
                );
            }
        }
    };
}

function antilinkCommand() {
    return {
        name: "antilink",
        aliases: ["nolink"],

        async execute(sock, from, args, msg, extra = {}) {
            if (!from.endsWith("@g.us")) {
                return say(sock, from, msg, "❌ Group only.");
            }

            const sender = who(msg, extra);

            if (
                !isOwner(sender, extra) &&
                !(await isAdmin(sock, from, sender))
            ) {
                return say(sock, from, msg, "❌ Admin/Owner only.");
            }

            const sub = String(args[0] || "status").toLowerCase();

            const currentAction = String(
                groupSettings.get(from, "antilinkAction", "delete")
            ).toLowerCase();

            const actionLabel = {
                delete: "Delete message",
                kick: "Delete message + remove sender",
                warn: "Delete message + issue warning"
            }[currentAction] || "Delete message";

            const maxWarnings =
                Number(require("../config").maxWarnings) || 3;

            if (sub === "status") {
                const state = groupSettings.get(from, "antilink", false);

                return say(
                    sock,
                    from,
                    msg,
                    `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
                    `┃ 🔗 Antilink: *${state ? "ON ✅" : "OFF ❌"}*\n` +
                    `┃ ⚙️ Action: *${actionLabel}*\n` +
                    `┃ ⚠️ Warning limit: *${maxWarnings}*\n` +
                    `╰━━━━━━━━━━━━━━━━⬣\n\n` +
                    `Usage: ${config.PREFIX}antilink on | off | delete | kick | warn`
                );
            }

            if (sub === "on") {
                groupSettings.set(from, "antilink", true);

                return say(
                    sock,
                    from,
                    msg,
                    `🔗 Antilink: *ON* ✅\n⚙️ Action: *${actionLabel}*`
                );
            }

            if (sub === "off") {
                groupSettings.set(from, "antilink", false);

                return say(
                    sock,
                    from,
                    msg,
                    "🔗 Antilink: *OFF* ❌\nLinks are now allowed in this group."
                );
            }

            if (["delete", "kick", "warn"].includes(sub)) {
                groupSettings.set(from, "antilink", true);
                groupSettings.set(from, "antilinkAction", sub);

                const labels = {
                    delete: "Delete message",
                    kick: "Delete message + remove sender",
                    warn: "Delete message + issue warning"
                };

                return say(
                    sock,
                    from,
                    msg,
                    `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
                    `┃ 🔗 Antilink: *ON* ✅\n` +
                    `┃ ⚙️ Action: *${labels[sub]}*\n` +
                    (
                        sub === "warn"
                            ? `┃ ⚠️ Removal after: *${maxWarnings} warnings*\n`
                            : ""
                    ) +
                    `╰━━━━━━━━━━━━━━━━⬣` +
                    (
                        sub === "kick"
                            ? "\n\n_I must be a group admin to remove members._"
                            : ""
                    )
                );
            }

            return say(
                sock,
                from,
                msg,
                `❌ Use: ${config.PREFIX}antilink on | off | delete | kick | warn`
            );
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
            const wanted = (args[0] || "").toLowerCase();

            if (!["public", "private"].includes(wanted)) {
                return say(
                    sock,
                    from,
                    msg,
                    box("BOT MODE", [
                        `🛡️ *Now:* ${current.toUpperCase()}`,
                        "🌍 *public* – everyone can use the bot",
                        "🔒 *private* – only the owner can use it; everyone else is ignored",
                        `✏️ ${config.PREFIX}mode public  or  ${config.PREFIX}mode private`
                    ])
                );
            }

            settingsStore.set(key, wanted);

            return say(
                sock,
                from,
                msg,
                wanted === "public"
                    ? "🌍 Mode: *PUBLIC*. Everyone can use the bot."
                    : "🔒 Mode: *PRIVATE*. Only you can use the bot now."
            );
        }
    },

    {
        name: "settings",

        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const on = key =>
                settingsStore.get(
                    `${extra.sessionOwner}_${key}`,
                    false
                ) ? "ON ✅" : "OFF ❌";

            return say(
                sock,
                from,
                msg,
                box("BOT SETTINGS", [
                    `🛡️ *Mode:* ${settingsStore.get(`${extra.sessionOwner}_mode`, "public").toUpperCase()}`,
                    `🔑 *Prefix:* ${config.PREFIX}`,
                    `👀 *Auto-read:* ${on("autoread")}`,
                    `🟢 *Always online:* ${on("alwaysonline")}`,
                    `📝 *Auto-bio:* ${on("autobio")}`
                ])
            );
        }
    },

    {
        name: "setprefix",

        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            if (!args[0] || args[0].length > 3) {
                return say(
                    sock,
                    from,
                    msg,
                    `❌ Usage: ${config.PREFIX}setprefix <1-3 symbols> e.g. ${config.PREFIX}setprefix !`
                );
            }

            config.PREFIX = args[0];

            return say(
                sock,
                from,
                msg,
                `✅ Prefix changed to: *${args[0]}*\n_This lasts until the bot restarts. To keep it, set PREFIX on Render._`
            );
        }
    },

    ownerSwitch(
        "autoread",
        "👀",
        "Auto-read",
        "Marks incoming messages as read."
    ),

    ownerSwitch(
        "alwaysonline",
        "🟢",
        "Always online",
        "Keeps your number showing as online."
    ),

    ownerSwitch(
        "autobio",
        "📝",
        "Auto-bio",
        "Changes your About text every hour."
    ),

    ownerSwitch(
        "antidelete",
        "🗑️",
        "Antidelete",
        "Resends anything deleted in your chats back to you."
    ),

    ownerSwitch(
        "autoreact",
        "💫",
        "Auto-react",
        "Auto-reacts to incoming messages."
    ),

    {
        name: "broadcast",
        aliases: ["bc"],

        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const text = args.join(" ");

            if (!text) {
                return say(
                    sock,
                    from,
                    msg,
                    `❌ ${config.PREFIX}broadcast <message>`
                );
            }

            try {
                const ids = Object.keys(
                    await sock.groupFetchAllParticipating()
                );

                await say(
                    sock,
                    from,
                    msg,
                    `📣 Sending to ${ids.length} groups...`
                );

                let sent = 0;

                for (const id of ids) {
                    try {
                        await sock.sendMessage(id, {
                            text: `📢 *BROADCAST*\n\n${text}`
                        });
                        sent++;
                    } catch {}

                    await new Promise(resolve =>
                        setTimeout(resolve, 2500)
                    );
                }

                return say(
                    sock,
                    from,
                    msg,
                    `✅ Broadcast sent to ${sent} of ${ids.length} groups.`
                );
            } catch {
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

            const groupMetadata = await getGroupMetadataSafe(sock, from);
            const target =
                (await extractTarget(args, msg, groupMetadata)) ||
                (from.endsWith("@g.us") ? null : from);

            if (!target) {
                return say(
                    sock,
                    from,
                    msg,
                    `❌ Reply to someone or give a number: ${config.PREFIX}block 2547XXXXXXXX`
                );
            }

            try {
                await sock.updateBlockStatus(target, "block");

                return say(
                    sock,
                    from,
                    msg,
                    `🚫 Blocked @${displayUserTag(target, groupMetadata)}`,
                    { mentions: [target] }
                );
            } catch {
                return say(
                    sock,
                    from,
                    msg,
                    "❌ Could not block that number."
                );
            }
        }
    },

    {
        name: "unblock",

        async execute(sock, from, args, msg, extra = {}) {
            if (!isOwner(who(msg, extra), extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const groupMetadata = await getGroupMetadataSafe(sock, from);
            const target =
                (await extractTarget(args, msg, groupMetadata)) ||
                (from.endsWith("@g.us") ? null : from);

            if (!target) {
                return say(
                    sock,
                    from,
                    msg,
                    `❌ Reply to someone or give a number: ${config.PREFIX}unblock 2547XXXXXXXX`
                );
            }

            try {
                await sock.updateBlockStatus(target, "unblock");

                return say(
                    sock,
                    from,
                    msg,
                    `✅ Unblocked @${displayUserTag(target, groupMetadata)}`,
                    { mentions: [target] }
                );
            } catch {
                return say(
                    sock,
                    from,
                    msg,
                    "❌ Could not unblock that number."
                );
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

            if (!args.length) {
                return say(
                    sock,
                    from,
                    msg,
                    `❌ ${config.PREFIX}setbio <new About text>`
                );
            }

            try {
                await sock.updateProfileStatus(
                    args.join(" ").slice(0, 139)
                );

                return say(
                    sock,
                    from,
                    msg,
                    "✅ Your About text was updated."
                );
            } catch {
                return say(
                    sock,
                    from,
                    msg,
                    "❌ Could not update the About text."
                );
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
                return say(
                    sock,
                    from,
                    msg,
                    `❌ Reply to a photo with ${config.PREFIX}setpp`
                );
            }

            try {
                const buffer = await download(sock, target);
                await sock.updateProfilePicture(sock.user.id, buffer);

                return say(
                    sock,
                    from,
                    msg,
                    "✅ Profile picture updated."
                );
            } catch {
                return say(
                    sock,
                    from,
                    msg,
                    "❌ Could not update the profile picture."
                );
            }
        }
    },

    {
        name: "getpp",
        aliases: ["pp", "profilepic"],

        async execute(sock, from, args, msg, extra = {}) {
            const groupMetadata = await getGroupMetadataSafe(sock, from);
            const target =
                (await extractTarget(args, msg, groupMetadata)) ||
                who(msg, extra);

            try {
                const found = await tryFetchProfilePictureUrl(
                    sock,
                    target,
                    groupMetadata
                );

                const url = found?.url;
                if (!url) throw new Error("No profile picture");

                return sock.sendMessage(
                    from,
                    {
                        image: { url },
                        caption: `🖼️ Profile picture of @${displayUserTag(target, groupMetadata)}`,
                        mentions: [target]
                    },
                    { quoted: msg }
                );
            } catch {
                return say(
                    sock,
                    from,
                    msg,
                    "❌ No profile picture found (it may be private or not set)."
                );
            }
        }
    },

    antilinkCommand(),

    // The advanced .antispam command is registered from
    // extra-commands/admin/antispam.js. It is intentionally
    // not registered here, preventing the basic switch from
    // shadowing the advanced command.

    groupSwitch("antitag", "Antitag"),
    groupSwitch("antiviewonce", "Anti-view-once"),
    groupSwitch("antisticker", "Antisticker"),
    groupSwitch("antigif", "Antigif"),
    groupSwitch("antiimage", "Antiimage"),
    groupSwitch("antiaudio", "Antiaudio"),
    groupSwitch("anticontact", "Anticontact"),
    groupSwitch("antibadword", "Antibadword"),

    memberAction("promote", "promote", "Promoted"),
    memberAction("demote", "demote", "Demoted"),
    memberAction("kick", "remove", "Removed")
];
