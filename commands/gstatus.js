"use strict";

/*
 * .gstatus  (aliases: .groupstatus .togstatus .swgc .gs)
 *
 * Posts a WhatsApp GROUP STATUS (shows in the group's status view for 24h,
 * not as a chat message).
 *
 *   In a group:
 *     .gstatus Your text here        text status
 *     .gstatus                       reply to a photo / video / audio / sticker
 *     .gstatus My caption            reply to a photo / video with your own caption
 *     (no caption typed? the replied message's own caption is used)
 *
 *   From a private chat, add the group id at the end:
 *     .gstatus Hello everyone 1203630000000@g.us
 *
 * Owner only.
 */

const crypto = require("crypto");
const { PassThrough } = require("stream");
const ffmpeg = require("fluent-ffmpeg");
const {
    generateWAMessageContent,
    generateWAMessageFromContent,
    downloadContentFromMessage
} = require("@whiskeysockets/baileys");

const config = require("../config/config");
const ffmpegPath = require("../utils/ffmpegPath");
const { isOwner } = require("../utils/auth");
const { findQuotedContext, unwrap } = require("../utils/media");

ffmpeg.setFfmpegPath(ffmpegPath);

const PURPLE = "#9C27B0";
const BOT = () => String(config.BOT_NAME || "PRIMACY SPX");

const say = (sock, from, msg, text) => sock.sendMessage(from, { text }, { quoted: msg });

/* ---------- reply card (same look as the bot's other cards) ---------- */

function card(lines) {
    return [
        `┌── 〔⚜️ ${BOT().toUpperCase()} ⚜️〕 ──●`,
        ...lines.map(l => (l === "" ? "│" : `│ ${l}`)),
        "└──────────────●"
    ].join("\n");
}

const fail = (sock, from, msg, text) => say(sock, from, msg, card([`❌ ${text}`]));

/* ---------- media helpers ---------- */

async function downloadBuffer(node, type) {
    const stream = await downloadContentFromMessage(node, type);
    const chunks = [];

    for await (const chunk of stream) chunks.push(chunk);

    return Buffer.concat(chunks);
}

function toVoiceNote(buffer) {
    return new Promise((resolve, reject) => {
        const input = new PassThrough();
        const output = new PassThrough();
        const chunks = [];

        input.end(buffer);
        output.on("data", c => chunks.push(c));

        ffmpeg(input)
            .noVideo()
            .audioCodec("libopus")
            .format("ogg")
            .audioChannels(1)
            .audioFrequency(48000)
            .on("error", reject)
            .on("end", () => resolve(Buffer.concat(chunks)))
            .pipe(output);
    });
}

function makeWaveform(buffer, bars = 64) {
    return new Promise((resolve, reject) => {
        const input = new PassThrough();
        const output = new PassThrough();
        const chunks = [];

        input.end(buffer);
        output.on("data", c => chunks.push(c));

        ffmpeg(input)
            .audioChannels(1)
            .audioFrequency(16000)
            .format("s16le")
            .on("error", reject)
            .on("end", () => {
                const raw = Buffer.concat(chunks);
                const samples = Math.floor(raw.length / 2);
                const size = Math.floor(samples / bars);

                if (size === 0) return resolve(undefined);

                const avg = [];

                for (let b = 0; b < bars; b++) {
                    let sum = 0;
                    for (let i = b * size; i < (b + 1) * size; i++) {
                        sum += Math.abs(raw.readInt16LE(i * 2)) / 32768;
                    }
                    avg.push(sum / size);
                }

                const max = Math.max(...avg);
                if (max === 0) return resolve(undefined);

                resolve(Buffer.from(avg.map(v => Math.floor((v / max) * 100))).toString("base64"));
            })
            .pipe(output);
    });
}

/* ---------- posting ---------- */

async function postGroupStatus(sock, jid, content) {
    const backgroundColor = content.backgroundColor;
    delete content.backgroundColor;

    const inside = await generateWAMessageContent(content, {
        upload: sock.waUploadToServer,
        jid,
        ...(backgroundColor && { backgroundColor })
    });

    const secret = crypto.randomBytes(32);

    const message = generateWAMessageFromContent(jid, {
        messageContextInfo: { messageSecret: secret },
        groupStatusMessageV2: {
            message: {
                ...inside,
                messageContextInfo: { messageSecret: secret }
            }
        }
    }, { userJid: sock.user.id });

    await sock.relayMessage(jid, message.message, { messageId: message.key.id });

    return message;
}

function usageText(prefix) {
    return card([
        "📝 *GROUP STATUS*",
        "",
        "*In a group:*",
        `${prefix}gstatus Your text here`,
        `${prefix}gstatus  (reply to a photo, video or audio)`,
        `${prefix}gstatus My caption  (reply to a photo or video)`,
        "",
        "*From a private chat:*",
        `${prefix}gstatus Hello everyone <groupJid>`
    ]);
}

/* ---------- command ---------- */

module.exports = {
    name: "gstatus",
    aliases: ["groupstatus", "togstatus", "swgc", "gs"],
    category: "owner",
    description: "Post a replied photo/video/audio or text as a WhatsApp group status",

    async execute(sock, from, args, msg, extra = {}) {
        const sender = extra.sender || msg?.key?.participant || msg?.key?.remoteJid;
        const prefix = extra.prefix || config.PREFIX || ".";

        if (!isOwner(sender, extra)) {
            return fail(sock, from, msg, "Owner only.");
        }

        try {
            /* which group? */
            let words = [...(args || [])];
            let targetJid = null;

            const lastWord = words[words.length - 1] || "";

            if (lastWord.endsWith("@g.us")) {
                targetJid = lastWord;
                words = words.slice(0, -1);
            } else if (from.endsWith("@g.us")) {
                targetJid = from;
            }

            if (!targetJid) {
                return say(sock, from, msg, usageText(prefix));
            }

            let groupName = targetJid;

            try {
                const meta = await sock.groupMetadata(targetJid);
                if (meta?.subject) groupName = meta.subject;
            } catch (_) {}

            const typedCaption = words.join(" ").trim();

            /* replied message (if any) */
            const context = findQuotedContext(msg.message);
            const quoted = context?.quotedMessage ? unwrap(context.quotedMessage) : null;

            let content;
            let kind;
            let shownCaption = typedCaption;
            let preview = "";

            if (!quoted) {
                /* ---- text status ---- */
                if (!typedCaption) return say(sock, from, msg, usageText(prefix));

                kind = "text";
                content = { text: typedCaption, backgroundColor: PURPLE };
                preview = typedCaption;
            } else if (quoted.imageMessage || quoted.stickerMessage) {
                /* ---- image / sticker ---- */
                const isSticker = Boolean(quoted.stickerMessage);
                const node = quoted.imageMessage || quoted.stickerMessage;

                let buffer;
                try {
                    buffer = await downloadBuffer(node, isSticker ? "sticker" : "image");
                } catch (_) {
                    return fail(sock, from, msg, "Could not download that image.");
                }

                kind = "image";
                shownCaption = typedCaption || node.caption || "";
                content = { image: buffer, caption: shownCaption };
                preview = "🖼️ Photo";
            } else if (quoted.videoMessage) {
                /* ---- video ---- */
                let buffer;
                try {
                    buffer = await downloadBuffer(quoted.videoMessage, "video");
                } catch (_) {
                    return fail(sock, from, msg, "Could not download that video.");
                }

                kind = "video";
                shownCaption = typedCaption || quoted.videoMessage.caption || "";
                content = { video: buffer, caption: shownCaption };
                preview = "🎞️ Video";
            } else if (quoted.audioMessage) {
                /* ---- audio ---- */
                let buffer;
                try {
                    buffer = await downloadBuffer(quoted.audioMessage, "audio");
                } catch (_) {
                    return fail(sock, from, msg, "Could not download that audio.");
                }

                let voice = buffer;
                try { voice = await toVoiceNote(buffer); } catch (_) {}

                let waveform;
                try { waveform = await makeWaveform(buffer); } catch (_) {}

                kind = "audio";
                content = {
                    audio: voice,
                    mimetype: "audio/ogg; codecs=opus",
                    ptt: true,
                    ...(waveform ? { waveform } : {})
                };
                preview = "🎧 Audio";
            } else if (quoted.conversation || quoted.extendedTextMessage?.text) {
                /* ---- replied text becomes a text status ---- */
                const text = typedCaption || quoted.conversation || quoted.extendedTextMessage.text;

                kind = "text";
                content = { text, backgroundColor: PURPLE };
                shownCaption = text;
                preview = text;
            } else {
                return fail(sock, from, msg, "Reply to a photo, video, audio or text.");
            }

            try { await sock.sendMessage(from, { react: { text: "⏳", key: msg.key } }); } catch (_) {}

            const posted = await postGroupStatus(sock, targetJid, content);

            try { await sock.sendMessage(from, { react: { text: "✅", key: msg.key } }); } catch (_) {}

            const clip = (t, n) => (String(t).length > n ? String(t).slice(0, n - 1) + "…" : String(t));

            return say(sock, from, msg, card([
                `✅ *Group status posted to "${groupName}".*`,
                "",
                `🆔 Status ID: ${posted.key.id}`,
                shownCaption && kind !== "text" ? `📝 Caption: ${clip(shownCaption, 300)}` : null,
                kind === "text" ? `📝 Text: ${clip(preview, 300)}` : `📎 Type: ${preview}`,
                "",
                "It shows in the group's status view for 24h — not as a chat message. Check it on your phone."
            ].filter(l => l !== null)));
        } catch (error) {
            console.error("[gstatus] failed:", error);
            try { await sock.sendMessage(from, { react: { text: "❌", key: msg.key } }); } catch (_) {}
            return fail(sock, from, msg, `Failed to post the group status: ${error.message || error}`);
        }
    }
};
