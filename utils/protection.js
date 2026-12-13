
"use strict";

const path = require("path");

const ROOT = path.resolve(__dirname, "..");

/*
 * These globals are required by the existing extra-command modules.
 * Set them before loading those modules.
 */
if (!global.__CORE__) {
    global.__CORE__ = ROOT;
}

if (!global.__ROOT__) {
    global.__ROOT__ = ROOT;
}

const database = require("../database");
const identity = require("./identity");
const { issueWarning } = require("./warningManager");

const BAD_WORDS = [
    "fuck",
    "nigger",
    "bitch",
    "cunt",
    "asshole",
    "whore"
];

const PROCESSED_MESSAGES = new Map();
const DEDUPE_TTL_MS = 120000;
const MAX_PROCESSED_MESSAGES = 4000;

const MESSAGE_WRAPPERS = [
    "ephemeralMessage",
    "viewOnceMessage",
    "viewOnceMessageV2",
    "viewOnceMessageV2Extension",
    "documentWithCaptionMessage",
    "editedMessage",
    "associatedChildMessage"
];

function loadHandler(fileName) {
    try {
        return require(
            path.join(
                ROOT,
                "extra-commands",
                "admin",
                fileName
            )
        );
    } catch (error) {
        console.error(
            `[PROTECTION] Could not load ${fileName}:`,
            error.message
        );

        return null;
    }
}

/*
 * Existing dedicated handlers from the project.
 */
const antiSpamHandler = loadHandler("antispam.js");
const antiForwardHandler = loadHandler("antiforward.js");
const antiTagAdminsHandler = loadHandler("antitagadmins.js");
const antiViewOnceHandler = loadHandler("antiviewonce.js");

function unwrapContent(raw) {
    let current = raw || {};

    for (let depth = 0; depth < 12; depth++) {
        let next = null;

        for (const key of MESSAGE_WRAPPERS) {
            if (current?.[key]?.message) {
                next = current[key].message;
                break;
            }
        }

        if (!next) break;
        current = next;
    }

    return current;
}

function findMessageField(raw, field) {
    let current = raw || {};

    for (let depth = 0; depth < 12; depth++) {
        if (current?.[field]) {
            return current[field];
        }

        let next = null;

        for (const key of MESSAGE_WRAPPERS) {
            if (current?.[key]?.message) {
                next = current[key].message;
                break;
            }
        }

        if (!next) break;
        current = next;
    }

    return null;
}

function mediaKind(raw) {
    const content = unwrapContent(raw);

    if (!content) return null;

    if (
        content.stickerMessage ||
        content.lottieStickerMessage
    ) {
        return "sticker";
    }

    if (content.imageMessage) {
        return "image";
    }

    if (content.videoMessage) {
        return content.videoMessage.gifPlayback === true
            ? "gif"
            : "video";
    }

    if (content.audioMessage) {
        return "audio";
    }

    if (
        content.contactMessage ||
        content.contactsArrayMessage
    ) {
        return "contact";
    }

    return null;
}

function isViewOnce(raw) {
    const content = unwrapContent(raw);

    return Boolean(
        findMessageField(raw, "viewOnceMessage") ||
        findMessageField(raw, "viewOnceMessageV2") ||
        findMessageField(raw, "viewOnceMessageV2Extension") ||
        content?.imageMessage?.viewOnce ||
        content?.videoMessage?.viewOnce ||
        content?.audioMessage?.viewOnce
    );
}

function isGroupStatusMention(raw) {
    return Boolean(
        findMessageField(raw, "groupStatusMentionMessage")
    );
}

function getContextInfo(raw) {
    const content = unwrapContent(raw);

    return (
        content?.extendedTextMessage?.contextInfo ||
        content?.imageMessage?.contextInfo ||
        content?.videoMessage?.contextInfo ||
        content?.documentMessage?.contextInfo ||
        content?.audioMessage?.contextInfo ||
        content?.stickerMessage?.contextInfo ||
        content?.contactMessage?.contextInfo ||
        content?.messageContextInfo ||
        {}
    );
}

function extractText(raw) {
    const content = unwrapContent(raw);

    if (!content) return "";

    return String(
        content.conversation ||
        content.extendedTextMessage?.text ||
        content.imageMessage?.caption ||
        content.videoMessage?.caption ||
        content.documentMessage?.caption ||
        content.buttonsResponseMessage?.selectedDisplayText ||
        content.listResponseMessage?.title ||
        content.templateButtonReplyMessage?.selectedDisplayText ||
        ""
    ).trim();
}

function containsWord(text, word) {
    const escaped = String(word || "")
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s+/g, "\\s+");

    if (!escaped) return false;

    return new RegExp(
        `(^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`,
        "iu"
    ).test(String(text || ""));
}

function getMessageKey(msg) {
    const key = msg?.key || {};

    if (!key.id || !key.remoteJid) {
        return null;
    }

    return [
        key.remoteJid,
        key.id,
        key.participant || ""
    ].join("|");
}

function alreadyProcessed(msg) {
    const key = getMessageKey(msg);

    if (!key) return false;

    const now = Date.now();

    for (const [id, timestamp] of PROCESSED_MESSAGES) {
        if (now - timestamp > DEDUPE_TTL_MS) {
            PROCESSED_MESSAGES.delete(id);
        }
    }

    if (PROCESSED_MESSAGES.has(key)) {
        return true;
    }

    PROCESSED_MESSAGES.set(key, now);

    while (PROCESSED_MESSAGES.size > MAX_PROCESSED_MESSAGES) {
        const oldest = PROCESSED_MESSAGES.keys().next().value;
        PROCESSED_MESSAGES.delete(oldest);
    }

    return false;
}

function getAction(settings, key) {
    const fallback =
        key === "antibadwordAction" ? "warn" : "delete";

    const action = String(
        settings?.[key] || fallback
    ).toLowerCase();

    return ["delete", "warn", "kick"].includes(action)
        ? action
        : fallback;
}

function getUserTag(jid) {
    return String(jid || "")
        .split("@")[0]
        .split(":")[0];
}

async function deleteMessage(sock, group, msg) {
    if (!msg?.key?.id || !msg?.key?.remoteJid) {
        return false;
    }

    try {
        await sock.sendMessage(group, {
            delete: msg.key
        });

        return true;
    } catch (error) {
        console.error(
            "[PROTECTION] Message deletion failed:",
            error.message
        );

        return false;
    }
}

async function removeMember(
    sock,
    group,
    sender,
    label,
    botIsAdmin
) {
    try {
        if (!botIsAdmin) {
            throw new Error(
                "The bot must be a group admin to remove members."
            );
        }

        await sock.groupParticipantsUpdate(
            group,
            [sender],
            "remove"
        );

        await sock.sendMessage(group, {
            text: [
                "╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣",
                `┃ 🚫 ${label}`,
                `┃ @${getUserTag(sender)} was removed.`,
                "╰━━━━━━━━━━━━━━━━⬣",
                "",
                "> Powered by ⚜️PRIME⚜️"
            ].join("\n"),
            mentions: [sender]
        });

        return true;
    } catch (error) {
        console.error(
            `[PROTECTION] ${label} removal failed:`,
            error
        );

        await sock.sendMessage(group, {
            text: [
                "╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣",
                `┃ ⚠️ ${label}`,
                `┃ @${getUserTag(sender)} triggered this protection.`,
                "┃ I could not remove the member.",
                `┃ ${error.message}`,
                "╰━━━━━━━━━━━━━━━━⬣",
                "",
                "> Powered by ⚜️PRIME⚜️"
            ].join("\n"),
            mentions: [sender]
        }).catch(() => {});

        return false;
    }
}

async function applyAction(
    sock,
    group,
    sender,
    msg,
    action,
    label,
    botIsAdmin
) {
    const selected = ["delete", "warn", "kick"].includes(
        String(action || "").toLowerCase()
    )
        ? String(action).toLowerCase()
        : "delete";

    const deleted = await deleteMessage(
        sock,
        group,
        msg
    );

    if (selected === "delete") {
        if (!deleted) {
            await sock.sendMessage(group, {
                text:
                    `⚠️ ${label} detected, but I could not delete the message. ` +
                    "Check that the bot is a group admin."
            }).catch(() => {});
        }

        return true;
    }

    if (selected === "kick") {
        await removeMember(
            sock,
            group,
            sender,
            label,
            botIsAdmin
        );

        return true;
    }

    if (selected === "warn") {
        const result = await issueWarning(
            sock,
            group,
            sender,
            label
        );

        if (!result?.success) {
            console.error(
                "[PROTECTION] Warning failed:",
                result?.error || "Unknown warning error"
            );
        }

        return true;
    }

    return false;
}

async function runDedicatedHandlers(
    sock,
    msg,
    group,
    sender,
    metadata
) {
    /*
     * Anti-tag-admins uses its own JSON settings.
     */
    if (
        typeof antiTagAdminsHandler?.handleMessage === "function"
    ) {
        try {
            const handled =
                await antiTagAdminsHandler.handleMessage(
                    sock,
                    msg,
                    metadata,
                    sender,
                    group
                );

            if (handled) return true;
        } catch (error) {
            console.error(
                "[PROTECTION] AntiTagAdmins failed:",
                error
            );
        }
    }

    /*
     * Anti-spam keeps its own configured threshold and action.
     */
    if (
        typeof antiSpamHandler?.handleAntispam === "function"
    ) {
        try {
            const handled =
                await antiSpamHandler.handleAntispam(
                    sock,
                    msg
                );

            if (handled) return true;
        } catch (error) {
            console.error(
                "[PROTECTION] AntiSpam failed:",
                error
            );
        }
    }

    /*
     * Anti-forward uses its own database settings and warning counter.
     */
    if (
        typeof antiForwardHandler?.handleAntiforward === "function"
    ) {
        try {
            const handled =
                await antiForwardHandler.handleAntiforward(
                    sock,
                    msg
                );

            if (handled) return true;
        } catch (error) {
            console.error(
                "[PROTECTION] AntiForward failed:",
                error
            );
        }
    }

    return false;
}

async function enforceProtection(
    sock,
    from,
    sender,
    msg,
    text,
    message
) {
    try {
        if (
            !sock ||
            !from ||
            !from.endsWith("@g.us") ||
            !sender ||
            !msg?.key ||
            msg.key.fromMe
        ) {
            return false;
        }

        if (alreadyProcessed(msg)) {
            return false;
        }

        const raw = msg.message || message || {};

        /*
         * Preserve the existing anti-view-once reveal feature.
         * It is not a delete/warn/kick filter.
         */
        if (
            typeof antiViewOnceHandler?.handleAntiviewonce === "function"
        ) {
            try {
                const handled =
                    await antiViewOnceHandler.handleAntiviewonce(
                        sock,
                        msg
                    );

                if (handled) return true;
            } catch (error) {
                console.error(
                    "[PROTECTION] AntiViewOnce failed:",
                    error
                );
            }
        }

        /*
         * Resolve admin status using the project's LID-aware identity helper.
         * If metadata cannot be obtained, do not punish anyone.
         */
        const roles = await identity.groupRoles(
            sock,
            from,
            sender,
            msg
        );

        if (!roles?.groupMetadata || roles.error) {
            console.warn(
                "[PROTECTION] Group metadata unavailable; enforcement skipped:",
                roles?.error || "No group metadata"
            );

            return false;
        }

        if (roles.isAdmin) {
            return false;
        }

        /*
         * Run existing dedicated protection handlers.
         */
        const specialHandled = await runDedicatedHandlers(
            sock,
            msg,
            from,
            sender,
            roles.groupMetadata
        );

        if (specialHandled) {
            return true;
        }

        const settings =
            database.getGroupSettings(from) || {};

        const enabled = key =>
            settings[key] === true;

        const content = unwrapContent(message || raw);
        const body = String(
            text || extractText(content) || ""
        ).trim();

        const kind = mediaKind(content);
        const botIsAdmin = roles.isBotAdmin === true;

        /*
         * ANTI-GROUP-MENTION
         */
        if (
            enabled("antigroupmention") &&
            isGroupStatusMention(raw)
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, "antigroupmentionAction"),
                "GROUP STATUS MENTION DETECTED",
                botIsAdmin
            );
        }

        /*
         * ANTILINK
         */
        const linkRegex =
            /(?:https?:\/\/|www\.|wa\.me\/|chat\.whatsapp\.com\/|t\.me\/|telegram\.me\/|bit\.ly\/|tinyurl\.com\/|\b[a-z0-9-]+\.(?:com|net|org|io|co|me|app|gg|xyz|info|dev|site|online)\b)/i;

        if (
            enabled("antilink") &&
            body &&
            linkRegex.test(body)
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, "antilinkAction"),
                "LINK DETECTED",
                botIsAdmin
            );
        }

        /*
         * ANTITAG
         */
        if (enabled("antitag")) {
            const mentions =
                getContextInfo(content).mentionedJid;

            if (
                Array.isArray(mentions) &&
                mentions.length >= 5
            ) {
                return applyAction(
                    sock,
                    from,
                    sender,
                    msg,
                    getAction(settings, "antitagAction"),
                    "MASS TAG DETECTED",
                    botIsAdmin
                );
            }
        }

        /*
         * ANTISTICKER
         */
        if (
            enabled("antisticker") &&
            kind === "sticker"
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, "antistickerAction"),
                "STICKER NOT ALLOWED",
                botIsAdmin
            );
        }

        /*
         * ANTIGIF
         */
        if (
            enabled("antigif") &&
            kind === "gif"
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, "antigifAction"),
                "GIF NOT ALLOWED",
                botIsAdmin
            );
        }

        /*
         * ANTIVIDEO
         */
        if (
            enabled("antivideo") &&
            kind === "video"
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, "antivideoAction"),
                "VIDEO NOT ALLOWED",
                botIsAdmin
            );
        }

        /*
         * ANTIIMAGE
         */
        if (
            enabled("antiimage") &&
            kind === "image"
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, "antiimageAction"),
                "IMAGE NOT ALLOWED",
                botIsAdmin
            );
        }

        /*
         * ANTIAUDIO
         */
        if (
            enabled("antiaudio") &&
            kind === "audio"
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, "antiaudioAction"),
                "AUDIO NOT ALLOWED",
                botIsAdmin
            );
        }

        /*
         * ANTICONTACT
         */
        if (
            enabled("anticontact") &&
            kind === "contact"
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, "anticontactAction"),
                "CONTACT NOT ALLOWED",
                botIsAdmin
            );
        }

        /*
         * ANTIBADWORD
         */
        if (
            enabled("antibadword") &&
            body
        ) {
            const customWords =
                typeof database.getBadWords === "function"
                    ? database.getBadWords(from)
                    : (
                        Array.isArray(settings.badwords)
                            ? settings.badwords
                            : []
                    );

            const words = [
                ...BAD_WORDS,
                ...(Array.isArray(customWords)
                    ? customWords
                    : [])
            ]
                .map(word => String(word || "").trim())
                .filter(Boolean);

            const matched = words.find(word =>
                containsWord(body, word)
            );

            if (matched) {
                return applyAction(
                    sock,
                    from,
                    sender,
                    msg,
                    getAction(settings, "antibadwordAction"),
                    "PROHIBITED LANGUAGE",
                    botIsAdmin
                );
            }
        }

        return false;
    } catch (error) {
        console.error(
            "[PROTECTION] Enforcement error:",
            error
        );

        return false;
    }
}

module.exports = {
    enforceProtection,
    unwrapContent,
    mediaKind,
    isViewOnce,
    isGroupStatusMention
};
