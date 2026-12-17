"use strict";

/*
 * .wallpaper  (aliases: .groupwallpaper .gwall .setwallpaper .bg .background)
 *
 * Changes the chat wallpaper for EVERYONE in the group (WhatsApp's shared
 * chat theme feature).
 *
 *   Reply to a photo with   .wallpaper          set it as the wallpaper
 *                           .wallpaper 40       same, dimmed by 40%
 *   .wallpaper reset        back to WhatsApp's default wallpaper
 *   .wallpaper help         show this help
 *
 * Who can use it: the owner, or a group admin.
 *
 * How it works, in order:
 *   1. If your WhatsApp library already has a wallpaper function
 *      (setGroupWallpaper / setChatWallpaper / clearChatTheme ...), that is used.
 *   2. Otherwise this file does the same thing itself: it uploads the photo as
 *      encrypted "chat-wallpaper-image" media and sends a CHAT_THEME_SETTING
 *      protocol message to the group.
 */

const baileys = require("@whiskeysockets/baileys");

const config = require("../config/config");
const { isOwner, isAdmin } = require("../utils/auth");
const { getMediaTarget, download } = require("../utils/media");

const { proto } = baileys;

const MEDIA_TYPE = "chat-wallpaper-image";
const BOT = () => String(config.BOT_NAME || "PRIMACY SPX");

const say = (sock, from, msg, text) => sock.sendMessage(from, { text }, { quoted: msg });

function card(lines) {
    return [
        `┌── 〔⚜️ ${BOT().toUpperCase()} ⚜️〕 ──●`,
        ...lines.map(l => (l === "" ? "│" : `│ ${l}`)),
        "└──────────────●"
    ].join("\n");
}

function helpText(prefix) {
    return card([
        "🖼️ *CHAT WALLPAPER*",
        "",
        `*${prefix}wallpaper*  (reply to a photo)`,
        "   sets it as the wallpaper for everyone",
        `*${prefix}wallpaper 40*  (reply to a photo)`,
        "   same, dimmed by 40%",
        `*${prefix}wallpaper reset*`,
        "   back to WhatsApp's default wallpaper"
    ]);
}

/* ------------------------------------------------------------------ */
/* 1. wallpaper functions that some WhatsApp libraries already have    */
/* ------------------------------------------------------------------ */

async function nativeSet(sock, jid, buffer, dimLevel) {
    const options = { scope: "everyone", dimLevel };

    if (typeof sock.setChatWallpaper === "function") {
        await sock.setChatWallpaper(jid, buffer, { dimLevel });
        return true;
    }

    if (typeof sock.setGroupWallpaper === "function") {
        try {
            await sock.setGroupWallpaper(jid, buffer, options);
        } catch (firstError) {
            await sock.setGroupWallpaper(jid, { image: buffer, ...options });
        }
        return true;
    }

    return false;
}

async function nativeReset(sock, jid) {
    for (const name of ["resetGroupWallpaper", "clearGroupTheme", "clearChatTheme"]) {
        if (typeof sock[name] === "function") {
            await sock[name](jid, { scope: "everyone" });
            return true;
        }
    }

    return false;
}

/* ------------------------------------------------------------------ */
/* 2. built-in version                                                 */
/* ------------------------------------------------------------------ */

const NO_SUPPORT_TEXT =
    "This WhatsApp library does not know the chat theme message yet " +
    "(CHAT_THEME_SETTING), so the wallpaper cannot be sent.";

function themeSupported() {
    const type = proto?.Message?.ProtocolMessage?.Type;
    const proto0 = proto?.Message?.ProtocolMessage?.prototype;

    return Boolean(
        type &&
        type.CHAT_THEME_SETTING !== undefined &&
        proto0 &&
        "chatThemeSetting" in proto0
    );
}

// Teaches the library's uploader about the wallpaper media type.
function registerMediaType() {
    const paths = baileys.MEDIA_PATH_MAP;
    const keys = baileys.MEDIA_HKDF_KEY_MAPPING;

    if (paths && !paths[MEDIA_TYPE]) paths[MEDIA_TYPE] = `/mms/${MEDIA_TYPE}`;
    if (keys && !keys[MEDIA_TYPE]) keys[MEDIA_TYPE] = "Image";
}

async function sendThemeMessage(sock, jid, chatThemeSetting) {
    const message = {
        protocolMessage: {
            type: proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING,
            chatThemeSetting
        }
    };

    const messageId = baileys.generateMessageIDV2(sock.user?.id);

    await sock.relayMessage(jid, message, {
        messageId,
        additionalAttributes: { type: "media" }
    });

    return messageId;
}

async function builtinSet(sock, jid, buffer, dimLevel) {
    if (!themeSupported()) throw new Error(NO_SUPPORT_TEXT);
    if (typeof baileys.encryptedStream !== "function") {
        throw new Error("This WhatsApp library cannot encrypt media for wallpapers.");
    }

    registerMediaType();

    const fs = require("fs");

    const { mediaKey, encFilePath, fileSha256, fileEncSha256 } =
        await baileys.encryptedStream(buffer, MEDIA_TYPE, { logger: sock.logger });

    let directPath;

    try {
        const uploaded = await sock.waUploadToServer(encFilePath, {
            mediaType: MEDIA_TYPE,
            fileEncSha256B64: fileEncSha256.toString("base64"),
            timeoutMs: 60000
        });

        directPath = uploaded?.directPath;
    } finally {
        try { fs.unlinkSync(encFilePath); } catch (_) {}
    }

    if (!directPath) throw new Error("the wallpaper upload returned no path");

    return sendThemeMessage(sock, jid, {
        settingTimestampMs: Date.now(),
        customImage: { directPath, mediaKey, fileEncSha256, fileSha256, dimLevel }
    });
}

async function builtinReset(sock, jid) {
    if (!themeSupported()) throw new Error(NO_SUPPORT_TEXT);

    return sendThemeMessage(sock, jid, { settingTimestampMs: Date.now() });
}

/* ------------------------------------------------------------------ */
/* command                                                             */
/* ------------------------------------------------------------------ */

module.exports = {
    name: "wallpaper",
    aliases: ["groupwallpaper", "gwall", "setwallpaper", "bg", "background"],
    category: "admin",
    description: "Change the chat wallpaper for everyone in the group (reply to a photo)",

    async execute(sock, from, args, msg, extra = {}) {
        const sender = extra.sender || msg?.key?.participant || msg?.key?.remoteJid;
        const prefix = extra.prefix || config.PREFIX || ".";
        const isGroup = from.endsWith("@g.us");

        const first = String(args[0] || "").toLowerCase();

        if (first === "help") return say(sock, from, msg, helpText(prefix));

        /* who may do this */
        if (isGroup && !isOwner(sender, extra) && !(await isAdmin(sock, from, sender, msg))) {
            return say(sock, from, msg, card(["❌ Only group admins can change the group wallpaper."]));
        }

        const react = emoji => sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {});

        try {
            await react("⏳");

            /* ---- reset ---- */
            if (first === "reset" || first === "default") {
                const done = (await nativeReset(sock, from)) || (await builtinReset(sock, from));

                await react("🖼️");
                return say(sock, from, msg, card([
                    "🖼️ *Wallpaper reset!*",
                    isGroup
                        ? "This group is back to WhatsApp's default wallpaper."
                        : "This chat is back to WhatsApp's default wallpaper."
                ]));
            }

            /* ---- set ---- */
            let dimLevel = 0;

            if (first && /^\d+(\.\d+)?%?$/.test(first)) {
                const value = parseFloat(first);
                dimLevel = Math.max(0, Math.min(1, value > 1 ? value / 100 : value));
            } else if (first) {
                return say(sock, from, msg, helpText(prefix));
            }

            const target = getMediaTarget(msg);

            if (!target || target.kind !== "image") {
                await react("❌");
                return say(sock, from, msg, helpText(prefix));
            }

            const buffer = await download(sock, target);

            if (!buffer?.length) {
                await react("❌");
                return say(sock, from, msg, card(["❌ Could not download that photo."]));
            }

            let usedNative = false;

            try {
                usedNative = await nativeSet(sock, from, buffer, dimLevel);
            } catch (nativeError) {
                console.log("[wallpaper] library function failed, using the built-in one:", nativeError.message);
            }

            if (!usedNative) await builtinSet(sock, from, buffer, dimLevel);

            await react("🖼️");

            return say(sock, from, msg, card([
                "🖼️ *Wallpaper set!*",
                isGroup
                    ? "The group now uses your photo as its wallpaper for everyone."
                    : "This chat now uses your photo as its wallpaper.",
                dimLevel ? `🌗 Dimmed by ${Math.round(dimLevel * 100)}%` : null,
                "",
                "If it does not change on your phone, make sure the bot is a group admin."
            ].filter(l => l !== null)));
        } catch (error) {
            console.error("[wallpaper]", error);
            await react("❌");

            return say(sock, from, msg, card([
                `❌ Failed: ${error.message || error}`,
                isGroup ? "" : null,
                isGroup ? `You can still change the group picture: reply to a photo with *${prefix}setgroupprofile*.` : null
            ].filter(l => l !== null)));
        }
    }
};
