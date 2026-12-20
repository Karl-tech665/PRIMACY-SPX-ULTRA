"use strict";

/*
 * .vv - reveal a view-once photo, video or voice note.
 *
 *   Reply to the view-once with  .vv      sends it in the same chat
 *                                .vv dm   sends it to the bot owner's private chat
 *
 * Download strategy, in order:
 *   1. Stream straight from the quoted copy with downloadContentFromMessage
 *      (no full message/key needed, no size limit - this is the method
 *      Cyntron-X's working .vv uses, and it works because WhatsApp still
 *      hands the bot itself a real mediaKey/directPath on a view-once
 *      quote even though a human-readable client shows it as empty).
 *   2. If that fails (quote genuinely has no keys), fall back to whatever
 *      was cached the moment the view-once first arrived (viewOnceCache /
 *      messageStore), the same safety net this command already had.
 *
 * The owner's own view-once photos are saved too (utils/messageStore.js now
 * captures fromMe messages), so .vv works on those as well.
 *
 * Owner only.
 */

const fs = require("fs");
const { downloadContentFromMessage, downloadMediaMessage } = require("@whiskeysockets/baileys");

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const { pickMedia, findQuotedContext } = require("../utils/media");
const { store } = require("../utils/messageStore");
const viewOnceCache = require("../utils/viewOnceCache");
const { createTempFilePath, deleteTempFile } = require("../utils/tempManager");

const MAX_SIZE_MB = 50; // only enforced on the buffer-based fallback path

const quietLogger = {
    level: "silent",
    child() { return this; },
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {}
};

const say = (sock, chatId, msg, text) =>
    sock.sendMessage(chatId, { text }, { quoted: msg });

const cleanNumber = value =>
    String(value || "").split("@")[0].split(":")[0].replace(/\D/g, "");

const defaultCaption = () => `*Retrieved by ${config.BOT_NAME}*`;

const EXT_BY_TYPE = { image: "jpg", video: "mp4", audio: "mp4" };
const STREAM_TYPE_BY_TYPE = { image: "image", video: "video", audio: "audio" };

const WRAPPER_KEYS = [
    "deviceSentMessage",
    "ephemeralMessage",
    "viewOnceMessage",
    "viewOnceMessageV2",
    "viewOnceMessageV2Extension",
    "documentWithCaptionMessage"
];

function extractViewOnceMedia(message) {
    if (!message) return null;

    let current = message;
    let wrapped = false;

    for (let i = 0; i < 10 && current; i++) {
        let next = null;

        for (const key of WRAPPER_KEYS) {
            if (current[key]?.message) {
                if (key.startsWith("viewOnceMessage")) wrapped = true;
                next = current[key].message;
                break;
            }
        }

        if (!next) break;
        current = next;
    }

    const media = pickMedia(current);

    if (!media || !["image", "video", "audio"].includes(media.kind)) return null;
    if (!wrapped && !media.node.viewOnce) return null;

    return { type: media.kind, node: media.node };
}

function getPreferences(chatId) {
    const all = settingsStore.get("vv_preferences", {});
    const saved = all && typeof all === "object" ? all[chatId] : null;

    return {
        customCaption: saved?.customCaption ?? defaultCaption(),
        showSenderInfo: saved?.showSenderInfo ?? false,
        showFileInfo: saved?.showFileInfo ?? false,
        showOriginalCaption: saved?.showOriginalCaption ?? false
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

    if (preferences.showOriginalCaption && mediaInfo.node?.caption) {
        parts.push(`Original caption: ${mediaInfo.node.caption}`);
    }

    return parts.join("\n");
}

async function downloadDirect(info) {
    const ext = EXT_BY_TYPE[info.type] || "bin";
    const tmpPath = createTempFilePath("vv", ext);

    const dlStream = await downloadContentFromMessage(
        info.node,
        STREAM_TYPE_BY_TYPE[info.type]
    );

    const writeStream = fs.createWriteStream(tmpPath);

    await new Promise((resolve, reject) => {
        dlStream.pipe(writeStream);
        writeStream.on("finish", resolve);
        writeStream.on("error", reject);
        dlStream.on("error", reject);
    });

    const { size } = fs.statSync(tmpPath);

    if (!size) {
        deleteTempFile(tmpPath);
        throw new Error("empty stream");
    }

    return tmpPath;
}

async function downloadFromBuffer(sock, message) {
    const reuploadRequest =
        typeof sock?.updateMediaMessage === "function"
            ? sock.updateMediaMessage.bind(sock)
            : undefined;

    return downloadMediaMessage(message, "buffer", {}, {
        logger: quietLogger,
        ...(reuploadRequest ? { reuploadRequest } : {})
    });
}

async function streamNodeToBuffer(info) {
    const stream = await downloadContentFromMessage(
        info.node,
        STREAM_TYPE_BY_TYPE[info.type]
    );

    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);

    return Buffer.concat(chunks);
}

const hasMediaKeys = node =>
    Boolean(node?.mediaKey) && Boolean(node?.url || node?.directPath);

const NOT_SAVED_MESSAGE =
    "WhatsApp strips the media from replies to view-once messages, and the bot " +
    "did not save this one when it arrived (it must be online when the " +
    "view-once is sent). Send a new view-once and reply to it with the command again.";

async function getMediaBuffer(sock, msg, context, quotedInfo) {
    const stanzaId = context.stanzaId;
    const cached = viewOnceCache.get(stanzaId);

    if (cached) {
        console.log(`[VV] id=${stanzaId} using the disk cache.`);
        return { buffer: cached.buffer, type: cached.type, node: cached.node };
    }

    const chatId = context.remoteJid || msg.key.remoteJid;
    const original =
        store.messages[chatId]?.[stanzaId] ||
        store.messages[msg.key.remoteJid]?.[stanzaId];

    if (original?.message) {
        const info = extractViewOnceMedia(original.message) || quotedInfo;

        // 1) Baileys' own downloader on the stored original
        try {
            const buffer = await downloadFromBuffer(sock, original);

            if (buffer?.length && info) {
                console.log(`[VV] id=${stanzaId} using the stored original.`);
                return { buffer, type: info.type, node: info.node };
            }
        } catch (error) {
            console.log(`[VV] id=${stanzaId} stored original (buffer) failed:`, error.message);
        }

        // 2) stream the stored media node directly
        if (info && hasMediaKeys(info.node)) {
            try {
                const buffer = await streamNodeToBuffer(info);

                if (buffer?.length) {
                    console.log(`[VV] id=${stanzaId} streamed from the stored original.`);
                    return { buffer, type: info.type, node: info.node };
                }
            } catch (error) {
                console.log(`[VV] id=${stanzaId} stored original (stream) failed:`, error.message);
            }
        }
    }

    if (!quotedInfo) return null;

    // 3) last chance: the quoted copy. It only works when WhatsApp left the keys in it.
    if (!hasMediaKeys(quotedInfo.node)) {
        throw new Error(NOT_SAVED_MESSAGE);
    }

    const quotedMessage = {
        key: {
            remoteJid: chatId,
            id: stanzaId,
            participant: context.participant,
            fromMe: Boolean(context.fromMe)
        },
        message: context.quotedMessage
    };

    const buffer = await downloadFromBuffer(sock, quotedMessage);

    return { buffer, type: quotedInfo.type, node: quotedInfo.node };
}

function handleSettings(sock, from, msg, args, chatId, prefix) {
    const sub = String(args[0] || "").toLowerCase();
    const action = String(args[1] || "").toLowerCase();
    const preferences = getPreferences(chatId);
    const reply = text => say(sock, from, msg, text);
    const flag = value => (value ? "ON" : "OFF");

    if (sub === "caption") {
        if (action === "set") {
            const value = args.slice(2).join(" ");
            if (!value) return reply(`Usage: ${prefix}vv caption set <text|none>`);

            preferences.customCaption = value.toLowerCase() === "none" ? "" : value;
            savePreferences(chatId, preferences);

            return reply(`✅ VV caption ${preferences.customCaption ? "updated" : "disabled"}.`);
        }

        if (action === "default") {
            preferences.customCaption = defaultCaption();
            savePreferences(chatId, preferences);
            return reply("✅ VV caption restored to default.");
        }

        if (action === "show") {
            return reply(`Current caption: ${preferences.customCaption || "Disabled"}`);
        }

        return reply([
            `*${prefix}vv caption set <text>*`,
            `*${prefix}vv caption set none*`,
            `*${prefix}vv caption default*`,
            `*${prefix}vv caption show*`
        ].join("\n"));
    }

    if (sub === "info") {
        const type = String(args[2] || "").toLowerCase();
        const fields = {
            sender: "showSenderInfo",
            file: "showFileInfo",
            original: "showOriginalCaption"
        };

        if (action === "status") {
            return reply([
                `Sender info: ${flag(preferences.showSenderInfo)}`,
                `File info: ${flag(preferences.showFileInfo)}`,
                `Original caption: ${flag(preferences.showOriginalCaption)}`
            ].join("\n"));
        }

        if (!["on", "off"].includes(action) || !fields[type]) {
            return reply([
                `Usage: ${prefix}vv info on|off sender|file|original`,
                `${prefix}vv info status`
            ].join("\n"));
        }

        preferences[fields[type]] = action === "on";
        savePreferences(chatId, preferences);

        return reply(`✅ VV ${type} info ${action.toUpperCase()}.`);
    }

    if (["settings", "prefs"].includes(sub)) {
        return reply([
            "╭━━〔 ⚙️ *VV SETTINGS* 〕━━⬣",
            `┃ Caption: ${preferences.customCaption || "Disabled"}`,
            `┃ Sender info: ${flag(preferences.showSenderInfo)}`,
            `┃ File info: ${flag(preferences.showFileInfo)}`,
            `┃ Original caption: ${flag(preferences.showOriginalCaption)}`,
            "╰━━━━━━━━━━━━━━━━━━⬣"
        ].join("\n"));
    }

    if (sub === "clean" || sub === "clear") {
        return reply("ℹ️ Saved view-once copies clear themselves after a few hours.");
    }

    if (sub === "help") {
        return reply([
            "╭━━〔 👁️ *VIEW-ONCE (VV)* 〕━━⬣",
            `┃ Reply to a view-once photo, video or audio with *${prefix}vv*`,
            `┃ ${prefix}vv dm — send it to the owner's private chat instead`,
            `┃ ${prefix}vv caption set <text> — set caption`,
            `┃ ${prefix}vv caption default — reset caption`,
            `┃ ${prefix}vv info on|off sender|file|original`,
            `┃ ${prefix}vv settings — show preferences`,
            "╰━━━━━━━━━━━━━━━━━━⬣"
        ].join("\n"));
    }

    return null;
}

module.exports = {
    name: "vv",
    aliases: ["vv2", "viewonce", "reveal", "readviewonce", "rvo", "readvo"],
    description: "Retrieve view-once media from a quoted message",
    category: "utility",

    async execute(sock, from, args, msg, extra = {}) {
        const sender = extra.sender || msg?.key?.participant || msg?.key?.remoteJid;

        if (!isOwner(sender, extra)) {
            return say(sock, from, msg, "❌ Owner only.");
        }

        const chatId = msg?.key?.remoteJid || from;
        const prefix = extra.prefix || config.PREFIX || ".";
        const sub = String(args[0] || "").toLowerCase();

        const handled = handleSettings(sock, from, msg, args, chatId, prefix);
        if (handled) return handled;

        const context = findQuotedContext(msg?.message);

        if (!context?.quotedMessage) {
            return say(sock, from, msg, `❌ Reply directly to a view-once photo, video or audio with *${prefix}vv*.`);
        }

        const quotedInfo = extractViewOnceMedia(context.quotedMessage);

        // WhatsApp may strip the media from the quoted copy. Check the
        // original message saved by messageStore before rejecting the reply.
        const storedChatId = context.remoteJid || chatId;
        const storedOriginal =
            store.messages[storedChatId]?.[context.stanzaId] ||
            store.messages[chatId]?.[context.stanzaId];
        const storedInfo = storedOriginal?.message
            ? extractViewOnceMedia(storedOriginal.message)
            : null;

        if (!quotedInfo && !viewOnceCache.get(context.stanzaId) && !storedInfo) {
            return say(sock, from, msg, "❌ That message doesn't look like a view-once photo, video or audio.");
        }

        let destination = from;

        if (sub === "dm") {
            const ownerNumber = cleanNumber(extra.sessionOwner) || cleanNumber(sender);

            if (!ownerNumber) {
                return say(sock, from, msg, "❌ I couldn't work out the owner's number. Use *.vv* to send it in this chat.");
            }

            destination = `${ownerNumber}@s.whatsapp.net`;
        }

        const options = destination === from ? { quoted: msg } : undefined;
        let tmpPath = null;

        try {
            if (quotedInfo) {
                try {
                    tmpPath = await downloadDirect(quotedInfo);

                    const caption = buildCaption(
                        getPreferences(chatId),
                        quotedInfo,
                        cleanNumber(context.participant || context.remoteJid)
                    );

                    if (quotedInfo.type === "image") {
                        await sock.sendMessage(destination, {
                            image: { url: tmpPath },
                            ...(caption ? { caption } : {})
                        }, options);
                    } else if (quotedInfo.type === "video") {
                        await sock.sendMessage(destination, {
                            video: { url: tmpPath },
                            ...(caption ? { caption } : {}),
                            mimetype: quotedInfo.node?.mimetype || "video/mp4",
                            ...(quotedInfo.node?.seconds ? { seconds: quotedInfo.node.seconds } : {})
                        }, options);
                    } else {
                        await sock.sendMessage(destination, {
                            audio: { url: tmpPath },
                            mimetype: quotedInfo.node?.mimetype || "audio/mp4",
                            ptt: Boolean(quotedInfo.node?.ptt)
                        }, options);
                    }

                    await sock.sendMessage(from, { react: { text: "✅", key: msg.key } }).catch(() => {});

                    if (destination !== from) {
                        await say(sock, from, msg, "✅ Retrieved. Sent to the owner's private chat.");
                    }

                    return;
                } catch (directError) {
                    console.log(`[VV] direct stream failed (${directError.message}), falling back to cache/store.`);
                } finally {
                    if (tmpPath) deleteTempFile(tmpPath);
                    tmpPath = null;
                }
            }

            const media = await getMediaBuffer(sock, msg, context, quotedInfo);

            if (!media?.buffer?.length) {
                throw new Error(NOT_SAVED_MESSAGE);
            }

            const sizeMB = media.buffer.length / (1024 * 1024);

            if (sizeMB > MAX_SIZE_MB) {
                throw new Error(`The media is ${sizeMB.toFixed(1)} MB; the VV limit is ${MAX_SIZE_MB} MB.`);
            }

            const caption = buildCaption(
                getPreferences(chatId),
                media,
                cleanNumber(context.participant || context.remoteJid)
            );

            if (media.type === "image") {
                await sock.sendMessage(destination, {
                    image: media.buffer,
                    ...(caption ? { caption } : {})
                }, options);
            } else if (media.type === "video") {
                await sock.sendMessage(destination, {
                    video: media.buffer,
                    ...(caption ? { caption } : {}),
                    ...(media.node?.seconds ? { seconds: media.node.seconds } : {})
                }, options);
            } else {
                await sock.sendMessage(destination, {
                    audio: media.buffer,
                    mimetype: media.node?.mimetype || "audio/mp4",
                    ptt: Boolean(media.node?.ptt)
                }, options);
            }

            await sock.sendMessage(from, { react: { text: "✅", key: msg.key } }).catch(() => {});

            if (destination !== from) {
                await say(sock, from, msg, "✅ Retrieved. Sent to the owner's private chat.");
            }
        } catch (error) {
            console.error("[PRIMACY] VV retrieval failed:", error.message);
            return say(sock, from, msg, `❌ Could not retrieve that media: ${error.message || "Unknown error"}`);
        } finally {
            if (tmpPath) deleteTempFile(tmpPath);
        }
    }
};
