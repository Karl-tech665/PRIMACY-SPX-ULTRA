const { isAdmin, isBotAdmin } = require('./auth');
const database = require('../database');

const spamTracker = new Map();

// Built-in list for .antibadword. Ask me to add your own words and I'll extend this.
const BAD_WORDS = ['fuck', 'nigger', 'bitch', 'cunt', 'asshole', 'whore'];

function mediaKind(m) {
    if (!m) return null;
    if (m.stickerMessage) return 'sticker';
    if (m.imageMessage) return 'image';
    if (m.videoMessage) return m.videoMessage.gifPlaybackData ? 'gif' : 'video';
    if (m.audioMessage) return 'audio';
    if (m.contactMessage || m.contactsArrayMessage) return 'contact';
    return null;
}

// Matches the same two view-once formats commands/vv.js detects:
// 1. The older "wrapper" messages (viewOnceMessage/viewOnceMessageV2/etc.
//    containing the real image/video/audio inside .message).
// 2. The newer flat format, where imageMessage/videoMessage/audioMessage
//    itself just carries a "viewOnce: true" flag with no wrapper at all.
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

    for (let i = 0; i < 10 && current; i++) {
        let next = null;

        for (const key of wrappers) {
            if (current[key]?.message) {
                if (key.startsWith('viewOnceMessage')) wrapped = true;
                next = current[key].message;
                break;
            }
        }

        if (!next) break;
        current = next;
    }

    if (wrapped) return true;

    return !!(
        current?.imageMessage?.viewOnce ||
        current?.videoMessage?.viewOnce ||
        current?.audioMessage?.viewOnce
    );
}

// Carries out whichever action a feature is configured for.
// "delete" removes the message quietly. "warn" also posts a warning.
// "kick" removes the message and the sender, with an announcement.
async function applyAction(sock, from, sender, msg, action, label) {
    try { await sock.sendMessage(from, { delete: msg.key }); } catch (e) {}

    if (action === 'kick') {
        let removed = false;
        try {
            await sock.groupParticipantsUpdate(from, [sender], 'remove');
            removed = true;
        } catch (e) {}

        await sock.sendMessage(from, {
            text: removed
                ? `🚫 *${label}*\n@${sender.split('@')[0]} was removed.`
                : `⚠️ *${label}*\n@${sender.split('@')[0]} triggered this, but I could not remove them.\nMake me a group admin first.`,
            mentions: [sender]
        });
        return;
    }

    if (action === 'warn') {
        await sock.sendMessage(from, {
            text: `⚠️ *${label}*\n@${sender.split('@')[0]}, that isn't allowed here.`,
            mentions: [sender]
        });
        return;
    }

    // action === 'delete' (default): message already removed above.
}

// `raw` is msg.message exactly as it arrived (before unwrapping), needed to spot view-once media.
// `m` is the unwrapped content, used for everything else.
async function enforceProtection(sock, from, sender, msg, text, m) {
    try {
        // A message sent from the bot's own number (fromMe) is now treated
        // normally: it gets checked like anyone else's message, UNLESS that
        // account is actually a group admin. Admin status for a fromMe
        // message is checked via isBotAdmin (matched against sock.user's
        // own id/lid/jid) rather than isAdmin's sender-string matching,
        // because the fragile string index.js builds for "this is me"
        // can fail to match the group's member list under WhatsApp's
        // @lid rollout - the exact bug already fixed for command
        // permissions in utils/commandLoader.js. Reusing isBotAdmin here
        // keeps that fix consistent instead of re-introducing the bug.
        const senderIsAdmin = msg.key.fromMe
            ? await isBotAdmin(sock, from)
            : await isAdmin(sock, from, sender, msg);

        if (senderIsAdmin) return false;

        // Reads from the SAME store every .anti* command writes to
        // (database/groups.json via database/index.js).
        const settings = database.getGroupSettings(from) || {};

        const on = (key) => !!settings[key];
        const actionOf = (key, allowed, fallback = 'delete') => {
            const value = settings[key];
            return allowed.includes(value) ? value : fallback;
        };

        const raw = msg.message;
        const kind = mediaKind(m);

        if (on('antilink')) {
            const linkRegex = /(https?:\/\/[^\s]+|www\.[^\s]+|wa\.me\/[^\s]+|chat\.whatsapp\.com\/[^\s]+)/i;
            if (linkRegex.test(text)) {
                await applyAction(sock, from, sender, msg, actionOf('antilinkAction', ['delete', 'warn', 'kick']), 'ANTILINK');
                return true;
            }
        }

        if (on('antitag')) {
            const mentioned = m?.extendedTextMessage?.contextInfo?.mentionedJid?.length || 0;
            if (mentioned >= 5) {
                await applyAction(sock, from, sender, msg, actionOf('antitagAction', ['delete', 'kick']), 'ANTITAG');
                return true;
            }
        }

        if (on('antiviewonce') && isViewOnce(raw)) {
            await applyAction(sock, from, sender, msg, actionOf('antiviewonceAction', ['delete', 'warn', 'kick']), 'ANTI-VIEW-ONCE');
            return true;
        }
        if (on('antisticker') && kind === 'sticker') {
            await applyAction(sock, from, sender, msg, actionOf('antistickerAction', ['delete', 'warn', 'kick']), 'ANTISTICKER');
            return true;
        }
        if (on('antigif') && kind === 'gif') {
            await applyAction(sock, from, sender, msg, actionOf('antigifAction', ['delete', 'warn', 'kick']), 'ANTIGIF');
            return true;
        }
        if (on('antiimage') && kind === 'image') {
            await applyAction(sock, from, sender, msg, actionOf('antiimageAction', ['delete', 'warn', 'kick']), 'ANTIIMAGE');
            return true;
        }
        if (on('antiaudio') && kind === 'audio') {
            await applyAction(sock, from, sender, msg, actionOf('antiaudioAction', ['delete', 'warn', 'kick']), 'ANTIAUDIO');
            return true;
        }
        if (on('anticontact') && kind === 'contact') {
            await applyAction(sock, from, sender, msg, actionOf('anticontactAction', ['delete', 'warn', 'kick']), 'ANTICONTACT');
            return true;
        }

        if (on('antibadword') && text) {
            const low = text.toLowerCase();
            if (BAD_WORDS.some(w => low.includes(w))) {
                await applyAction(sock, from, sender, msg, actionOf('antibadwordAction', ['delete', 'warn', 'kick']), 'ANTIBADWORD');
                return true;
            }
        }

        if (on('antiSpam')) {
            const now = Date.now();
            const userKey = `${from}_${sender}`;
            const limit = settings.antiSpamLimit || 5;
            const windowMs = (settings.antiSpamWindow || 5) * 1000;

            if (!spamTracker.has(userKey)) {
                spamTracker.set(userKey, { count: 1, startTime: now });
            } else {
                const data = spamTracker.get(userKey);
                if (now - data.startTime < windowMs) {
                    data.count++;
                    if (data.count >= limit) {
                        await applyAction(sock, from, sender, msg, actionOf('antiSpamAction', ['delete', 'warn', 'kick']), 'ANTISPAM');
                        spamTracker.delete(userKey);
                        return true;
                    }
                } else {
                    spamTracker.set(userKey, { count: 1, startTime: now });
                }
            }
        }

        if (spamTracker.size > 5000) spamTracker.clear();

        return false;
    } catch (e) {
        return false;
    }
}

module.exports = { enforceProtection };
