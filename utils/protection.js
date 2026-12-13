
'use strict';

const { isAdmin, isBotAdmin } = require('./auth');
const database = require('../database');
const { issueWarning } = require('./warningManager');

const BAD_WORDS = ['fuck', 'nigger', 'bitch', 'cunt', 'asshole', 'whore'];
const PROCESSED_MESSAGES = new Map();
const DEDUPE_TTL_MS = 2 * 60 * 1000;

function unwrapContent(raw) {
    let current = raw || {};
    const wrappers = [
        'ephemeralMessage',
        'viewOnceMessage',
        'viewOnceMessageV2',
        'viewOnceMessageV2Extension',
        'documentWithCaptionMessage',
        'editedMessage',
        'associatedChildMessage'
    ];

    for (let depth = 0; depth < 12; depth++) {
        let next = null;
        for (const key of wrappers) {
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
    const wrappers = [
        'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2',
        'viewOnceMessageV2Extension', 'documentWithCaptionMessage',
        'editedMessage', 'associatedChildMessage'
    ];

    for (let depth = 0; depth < 12; depth++) {
        if (current?.[field]) return current[field];

        let next = null;
        for (const key of wrappers) {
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

    if (content.stickerMessage || content.lottieStickerMessage) {
        return 'sticker';
    }
    if (content.imageMessage) return 'image';

    if (content.videoMessage) {
        return content.videoMessage.gifPlayback === true
            ? 'gif'
            : 'video';
    }

    if (content.audioMessage) return 'audio';

    if (content.contactMessage || content.contactsArrayMessage) {
        return 'contact';
    }

    return null;
}

function isViewOnce(raw) {
    const content = unwrapContent(raw);

    const wrapped = Boolean(
        findMessageField(raw, 'viewOnceMessage') ||
        findMessageField(raw, 'viewOnceMessageV2') ||
        findMessageField(raw, 'viewOnceMessageV2Extension')
    );

    return wrapped || Boolean(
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
        content?.messageContextInfo ||
        {}
    );
}

function containsWord(text, word) {
    const escaped = String(word)
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s+');

    if (!escaped) return false;

    return new RegExp(
        `(^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`,
        'iu'
    ).test(text);
}

function messageKey(msg) {
    const key = msg?.key || {};

    if (!key.id || !key.remoteJid) return null;

    return `${key.remoteJid}|${key.id}|${key.participant || ''}`;
}

function alreadyProcessed(msg) {
    const key = messageKey(msg);
    if (!key) return false;

    const now = Date.now();

    if (PROCESSED_MESSAGES.size > 4000) {
        for (const [id, at] of PROCESSED_MESSAGES) {
            if (now - at > DEDUPE_TTL_MS) {
                PROCESSED_MESSAGES.delete(id);
            }
        }

        while (PROCESSED_MESSAGES.size > 3000) {
            PROCESSED_MESSAGES.delete(
                PROCESSED_MESSAGES.keys().next().value
            );
        }
    }

    const previous = PROCESSED_MESSAGES.get(key);

    if (previous && now - previous < DEDUPE_TTL_MS) {
        return true;
    }

    PROCESSED_MESSAGES.set(key, now);
    return false;
}

async function deleteMessage(sock, group, msg) {
    try {
        await sock.sendMessage(group, {
            delete: msg.key
        });

        return true;
    } catch (error) {
        console.error(
            '[PROTECTION] Could not delete message:',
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
                `┃ @${String(sender).split('@')[0].split(':')[0]} was removed.\n` +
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
                `⚠️ ${label}: @${String(sender).split('@')[0].split(':')[0]} ` +
                `triggered protection, but removal failed: ${error.message}`,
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
        String(action).toLowerCase()
    )
        ? String(action).toLowerCase()
        : 'delete';

    await deleteMessage(sock, group, msg);

    if (normalized === 'delete') {
        return true;
    }

    if (normalized === 'kick') {
        await removeMember(sock, group, sender, label);
        return true;
    }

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
            text: `⚠️ ${label}: I could not record the warning: ${error.message}`
        }).catch(() => {});
    }

    return true;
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
            !from?.endsWith('@g.us') ||
            !msg?.key ||
            !sender ||
            msg.key.fromMe
        ) {
            return false;
        }

        // Prevent the same message being actioned by both event listeners.
        if (alreadyProcessed(msg)) return false;

        // Admins are exempt. The auth helper resolves phone/LID aliases.
        if (await isAdmin(sock, from, sender, msg)) {
            return false;
        }

        const settings = database.getGroupSettings(from) || {};

        const enabled = key => settings[key] === true;

        const actionOf = key => {
            const fallback =
                key === 'antibadwordAction' ? 'warn' : 'delete';

            const value = String(
                settings[key] || fallback
            ).toLowerCase();

            return ['delete', 'warn', 'kick'].includes(value)
                ? value
                : fallback;
        };

        const raw = msg.message || message || {};
        const content = unwrapContent(message || raw);
        const kind = mediaKind(content);
        const body = String(text || '').trim();

        // WhatsApp group status mention notification.
        if (
            enabled('antigroupmention') &&
            isGroupStatusMention(raw)
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antigroupmentionAction'),
                'GROUP STATUS MENTION DETECTED'
            );
        }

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
                actionOf('antilinkAction'),
                'LINK DETECTED'
            );
        }

        if (enabled('antitag')) {
            const mentions =
                getContextInfo(content).mentionedJid || [];

            if (
                Array.isArray(mentions) &&
                mentions.length >= 5
            ) {
                return applyAction(
                    sock,
                    from,
                    sender,
                    msg,
                    actionOf('antitagAction'),
                    'MASS TAG DETECTED'
                );
            }
        }

        // AntiViewOnce has its own reveal handler in vendorEvents.js.
        // Do not delete view-once media here: index.js also invokes this
        // engine, and that could race with the reveal/download operation.

        if (
            enabled('antisticker') &&
            kind === 'sticker'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antistickerAction'),
                'STICKER NOT ALLOWED'
            );
        }

        if (
            enabled('antigif') &&
            kind === 'gif'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antigifAction'),
                'GIF NOT ALLOWED'
            );
        }

        if (
            enabled('antivideo') &&
            kind === 'video'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antivideoAction'),
                'VIDEO NOT ALLOWED'
            );
        }

        if (
            enabled('antiimage') &&
            kind === 'image'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antiimageAction'),
                'IMAGE NOT ALLOWED'
            );
        }

        if (
            enabled('antiaudio') &&
            kind === 'audio'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antiaudioAction'),
                'AUDIO NOT ALLOWED'
            );
        }

        if (
            enabled('anticontact') &&
            kind === 'contact'
        ) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('anticontactAction'),
                'CONTACT NOT ALLOWED'
            );
        }

        if (enabled('antibadword') && body) {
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
                ...(Array.isArray(customWords) ? customWords : [])
            ]
                .map(word => String(word || '').trim())
                .filter(Boolean);

            const matched = words.find(
                word => containsWord(body, word)
            );

            if (matched) {
                return applyAction(
                    sock,
                    from,
                    sender,
                    msg,
                    actionOf('antibadwordAction'),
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
