
"use strict";

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const { downloadMediaMessage } = require("@whiskeysockets/baileys");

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
    return sock.sendMessage(chatId, { text }, { quoted: msg });
}

function cleanJid(jid) {
    if (!jid) return "";
    const clean = String(jid).split(":")[0];
    return clean.includes("@") ? clean : `${clean}@s.whatsapp.net`;
}

function getContextInfo(msg) {
    const content = msg?.message || {};
    const keys = [
        "extendedTextMessage",
        "imageMessage",
        "videoMessage",
        "audioMessage",
        "documentMessage"
    ];

    for (const key of keys) {
        const context = content[key]?.contextInfo;
        if (context?.quotedMessage) return context;
    }

    return null;
}

function unwrapContent(message) {
    let current = message;
    for (let i = 0; i < 8 && current; i++) {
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

function extractViewOnceMedia(message) {
    const content = unwrapContent(message);
    if (!content) return null;

    for (const [key, type] of [
        ["imageMessage", "image"],
        ["videoMessage", "video"],
        ["audioMessage", "audio"]
    ]) {
        const node = content[key];
        if (node?.viewOnce) return { type, node };
    }

    return null;
}

function isViewOnceMessage(message) {
    return Boolean(extractViewOnceMedia(message));
}

function getQuotedMessage(msg, contextInfo) {
    if (!contextInfo?.quotedMessage) return null;

    return {
        key: {
            remoteJid: contextInfo.remoteJid || msg.key.remoteJid,
            id: contextInfo.stanzaId,
            participant: contextInfo.participant,
            fromMe: Boolean(contextInfo.fromMe)
        },
        message: contextInfo.quotedMessage
    };
}

function getPreferences(chatId) {
    const all = settingsStore.get("vv_preferences", {});
    const saved = all && typeof all === "object" ? all[chatId] : null;

    return {
        customCaption: saved?.customCaption ?? `*Retrieved by ${config.BOT_NAME}*`,
        showSenderInfo: saved?.showSenderInfo ?? DEFAULT_SHOW_SENDER,
        showFileInfo: saved?.showFileInfo ?? DEFAULT_SHOW_FILE,
        showOriginalCaption: saved?.showOriginalCaption ?? DEFAULT_SHOW_ORIGINAL
    };
}

function savePreferences(chatId, preferences) {
    const all = settingsStore.get("vv_preferences", {});
    const next = all && typeof all === "object" ? { ...all } : {};
    next[chatId] = preferences;
    settingsStore.set("vv_preferences", next);
}

function buildCaption(preferences, mediaInfo, senderNumber) {
    const parts = [];

    if (preferences.customCaption) parts.push(preferences.customCaption);
    if (preferences.showSenderInfo && senderNumber) parts.push(`Sender: ${senderNumber}`);
    if (preferences.showFileInfo) parts.push(`Type: ${mediaInfo.type}`);
    if (preferences.showOriginalCaption && mediaInfo.node.caption) {
        parts.push(`Original caption: ${mediaInfo.node.caption}`);
    }

    return parts.join("\n");
}

async function downloadQuotedMedia(sock, quotedMessage) {
    const reuploadRequest = typeof sock.updateMediaMessage === "function"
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
    aliases: ["viewonce", "reveal", "readviewonce"],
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
        const subCommand = String(args[0] || "").toLowerCase();
        const preferences = getPreferences(chatId);

        if (subCommand === "caption") {
            const action = String(args[1] || "").toLowerCase();

            if (action === "set") {
                const value = args.slice(2).join(" ");
                if (!value) {
                    return say(sock, from, msg, `Usage: ${config.PREFIX}vv caption set <text|none>`);
                }

                preferences.customCaption = value.toLowerCase() === "none" ? "" : value;
                savePreferences(chatId, preferences);
                return say(sock, from, msg, `✅ VV caption ${preferences.customCaption ? "updated" : "disabled"}.`);
            }

            if (action === "default") {
                preferences.customCaption = `*Retrieved by ${config.BOT_NAME}*`;
                savePreferences(chatId, preferences);
                return say(sock, from, msg, "✅ VV caption restored to default.");
            }

            if (action === "show") {
                return say(sock, from, msg, `Current caption: ${preferences.customCaption || "Disabled"}`);
            }

            return say(sock, from, msg, [
                `*${config.PREFIX}vv caption set <text>*`,
                `*${config.PREFIX}vv caption set none*`,
                `*${config.PREFIX}vv caption default*`,
                `*${config.PREFIX}vv caption show*`
            ].join("\n"));
        }

        if (subCommand === "info") {
            const action = String(args[1] || "").toLowerCase();
            const type = String(args[2] || "").toLowerCase();

            if (action === "status") {
                return say(sock, from, msg, [
                    `Sender info: ${preferences.showSenderInfo ? "ON" : "OFF"}`,
                    `File info: ${preferences.showFileInfo ? "ON" : "OFF"}`,
                    `Original caption: ${preferences.showOriginalCaption ? "ON" : "OFF"}`
                ].join("\n"));
            }

            if (!["on", "off"].includes(action) || !["sender", "file", "original"].includes(type)) {
                return say(sock, from, msg, `Usage: ${config.PREFIX}vv info on|off sender|file|original\n${config.PREFIX}vv info status`);
            }

            const enabled = action === "on";
            if (type === "sender") preferences.showSenderInfo = enabled;
            if (type === "file") preferences.showFileInfo = enabled;
            if (type === "original") preferences.showOriginalCaption = enabled;

            savePreferences(chatId, preferences);
            return say(sock, from, msg, `✅ VV ${type} info ${action.toUpperCase()}.`);
        }

        if (["settings", "prefs"].includes(subCommand)) {
            return say(sock, from, msg, [
                "╭━━〔 ⚙️ *VV SETTINGS* 〕━━⬣",
                `┃ Caption: ${preferences.customCaption || "Disabled"}`,
                `┃ Sender info: ${preferences.showSenderInfo ? "ON" : "OFF"}`,
                `┃ File info: ${preferences.showFileInfo ? "ON" : "OFF"}`,
                `┃ Original caption: ${preferences.showOriginalCaption ? "ON" : "OFF"}`,
                "╰━━━━━━━━━━━━━━━━━━⬣"
            ].join("\n"));
        }

        if (["help", "clean", "clear"].includes(subCommand)) {
            if (subCommand === "clean" || subCommand === "clear") {
                return say(sock, from, msg, "ℹ️ VV does not keep a separate temporary media cache; there are no cached files to clear.");
            }

            return say(sock, from, msg, [
                "╭━━〔 👁️ *VIEW-ONCE (VV)* 〕━━⬣",
                `┃ Reply to a view-once photo, video or audio with *${config.PREFIX}vv*`,
                `┃ ${config.PREFIX}vv here — send the retrieved media in this chat`,
                `┃ ${config.PREFIX}vv caption set <text> — set caption`,
                `┃ ${config.PREFIX}vv caption default — reset caption`,
                `┃ ${config.PREFIX}vv info on|off sender|file|original`,
                `┃ ${config.PREFIX}vv settings — show preferences`,
                "╰━━━━━━━━━━━━━━━━━━⬣"
            ].join("\n"));
        }

        const contextInfo = getContextInfo(msg);
        const quotedMessage = getQuotedMessage(msg, contextInfo);

        if (!quotedMessage || !isViewOnceMessage(quotedMessage.message)) {
            return say(
                sock,
                from,
                msg,
                `❌ Reply to a view-once photo, video or audio message with *${config.PREFIX}vv*.`
            );
        }

        const mediaInfo = extractViewOnceMedia(quotedMessage.message);
        if (!mediaInfo) {
            return say(sock, from, msg, "❌ Could not identify the view-once media type.");
        }

        const here = subCommand === "here";
        const ownerNumber = String(extra.sessionOwner || "").replace(/\D/g, "");
        const ownerJid = ownerNumber ? `${ownerNumber}@s.whatsapp.net` : cleanJid(sender);
        const destination = here ? from : ownerJid;

        try {
            const buffer = await downloadQuotedMedia(sock, quotedMessage);

            if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
                throw new Error("The downloaded media was empty.");
            }

            const sizeMB = buffer.length / (1024 * 1024);
            if (sizeMB > MAX_SIZE_MB) {
                throw new Error(`File exceeds the ${MAX_SIZE_MB} MB limit.`);
            }

            const senderJid = contextInfo.participant || contextInfo.remoteJid || "";
            const senderNumber = String(senderJid).split("@")[0].split(":")[0];
            const caption = buildCaption(preferences, mediaInfo, senderNumber);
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
                    seconds: mediaInfo.node.seconds || 0
                });
            } else {
                await sock.sendMessage(destination, {
                    audio: buffer,
                    mimetype: mimetype || "audio/mp4",
                    ptt: Boolean(mediaInfo.node.ptt)
                });
            }

            if (!here) {
                await say(sock, from, msg, "✅ Retrieved. I sent the media to the bot owner's private chat.");
            }
        } catch (error) {
            console.error("[PRIMACY] VV download failed:", error.message);
            return say(sock, from, msg, `❌ Could not retrieve that media: ${error.message}`);
        }
    }
};
