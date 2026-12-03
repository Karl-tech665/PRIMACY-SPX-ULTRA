const { isAdmin } = require('./auth');
const groupSettings = require('./groupSettingsStore');

const spamTracker = new Map();

// A small built-in list for .antibadword. Ask me to add your own words and I'll extend this.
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

function isViewOnce(raw) {
    return !!(raw?.viewOnceMessage || raw?.viewOnceMessageV2 || raw?.viewOnceMessageV2Extension ||
        raw?.ephemeralMessage?.message?.viewOnceMessage || raw?.ephemeralMessage?.message?.viewOnceMessageV2);
}

async function warnAndDelete(sock, from, sender, msg, label) {
    try { await sock.sendMessage(from, { delete: msg.key }); } catch (e) {}
    await sock.sendMessage(from, { text: `⚠️ *${label}*\n@${sender.split('@')[0]}, that isn't allowed here.`, mentions: [sender] });
}

// `raw` is msg.message exactly as it arrived (before unwrapping), needed to spot view-once media.
// `m` is the unwrapped content, used for everything else.
async function enforceProtection(sock, from, sender, msg, text, m) {
    try {
        const senderIsAdmin = await isAdmin(sock, from, sender);
        if (senderIsAdmin || msg.key.fromMe) return false;

        const on = (name, def = true) => groupSettings.get(from, name, def);
        const raw = msg.message;
        const kind = mediaKind(m);

        // Antilink is OFF unless an admin turns it on with .antilink on
        if (on('antilink', false)) {
            const linkRegex = /(https?:\/\/[^\s]+|www\.[^\s]+|wa\.me\/[^\s]+|chat\.whatsapp\.com\/[^\s]+)/i;
            if (linkRegex.test(text)) {
                const action = groupSettings.get(from, 'antilinkAction', 'delete');

                if (action === 'kick') {
                    try { await sock.sendMessage(from, { delete: msg.key }); } catch (e) {}
                    let removed = false;
                    try {
                        await sock.groupParticipantsUpdate(from, [sender], 'remove');
                        removed = true;
                    } catch (e) {}
                    await sock.sendMessage(from, {
                        text: removed
                            ? `🚫 *ANTILINK*\n@${sender.split('@')[0]} was removed for sending a link.`
                            : `⚠️ *ANTILINK*\n@${sender.split('@')[0]} sent a link, but I could not remove them.\nMake me a group admin first.`,
                        mentions: [sender]
                    });
                } else {
                    await warnAndDelete(sock, from, sender, msg, 'ANTILINK DETECTED!\nLinks are not allowed here.');
                }

                return true;
            }
        }

        if (on('antitag', false)) {
            const mentioned = m?.extendedTextMessage?.contextInfo?.mentionedJid?.length || 0;
            if (mentioned >= 5) { await warnAndDelete(sock, from, sender, msg, 'ANTITAG DETECTED!\nTagging too many people at once is not allowed.'); return true; }
        }

        if (on('antiviewonce', false) && isViewOnce(raw)) { await warnAndDelete(sock, from, sender, msg, 'ANTI-VIEW-ONCE!\nView-once media is not allowed here.'); return true; }
        if (on('antisticker', false) && kind === 'sticker') { await warnAndDelete(sock, from, sender, msg, 'ANTISTICKER!\nStickers are not allowed here.'); return true; }
        if (on('antigif', false) && kind === 'gif') { await warnAndDelete(sock, from, sender, msg, 'ANTIGIF!\nGIFs are not allowed here.'); return true; }
        if (on('antiimage', false) && kind === 'image') { await warnAndDelete(sock, from, sender, msg, 'ANTIIMAGE!\nImages are not allowed here.'); return true; }
        if (on('antiaudio', false) && kind === 'audio') { await warnAndDelete(sock, from, sender, msg, 'ANTIAUDIO!\nAudio messages are not allowed here.'); return true; }
        if (on('anticontact', false) && kind === 'contact') { await warnAndDelete(sock, from, sender, msg, 'ANTICONTACT!\nSharing contact cards is not allowed here.'); return true; }

        if (on('antibadword', false) && text) {
            const low = text.toLowerCase();
            if (BAD_WORDS.some(w => low.includes(w))) { await warnAndDelete(sock, from, sender, msg, 'ANTIBADWORD!\nPlease keep the language clean here.'); return true; }
        }

        if (on('antispam')) {
            const now = Date.now();
            const userKey = `${from}_${sender}`;
            if (!spamTracker.has(userKey)) {
                spamTracker.set(userKey, { count: 1, startTime: now });
            } else {
                const data = spamTracker.get(userKey);
                if (now - data.startTime < 3000) {
                    data.count++;
                    if (data.count >= 4) {
                        await warnAndDelete(sock, from, sender, msg, 'SPAM DETECTED!\nPlease slow down.');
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
    } catch (e) { return false; }
}
module.exports = { enforceProtection };
