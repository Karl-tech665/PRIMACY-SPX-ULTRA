
"use strict";

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");

const {
    downloadContentFromMessage,
    downloadMediaMessage
} = require("@whiskeysockets/baileys");

const MAX_SIZE_MB = 50;

const quietLogger = {
    level: "silent",
    child() { return this; },
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {}
};

function say(sock, chat, msg, text) {
    return sock.sendMessage(chat, { text }, { quoted: msg });
}

function unwrapMessage(message) {
    let current = message;

    for (let i = 0; i < 10 && current; i++) {
        const next =
            current.ephemeralMessage?.message ||
            current.viewOnceMessage?.message ||
            current.viewOnceMessageV2?.message ||
            current.viewOnceMessageV2Extension?.message ||
            current.documentWithCaptionMessage?.message;

        if (!next) break;
        current = next;
    }

    return current;
}

function findContextInfo(message) {
    if (!message) return null;

    const content = unwrapMessage(message);

    const keys = [
        "extendedTextMessage",
        "imageMessage",
        "videoMessage",
        "audioMessage",
        "documentMessage",
        "stickerMessage"
    ];

    for (const key of keys) {
        const context = content?.[key]?.contextInfo;
        if (context?.quotedMessage) return context;
    }

    return null;
}

function extractMedia(message) {
    if (!message) return null;

    let current = message;
    let wrappedAsViewOnce = false;

    for (let i = 0; i < 10 && current; i++) {
        if (
            current.viewOnceMessage ||
            current.viewOnceMessageV2 ||
            current.viewOnceMessageV2Extension
        ) {
            wrappedAsViewOnce = true;
        }

        const next =
            current.ephemeralMessage?.message ||
            current.viewOnceMessage?.message ||
            current.viewOnceMessageV2?.message ||
            current.viewOnceMessageV2Extension?.message ||
            current.documentWithCaptionMessage?.message;

        if (!next) break;
        current = next;
    }

    for (const [key, type] of [
        ["imageMessage", "image"],
        ["videoMessage", "video"],
        ["audioMessage", "audio"]
    ]) {
        const node = current?.[key];

        if (node && (node.viewOnce || wrappedAsViewOnce)) {
            return { type, node };
        }
    }

    return null;
}

function makeQuotedMessage(msg, context) {
    if (!context?.quotedMessage) return null;

    return {
        key: {
            remoteJid: context.remoteJid || msg?.key?.remoteJid,
            id: context.stanzaId,
            participant: context.participant,
            fromMe: Boolean(context.fromMe)
        },
        message: context.quotedMessage
    };
}

function getPreferences(chat) {
    const all = settingsStore.get("vv_preferences", {});
    const saved = all && typeof all === "object" ? all[chat] : null;

    return {
        customCaption:
            saved?.customCaption ??
            `*Retrieved by ${config.BOT_NAME}*`,
        showSenderInfo: saved?.showSenderInfo ?? false,
        showFileInfo: saved?.showFileInfo ?? false,
        showOriginalCaption: saved?.showOriginalCaption ?? false
    };
}

function savePreferences(chat, preferences) {
    const all = settingsStore.get("vv_preferences", {});
    const next = all && typeof all === "object" ? { ...all } : {};

    next[chat] = preferences;
    settingsStore.set("vv_preferences", next);
}

function makeCaption(preferences, media, senderNumber) {
    const parts = [];

    if (preferences.customCaption) {
        parts.push(preferences.customCaption);
    }

    if (preferences.showSenderInfo && senderNumber) {
        parts.push(`Sender: ${senderNumber}`);
    }

    if (preferences.showFileInfo) {
        parts.push(`Type: ${media.type}`);
    }

    if (preferences.showOriginalCaption && media.node.caption) {
        parts.push(`Original caption: ${media.node.caption}`);
    }

    return parts.join("\n");
}

async function streamToBuffer(stream) {
    const chunks = [];

    for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
    }

    return Buffer.concat(chunks);
}

async function downloadDirect(media) {
    if (typeof downloadContentFromMessage !== "function") {
        throw new Error("Baileys media stream downloader is unavailable.");
    }

    const stream = await downloadContentFromMessage(
        media.node,
        media.type
    );

    return streamToBuffer(stream);
}

async function downloadFallback(sock, quotedMessage) {
    if (typeof downloadMediaMessage !== "function") {
        throw new Error("Baileys fallback downloader is unavailable.");
    }

    const options = {
        logger: quietLogger
    };

    if (typeof sock.updateMediaMessage === "function") {
        options.reuploadRequest =
            sock.updateMediaMessage.bind(sock);
    }

    return downloadMediaMessage(
        quotedMessage,
        "buffer",
        {},
        options
    );
}

async function downloadMedia(sock, quotedMessage, media) {
    try {
        return await downloadDirect(media);
    } catch (firstError) {
        console.warn(
            "[PRIMACY VV] Direct media download failed:",
            firstError.message
        );

        try {
            return await downloadFallback(sock, quotedMessage);
        } catch (secondError) {
            throw new Error(
                secondError.message || firstError.message
            );
        }
    }
}

function getSenderNumber(context) {
    const jid = String(
        context?.participant ||
        context?.remoteJid ||
        ""
    );

    return jid.split("@")[0].split(":")[0];
}

module.exports = {
    name: "vv",
    aliases: ["viewonce", "reveal", "readviewonce"],
    description: "Retrieve quoted view-once media",
    category: "utility",

    async execute(sock, from, args, msg, extra = {}) {
        const sender =
            extra.sender ||
            msg?.key?.participant ||
            msg?.key?.remoteJid;

        if (!isOwner(sender, extra)) {
            return say(sock, from, msg, "❌ Owner only.");
        }

        const prefix = extra.prefix || config.PREFIX;
        const chat = msg?.key?.remoteJid || from;
        const sub = String(args[0] || "").toLowerCase();
        const preferences = getPreferences(chat);

        if (sub === "caption") {
            const action = String(args[1] || "").toLowerCase();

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
                    value.toLowerCase() === "none" ? "" : value;

                savePreferences(chat, preferences);

                return say(
                    sock,
                    from,
                    msg,
                    `✅ VV caption ${preferences.customCaption ? "updated" : "disabled"}.`
                );
            }

            if (action === "default") {
                preferences.customCaption =
                    `*Retrieved by ${config.BOT_NAME}*`;

                savePreferences(chat, preferences);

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
                    `Current caption: ${preferences.customCaption || "Disabled"}`
                );
            }

            return say(sock, from, msg, [
                `${prefix}vv caption set <text>`,
                `${prefix}vv caption set none`,
                `${prefix}vv caption default`,
                `${prefix}vv caption show`
            ].join("\n"));
        }

        if (sub === "info") {
            const action = String(args[1] || "").toLowerCase();
            const type = String(args[2] || "").toLowerCase();

            if (action === "status") {
                return say(sock, from, msg, [
                    `Sender info: ${preferences.showSenderInfo ? "ON" : "OFF"}`,
                    `File info: ${preferences.showFileInfo ? "ON" : "OFF"}`,
                    `Original caption: ${preferences.showOriginalCaption ? "ON" : "OFF"}`
                ].join("\n"));
            }

            if (
                !["on", "off"].includes(action) ||
                !["sender", "file", "original"].includes(type)
            ) {
                return say(
                    sock,
                    from,
                    msg,
                    `Usage: ${prefix}vv info on|off sender|file|original\n${prefix}vv info status`
                );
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

            savePreferences(chat, preferences);

            return say(
                sock,
                from,
                msg,
                `✅ VV ${type} info ${action.toUpperCase()}.`
            );
        }

        if (["settings", "prefs"].includes(sub)) {
            return say(sock, from, msg, [
                "╭━━〔 ⚙️ *VV SETTINGS* 〕━━⬣",
                `┃ Caption: ${preferences.customCaption || "Disabled"}`,
                `┃ Sender info: ${preferences.showSenderInfo ? "ON" : "OFF"}`,
                `┃ File info: ${preferences.showFileInfo ? "ON" : "OFF"}`,
                `┃ Original caption: ${preferences.showOriginalCaption ? "ON" : "OFF"}`,
                "╰━━━━━━━━━━━━━━━━━━⬣"
            ].join("\n"));
        }

        if (sub === "help") {
            return say(sock, from, msg, [
                "╭━━〔 👁️ *VIEW-ONCE (VV)* 〕━━⬣",
                `┃ Reply to a view-once photo, video or audio with *${prefix}vv*`,
                `┃ ${prefix}vv here — send retrieved media in this chat`,
                `┃ ${prefix}vv caption set <text> — set caption`,
                `┃ ${prefix}vv caption default — reset caption`,
                `┃ ${prefix}vv info on|off sender|file|original`,
                `┃ ${prefix}vv settings — show preferences`,
                "╰━━━━━━━━━━━━━━━━━━⬣"
            ].join("\n"));
        }

        if (["clean", "clear"].includes(sub)) {
            return say(
                sock,
                from,
                msg,
                "ℹ️ VV does not store a separate temporary media cache."
            );
        }

        const context = findContextInfo(msg);
        const quotedMessage = makeQuotedMessage(msg, context);

        if (!quotedMessage) {
            return say(
                sock,
                from,
                msg,
                `❌ Reply directly to a view-once photo, video or audio with *${prefix}vv*.`
            );
        }

        const media = extractMedia(quotedMessage.message);

        if (!media) {
            return say(
                sock,
                from,
                msg,
                "❌ The quoted message is not a supported view-once photo, video or audio."
            );
        }

        const here = sub === "here";
        const ownerNumber = String(extra.sessionOwner || "")
            .replace(/\D/g, "");

        const destination = here
            ? from
            : ownerNumber
                ? `${ownerNumber}@s.whatsapp.net`
                : String(sender).includes("@")
                    ? sender
                    : `${String(sender).replace(/\D/g, "")}@s.whatsapp.net`;

        try {
            let buffer = await downloadMedia(
                sock,
                quotedMessage,
                media
            );

            if (!Buffer.isBuffer(buffer)) {
                buffer = Buffer.from(buffer || []);
            }

            if (!buffer.length) {
                throw new Error("The downloaded media was empty.");
            }

            const sizeMB = buffer.length / (1024 * 1024);

            if (sizeMB > MAX_SIZE_MB) {
                throw new Error(
                    `Media is larger than the ${MAX_SIZE_MB} MB limit.`
                );
            }

            const caption = makeCaption(
                preferences,
                media,
                getSenderNumber(context)
            );

            if (media.type === "image") {
                await sock.sendMessage(destination, {
                    image: buffer,
                    ...(caption ? { caption } : {})
                });
            } else if (media.type === "video") {
                await sock.sendMessage(destination, {
                    video: buffer,
                    ...(caption ? { caption } : {}),
                    ...(media.node.seconds
                        ? { seconds: media.node.seconds }
                        : {})
                });
            } else {
                await sock.sendMessage(destination, {
                    audio: buffer,
                    mimetype: media.node.mimetype || "audio/mp4",
                    ptt: Boolean(media.node.ptt)
                });
            }

            if (!here) {
                await say(
                    sock,
                    from,
                    msg,
                    "✅ Retrieved. The media was sent to this session owner's private chat."
                );
            }
        } catch (error) {
            console.error(
                "[PRIMACY VV] Media retrieval failed:",
                error
            );

            return say(
                sock,
                from,
                msg,
                `❌ VV could not retrieve the media: ${error.message || "Unknown download error"}`
            );
        }
    }
};
