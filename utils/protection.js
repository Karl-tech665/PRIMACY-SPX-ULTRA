
'use strict';

const { isAdmin, isBotAdmin } = require('./auth');
const database = require('../database');
const config = require('../config');

const BAD_WORDS = ['fuck', 'nigger', 'bitch', 'cunt', 'asshole', 'whore'];

function mediaKind(message) {
    if (!message) return null;
    if (message.stickerMessage) return 'sticker';
    if (message.imageMessage) return 'image';

    if (message.videoMessage) {
        return message.videoMessage.gifPlayback ? 'gif' : 'video';
    }

    if (message.audioMessage) return 'audio';

    if (message.contactMessage || message.contactsArrayMessage) {
        return 'contact';
    }

    return null;
}

function isViewOnce(raw) {
    let current = raw;
    let wrapped = false;

    const wrappers = [
        'ephemeralMessage',
        'viewOnceMessage',
        'viewOnceMessageV2',
        'viewOnceMessageV2Extension',
        'documentWithCaptionMessage'
    ];

    for (let depth = 0; depth < 10 && current; depth++) {
        let next = null;

        for (const key of wrappers) {
            if (current[key]?.message) {
                if (key.startsWith('viewOnceMessage')) {
                    wrapped = true;
                }

                next = current[key].message;
                break;
            }
        }

        if (!next) break;
        current = next;
    }

    return wrapped || Boolean(
        current?.imageMessage?.viewOnce ||
        current?.videoMessage?.viewOnce ||
        current?.audioMessage?.viewOnce
    );
}

function warningText(sender, reason, warningCount, maxWarnings) {
    const remaining = Math.max(0, maxWarnings - warningCount);
    const tag = `@${String(sender).split('@')[0].split(':')[0]}`;

    return (
        '╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n' +
        '┃ ⚠️ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆 — 𝐑𝐔𝐋𝐄 𝐕𝐈𝐎𝐋𝐀𝐓𝐈𝐎𝐍 ❌\n' +
        '┃\n' +
        `┃ 👤 ${tag}\n` +
        `┃ 📝 ${reason}\n` +
        `┃ ⚠️ Warnings: ${warningCount}/${maxWarnings}\n` +
        `┃ ➤ Remaining warns: ${remaining}\n` +
        (remaining === 0
            ? '┃ 🚫 Warning limit reached. Removal will be attempted.\n'
            : '┃ Please follow the group rules.\n') +
        '╰━━━━━━━━━━━━━━━━⬣\n\n' +
        '> Powered by ⚜️PRIME⚜️'
    );
}

async function deleteMessage(sock, from, msg) {
    try {
        await sock.sendMessage(from, { delete: msg.key });
        return true;
    } catch (error) {
        console.error(
            '[PROTECTION] Message deletion failed:',
            error.message
        );

        return false;
    }
}

async function applyAction(sock, from, sender, msg, action, label) {
    await deleteMessage(sock, from, msg);

    if (action === 'delete') {
        return true;
    }

    if (action === 'kick') {
        let removed = false;

        try {
            if (await isBotAdmin(sock, from)) {
                await sock.groupParticipantsUpdate(
                    from,
                    [sender],
                    'remove'
                );

                removed = true;
            }
        } catch (error) {
            console.error(
                `[PROTECTION] ${label} removal failed:`,
                error.message
            );
        }

        await sock.sendMessage(from, {
            text: removed
                ? `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n┃ 🚫 ${label}\n┃ @${sender.split('@')[0].split(':')[0]} was removed.\n╰━━━━━━━━━━━━━━━━⬣\n\n> Powered by ⚜️PRIME⚜️`
                : `⚠️ ${label}: @${sender.split('@')[0].split(':')[0]} triggered protection, but I could not remove them. Make me a group admin.`,
            mentions: [sender]
        });

        return true;
    }

    if (action === 'warn') {
        const maxWarnings = Math.max(
            1,
            Number(config.maxWarnings) || 3
        );

        const warning = database.addWarning(
            from,
            sender,
            label
        );

        const count = Number(warning?.count) || 1;

        await sock.sendMessage(from, {
            text: warningText(
                sender,
                label,
                count,
                maxWarnings
            ),
            mentions: [sender]
        });

        if (count >= maxWarnings) {
            try {
                if (await isBotAdmin(sock, from)) {
                    await sock.groupParticipantsUpdate(
                        from,
                        [sender],
                        'remove'
                    );

                    database.clearWarnings(from, sender);
                } else {
                    await sock.sendMessage(from, {
                        text: '⚠️ The warning limit was reached, but I cannot remove the member until I am a group admin.'
                    });
                }
            } catch (error) {
                console.error(
                    '[PROTECTION] Warning-limit removal failed:',
                    error.message
                );
            }
        }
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
        if (!from?.endsWith('@g.us') || !msg?.key || !sender) {
            return false;
        }

        if (msg.key.fromMe) return false;

        // Group administrators are exempt.
        if (await isAdmin(sock, from, sender, msg)) {
            return false;
        }

        const settings = database.getGroupSettings(from) || {};

        const enabled = key => settings[key] === true;

        const actionOf = (
            key,
            allowed = ['delete', 'warn', 'kick']
        ) => {
            const action = String(
                settings[key] || 'delete'
            ).toLowerCase();

            return allowed.includes(action)
                ? action
                : 'delete';
        };

        const raw = msg.message;
        const kind = mediaKind(message);

        const linkRegex =
            /(?:https?:\/\/|www\.|wa\.me\/|chat\.whatsapp\.com\/|t\.me\/|telegram\.me\/|bit\.ly\/|tinyurl\.com\/|\b[a-z0-9-]+\.(?:com|net|org|io|co|me|app|gg|xyz|info)\b)/i;

        if (enabled('antilink') && text && linkRegex.test(text)) {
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
            const context =
                message?.extendedTextMessage?.contextInfo || {};

            const mentions = context.mentionedJid || [];

            if (mentions.length >= 5) {
                return applyAction(
                    sock,
                    from,
                    sender,
                    msg,
                    actionOf('antitagAction', ['delete', 'kick']),
                    'MASS TAG DETECTED'
                );
            }
        }

        if (enabled('antiviewonce') && isViewOnce(raw)) {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antiviewonceAction'),
                'VIEW-ONCE MEDIA'
            );
        }

        if (enabled('antisticker') && kind === 'sticker') {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antistickerAction'),
                'STICKER NOT ALLOWED'
            );
        }

        if (enabled('antigif') && kind === 'gif') {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antigifAction'),
                'GIF NOT ALLOWED'
            );
        }

        if (enabled('antivideo') && kind === 'video') {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antivideoAction'),
                'VIDEO NOT ALLOWED'
            );
        }

        if (enabled('antiimage') && kind === 'image') {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antiimageAction'),
                'IMAGE NOT ALLOWED'
            );
        }

        if (enabled('antiaudio') && kind === 'audio') {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('antiaudioAction'),
                'AUDIO NOT ALLOWED'
            );
        }

        if (enabled('anticontact') && kind === 'contact') {
            return applyAction(
                sock,
                from,
                sender,
                msg,
                actionOf('anticontactAction'),
                'CONTACT NOT ALLOWED'
            );
        }

        if (enabled('antibadword') && text) {
            const customWords =
                typeof database.getBadWords === 'function'
                    ? database.getBadWords(from)
                    : (
                        Array.isArray(settings.badwords)
                            ? settings.badwords
                            : []
                    );

            const words = [...BAD_WORDS, ...customWords]
                .map(word => String(word).trim().toLowerCase())
                .filter(Boolean);

            const lower = text.toLowerCase();
            const matched = words.find(word => lower.includes(word));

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

        // Anti-spam is handled by the existing antispam command hook.
        // Keeping it here too would count each message twice.
        return false;

    } catch (error) {
        console.error('[PROTECTION] Enforcement error:', error);
        return false;
    }
}

module.exports = { enforceProtection };
