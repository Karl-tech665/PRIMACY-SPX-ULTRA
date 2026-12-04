
"use strict";

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const { pickMedia, findQuotedContext } = require("../utils/media");

const MAX_SIZE_MB = 50;

const DEFAULT_SHOW_SENDER = false;
const DEFAULT_SHOW_FILE = false;
const DEFAULT_SHOW_ORIGINAL = false;

const quietLogger = {
    level: "silent",
    child() { return this; },
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {}
};

function say(sock, chatId, msg, text) {
    return sock.sendMessage(
        chatId,
        { text },
        { quoted: msg }
    );
}

function cleanNumber(value) {
    return String(value || "")
        .split("@")[0]
        .split(":")[0]
        .replace(/\D/g, "");
}

function extractViewOnceMedia(message) {
    if (!message) return null;

    let current = message;
    let viewOnceWrapper = false;

    const wrapperKeys = [
        "ephemeralMessage",
        "viewOnceMessage",
        "viewOnceMessageV2",
        "viewOnceMessageV2Extension",
        "documentWithCaptionMessage"
    ];

    for (let i = 0; i < 10 && current; i++) {
        let next = null;

        for (const key of wrapperKeys) {
            if (current[key]?.message) {
                if (key.startsWith("viewOnceMessage")) {
                    viewOnceWrapper = true;
                }

                next = current[key].message;
                break;
            }
        }

        if (!next) break;

        current = next;
    }

    const media = pickMedia(current);

    if (
        !media ||
        !["image", "video", "audio"].includes(media.kind)
    ) {
        return null;
    }

    if (!viewOnceWrapper && !media.node.viewOnce) {
        return null;
    }

    return {
        type: media.kind,
        node: media.node
    };
}

function getPreferences(chatId) {
    const all = settingsStore.get("vv_preferences", {});

    const saved = all && typeof all === "object"
        ? all[chatId]
        : null;

    return {
        customCaption:
            saved?.customCaption ??
            `*Retrieved by ${config.BOT_NAME}*`,

        showSenderInfo:
            saved?.showSenderInfo ?? DEFAULT_SHOW_SENDER,

        showFileInfo:
            saved?.showFileInfo ?? DEFAULT_SHOW_FILE,

        showOriginalCaption:
            saved?.showOriginalCaption ?? DEFAULT_SHOW_ORIGINAL
    };
}

function savePreferences(chatId, preferences) {
    const all = settingsStore.get("vv_preferences", {});

    const next = all && typeof all === "object"
        ? { ...all }
        : {};

    next[chatId] = preferences;

    settingsStore.set("vv_preferences", next);
}

function buildCaption(preferences, mediaInfo, senderNumber) {
    const parts = [];

    if (preferences.customCaption) {
        parts.push(preferences.customCaption);
    }

    if (preferences.showSenderInfo && senderNumber) {
        parts.push(`Sender: ${senderNumber}`);
    }

    if (preferences.showFileInfo) {
        parts.push(`Type: ${mediaInfo.type}`);
    }

    if (
        preferences.showOriginalCaption &&
        mediaInfo.node.caption
    ) {
        parts.push(
            `Original caption: ${mediaInfo.node.caption}`
        );
    }

    return parts.join("\n");
}

function makeQuotedMessage(msg, context) {
    return {
        key: {
            remoteJid:
                context.remoteJid || msg.key.remoteJid,

            id: context.stanzaId,

            participant: context.participant,

            fromMe: Boolean(context.fromMe)
        },

        message: context.quotedMessage
    };
}

async function downloadQuotedMedia(sock, quotedMessage) {
    const reuploadRequest =
        typeof sock?.updateMediaMessage === "function"
            ? sock.updateMediaMessage.bind(sock)
            : undefined;

    return downloadMediaMessage(
        quotedMessage,
        "buffer",
        {},
        {
            logger: quietLogger,
            ...(reuploadRequest ? { reuploadRequest } : {})
        }
    );
}

module.exports = {
    name: "vv",
    aliases: [
        "viewonce",
        "reveal",
        "readviewonce"
    ],
    description: "Retrieve view-once media from a quoted message",
    category: "utility",

    async execute(sock, from, args, msg, extra = {}) {
        const sender =
            extra.sender ||
            msg?.key?.participant ||
            msg?.key?.remoteJid;

        if (!isOwner(sender, extra)) {
            return say(sock, from, msg, "❌ Owner only.");
        }

        const chatId = msg?.key?.remoteJid || from;

        const subCommand = String(
            args[0] || ""
        ).toLowerCase();

        const preferences = getPreferences(chatId);

        const prefix =
            extra.prefix || config.PREFIX || ".";

        // Caption settings
        if (subCommand === "caption") {
            const action = String(
                args[1] || ""
            ).toLowerCase();

            if (action === "set") {
                const value = args.slice(2).join(" ");

                if (!value) {
                    return say(
                        sock,
                        from,
                        msg,
                        `Usage: ${prefix}vv caption set <text|none>`
                    );
                }

                preferences.customCaption =
                    value.toLowerCase() === "none"
                        ? ""
                        : value;

                savePreferences(chatId, preferences);

                return say(
                    sock,
                    from,
                    msg,
                    `✅ VV caption ${
                        preferences.customCaption
                            ? "updated"
                            : "disabled"
                    }.`
                );
            }

            if (action === "default") {
                preferences.customCaption =
                    `*Retrieved by ${config.BOT_NAME}*`;

                savePreferences(chatId, preferences);

                return say(
                    sock,
                    from,
                    msg,
                    "✅ VV caption restored to default."
                );
            }

            if (action === "show") {
                return say(
                    sock,
                    from,
                    msg,
                    `Current caption: ${
                        preferences.customCaption || "Disabled"
                    }`
                );
            }

            return say(sock, from, msg, [
                `*${prefix}vv caption set <text>*`,
                `*${prefix}vv caption set none*`,
                `*${prefix}vv caption default*`,
                `*${prefix}vv caption show*`
            ].join("\n"));
        }

        // Optional information settings
        if (subCommand === "info") {
            const action = String(
                args[1] || ""
            ).toLowerCase();

            const type = String(
                args[2] || ""
            ).toLowerCase();

            if (action === "status") {
                return say(sock, from, msg, [
                    `Sender info: ${
                        preferences.showSenderInfo ? "ON" : "OFF"
                    }`,
                    `File info: ${
                        preferences.showFileInfo ? "ON" : "OFF"
                    }`,
                    `Original caption: ${
                        preferences.showOriginalCaption ? "ON" : "OFF"
                    }`
                ].join("\n"));
            }

            if (
                !["on", "off"].includes(action) ||
                !["sender", "file", "original"].includes(type)
            ) {
                return say(sock, from, msg, [
                    `Usage: ${prefix}vv info on|off sender|file|original`,
                    `${prefix}vv info status`
                ].join("\n"));
            }

            const enabled = action === "on";

            if (type === "sender") {
                preferences.showSenderInfo = enabled;
            }

            if (type === "file") {
                preferences.showFileInfo = enabled;
            }

            if (type === "original") {
                preferences.showOriginalCaption = enabled;
            }

            savePreferences(chatId, preferences);

            return say(
                sock,
                from,
                msg,
                `✅ VV ${type} info ${action.toUpperCase()}.`
            );
        }

        // Preferences display
        if (["settings", "prefs"].includes(subCommand)) {
            return say(sock, from, msg, [
                "╭━━〔 ⚙️ *VV SETTINGS* 〕━━⬣",
                `┃ Caption: ${
                    preferences.customCaption || "Disabled"
                }`,
                `┃ Sender info: ${
                    preferences.showSenderInfo ? "ON" : "OFF"
                }`,
                `┃ File info: ${
                    preferences.showFileInfo ? "ON" : "OFF"
                }`,
                `┃ Original caption: ${
                    preferences.showOriginalCaption ? "ON" : "OFF"
                }`,
                "╰━━━━━━━━━━━━━━━━━━⬣"
            ].join("\n"));
        }

        // Help and cache commands
        if (["help", "clean", "clear"].includes(subCommand)) {
            if (
                subCommand === "clean" ||
                subCommand === "clear"
            ) {
                return say(
                    sock,
                    from,
                    msg,
                    "ℹ️ VV does not keep a separate temporary media cache; there are no cached files to clear."
                );
            }

            return say(sock, from, msg, [
                "╭━━〔 👁️ *VIEW-ONCE (VV)* 〕━━⬣",
                `┃ Reply directly to a view-once photo, video or audio with *${prefix}vv*.`,
                `┃ ${prefix}vv here — send the retrieved media in this chat`,
                `┃ ${prefix}vv caption set <text> — set caption`,
                `┃ ${prefix}vv caption default — reset caption`,
                `┃ ${prefix}vv info on|off sender|file|original`,
                `┃ ${prefix}vv settings — show preferences`,
                "╰━━━━━━━━━━━━━━━━━━⬣"
            ].join("\n"));
        }

        // Find the replied-to message
        const context = findQuotedContext(msg?.message);

        if (!context?.quotedMessage) {
            return say(
                sock,
                from,
                msg,
                `❌ I couldn't detect the replied message. Reply directly to the view-once media with *${prefix}vv* or *${prefix}vv here*.`
            );
        }

        const mediaInfo = extractViewOnceMedia(
            context.quotedMessage
        );

        if (!mediaInfo) {
            return say(
                sock,
                from,
                msg,
                "❌ The replied message was found, but it doesn't appear to be view-once image, video or audio media."
            );
        }

        const quotedMessage = makeQuotedMessage(
            msg,
            context
        );

        const here = subCommand === "here";

        const ownerNumber = cleanNumber(
            extra.sessionOwner
        );

        const ownerJid = ownerNumber
            ? `${ownerNumber}@s.whatsapp.net`
            : cleanNumber(sender)
                ? `${cleanNumber(sender)}@s.whatsapp.net`
                : null;

        if (!here && !ownerJid) {
            return say(
                sock,
                from,
                msg,
                "❌ I couldn't identify this bot session's owner number. Use *.vv here* to send the media in this chat."
            );
        }

        const destination = here ? from : ownerJid;

        try {
            const buffer = await downloadQuotedMedia(
                sock,
                quotedMessage
            );

            if (
                !Buffer.isBuffer(buffer) ||
                buffer.length === 0
            ) {
                throw new Error(
                    "WhatsApp returned an empty media file."
                );
            }

            const sizeMB = buffer.length / (1024 * 1024);

            if (sizeMB > MAX_SIZE_MB) {
                throw new Error(
                    `The media is ${sizeMB.toFixed(1)} MB; the current VV limit is ${MAX_SIZE_MB} MB.`
                );
            }

            const senderNumber = cleanNumber(
                context.participant || context.remoteJid
            );

            const caption = buildCaption(
                preferences,
                mediaInfo,
                senderNumber
            );

            const mimetype = mediaInfo.node.mimetype || "";

            if (mediaInfo.type === "image") {
                await sock.sendMessage(destination, {
                    image: buffer,
                    ...(caption ? { caption } : {})
                });
            } else if (mediaInfo.type === "video") {
                await sock.sendMessage(destination, {
                    video: buffer,
                    ...(caption ? { caption } : {}),
                    ...(mediaInfo.node.seconds
                        ? { seconds: mediaInfo.node.seconds }
                        : {})
                });
            } else {
                await sock.sendMessage(destination, {
                    audio: buffer,
                    mimetype: mimetype || "audio/mp4",
                    ptt: Boolean(mediaInfo.node.ptt)
                });
            }

            if (!here) {
                await say(
                    sock,
                    from,
                    msg,
                    "✅ Retrieved. I sent the media to this bot session owner's private chat."
                );
            }
        } catch (error) {
            console.error(
                "[PRIMACY] VV retrieval failed:",
                error
            );

            return say(
                sock,
                from,
                msg,
                `❌ Could not retrieve that media: ${
                    error.message || "Unknown download error"
                }`
            );
        }
    }
};
