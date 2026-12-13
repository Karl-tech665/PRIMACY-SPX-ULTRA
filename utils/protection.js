
'use strict';

const { isAdmin, isBotAdmin } = require('./auth');
const database = require('../database');
const { issueWarning } = require('./warningManager');

const BAD_WORDS = [
    'fuck',
    'bitch',
    'cunt',
    'asshole',
    'whore'
];

const PROCESSED_MESSAGES = new Map();
const DEDUPE_TTL_MS = 2 * 60 * 1000;
const MAX_PROCESSED_MESSAGES = 4000;

const MESSAGE_WRAPPERS = [
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'editedMessage',
    'associatedChildMessage'
];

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

function mediaKind(message) {
    const content = unwrapContent(message);

    if (!content) return null;

    if (
        content.stickerMessage ||
        content.lottieStickerMessage
    ) {
        return 'sticker';
    }

    if (content.imageMessage) {
        return 'image';
    }

    if (content.videoMessage) {
        return content.videoMessage.gifPlayback === true
            ? 'gif'
            : 'video';
    }

    if (content.audioMessage) {
        return 'audio';
    }

    if (
        content.contactMessage ||
        content.contactsArrayMessage
    ) {
        return 'contact';
    }

    return null;
}

function isViewOnce(raw) {
    const content = unwrapContent(raw);

    return Boolean(
        findMessageField(raw, 'viewOnceMessage') ||
        findMessageField(raw, 'viewOnceMessageV2') ||
        findMessageField(raw, 'viewOnceMessageV2Extension') ||
        content?.imageMessage?.viewOnce ||
        content?.videoMessage?.viewOnce ||
        content?.audioMessage?.viewOnce
    );
}

function isGroupStatusMention(raw) {
    return Boolean(
        findMessageField(raw, 'groupStatusMentionMessage')
    );
}

function getContextInfo(message) {
    const content = unwrapContent(message);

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

function containsWord(text, word) {
    const escaped = String(word || '')
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s+');

    if (!escaped) return false;

    return new RegExp(
        `(^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`,
        'iu'
    ).test(String(text || ''));
}

function messageKey(msg) {
    const key = msg?.key || {};

    if (!key.id || !key.remoteJid) {
        return null;
    }

    return [
        key.remoteJid,
        key.id,
        key.participant || ''
    ].join('|');
}

function alreadyProcessed(msg) {
    const key = messageKey(msg);

    if (!key) return false;

    const now = Date.now();

    for (const [id, at] of PROCESSED_MESSAGES) {
        if (now - at > DEDUPE_TTL_MS) {
            PROCESSED_MESSAGES.delete(id);
        }
    }

    if (PROCESSED_MESSAGES.has(key)) {
        return true;
    }

    PROCESSED_MESSAGES.set(key, now);

    while (PROCESSED_MESSAGES.size > MAX_PROCESSED_MESSAGES) {
        PROCESSED_MESSAGES.delete(
            PROCESSED_MESSAGES.keys().next().value
        );
    }

    return false;
}

function getAction(settings, key) {
    const fallback =
        key === 'antibadwordAction' ? 'warn' : 'delete';

    const action = String(
        settings?.[key] || fallback
    ).toLowerCase();

    return ['delete', 'warn', 'kick'].includes(action)
        ? action
        : fallback;
}

function getUserTag(jid) {
    return String(jid || '')
        .split('@')[0]
        .split(':')[0];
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
            '[PROTECTION] Message deletion failed:',
            error.message
        );

        return false;
    }
}

async function removeMember(sock, group, sender, label) {
    try {
        if (!await isBotAdmin(sock, group)) {
            throw new Error(
                'The bot must be a group admin to remove members.'
            );
        }

        await sock.groupParticipantsUpdate(
            group,
            [sender],
            'remove'
        );

        await sock.sendMessage(group, {
            text:
                `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
                `┃ 🚫 ${label}\n` +
                `┃ @${getUserTag(sender)} was removed.\n` +
                `╰━━━━━━━━━━━━━━━━⬣\n\n` +
                '> Powered by ⚜️PRIME⚜️',
            mentions: [sender]
        });

        return true;
    } catch (error) {
        console.error(
            `[PROTECTION] ${label} removal failed:`,
            error.message
        );

        await sock.sendMessage(group, {
            text:
                `⚠️ ${label}: @${getUserTag(sender)} triggered protection, ` +
                `but removal failed: ${error.message}`,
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
    label
) {
    const normalized = ['delete', 'warn', 'kick'].includes(
        String(action || '').toLowerCase()
    )
        ? String(action).toLowerCase()
        : 'delete';

    // Delete the offending message before applying the selected action.
    const deleted = await deleteMessage(sock, group, msg);

    if (normalized === 'delete') {
        if (!deleted) {
            await sock.sendMessage(group, {
                text:
                    `⚠️ ${label} was detected, but I could not delete the message. ` +
                    'Check that the bot is a group admin.'
            }).catch(() => {});
        }

        return true;
    }

    if (normalized === 'kick') {
        await removeMember(
            sock,
            group,
            sender,
            label
        );

        return true;
    }

    if (normalized === 'warn') {
        try {
            await issueWarning(
                sock,
                group,
                sender,
                label
            );
        } catch (error) {
            console.error(
                '[PROTECTION] Warning failed:',
                error.message
            );

            await sock.sendMessage(group, {
                text:
                    `⚠️ ${label}: warning could not be recorded. ` +
                    error.message
            }).catch(() => {});
        }

        return true;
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
            !from ||
            !from.endsWith('@g.us') ||
            !msg?.key ||
            !sender ||
            msg.key.fromMe
        ) {
            return false;
        }

        if (alreadyProcessed(msg)) {
            return false;
        }

        // Do not apply ordinary protection rules to group administrators.
        let senderIsAdmin = false;

        try {
            senderIsAdmin = await isAdmin(
                sock,
                from,
                sender,
                msg
            );
        } catch (error) {
            console.error(
                '[PROTECTION] Admin check failed:',
                error.message
            );

            // Fail safely: do not punish someone if their role cannot
            // be established because WhatsApp metadata is unavailable.
            return false;
        }

        if (senderIsAdmin) {
            return false;
        }

        const settings =
            database.getGroupSettings(from) || {};

        const enabled = key =>
            settings[key] === true;

        const raw = msg.message || message || {};
        const content = unwrapContent(message || raw);
        const kind = mediaKind(content);
        const body = String(text || '').trim();

        /*
         * ANTI-GROUP-MENTION
         *
         * Detects WhatsApp's groupStatusMentionMessage notification.
         * This is separate from ordinary links and mass mentions.
         */
        if (
            enabled('antigroupmention') &&
            isGroupStatusMention(raw)
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(
                    settings,
                    'antigroupmentionAction'
                ),
                'GROUP STATUS MENTION DETECTED'
            );
        }

        /*
         * ANTILINK
         */
        const linkRegex =
            /(?:https?:\/\/|www\.|wa\.me\/|chat\.whatsapp\.com\/|t\.me\/|telegram\.me\/|bit\.ly\/|tinyurl\.com\/|\b[a-z0-9-]+\.(?:com|net|org|io|co|me|app|gg|xyz|info|dev|site|online)\b)/i;

        if (
            enabled('antilink') &&
            body &&
            linkRegex.test(body)
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, 'antilinkAction'),
                'LINK DETECTED'
            );
        }

        /*
         * ANTITAG
         */
        if (enabled('antitag')) {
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
                    getAction(settings, 'antitagAction'),
                    'MASS TAG DETECTED'
                );
            }
        }

        /*
         * ANTISTICKER
         */
        if (
            enabled('antisticker') &&
            kind === 'sticker'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, 'antistickerAction'),
                'STICKER NOT ALLOWED'
            );
        }

        /*
         * ANTIGIF
         */
        if (
            enabled('antigif') &&
            kind === 'gif'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, 'antigifAction'),
                'GIF NOT ALLOWED'
            );
        }

        /*
         * ANTIVIDEO
         */
        if (
            enabled('antivideo') &&
            kind === 'video'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, 'antivideoAction'),
                'VIDEO NOT ALLOWED'
            );
        }

        /*
         * ANTIIMAGE
         */
        if (
            enabled('antiimage') &&
            kind === 'image'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, 'antiimageAction'),
                'IMAGE NOT ALLOWED'
            );
        }

        /*
         * ANTIAUDIO
         */
        if (
            enabled('antiaudio') &&
            kind === 'audio'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, 'antiaudioAction'),
                'AUDIO NOT ALLOWED'
            );
        }

        /*
         * ANTICONTACT
         */
        if (
            enabled('anticontact') &&
            kind === 'contact'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                getAction(settings, 'anticontactAction'),
                'CONTACT NOT ALLOWED'
            );
        }

        /*
         * ANTIBADWORD
         */
        if (
            enabled('antibadword') &&
            body
        ) {
            const customWords =
                typeof database.getBadWords === 'function'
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
                .map(word => String(word || '').trim())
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
                    getAction(
                        settings,
                        'antibadwordAction'
                    ),
                    'PROHIBITED LANGUAGE'
                );
            }
        }

        return false;
    } catch (error) {
        console.error(
            '[PROTECTION] Enforcement error:',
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
