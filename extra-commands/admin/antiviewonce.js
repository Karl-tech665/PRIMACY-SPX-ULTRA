
'use strict';

const {
    downloadContentFromMessage
} = require('@whiskeysockets/baileys');

const path = require('path');

const database = require(path.join(
    global.__CORE__,
    'database'
));

const MEDIA_TYPES = {
    imageMessage: 'image',
    videoMessage: 'video',
    audioMessage: 'audio'
};

const WRAPPERS = [
    'ephemeralMessage',
    'viewOnceMessageV2Extension',
    'viewOnceMessageV2',
    'viewOnceMessage',
    'documentWithCaptionMessage'
];

function findViewOnce(raw) {
    let current = raw || {};
    let inheritedViewOnce = false;

    for (let depth = 0; depth < 12 && current; depth++) {
        let next = null;

        for (const key of WRAPPERS) {
            const inner = current?.[key]?.message;

            if (!inner) continue;

            if (key.startsWith('viewOnceMessage')) {
                inheritedViewOnce = true;
            }

            next = inner;
            break;
        }

        for (const [messageType, downloadType] of Object.entries(MEDIA_TYPES)) {
            const media = current?.[messageType];

            if (
                media &&
                (inheritedViewOnce || media.viewOnce === true)
            ) {
                return {
                    media,
                    downloadType,
                    messageType
                };
            }
        }

        if (!next) break;

        current = next;
    }

    return null;
}

async function handleAntiviewonce(sock, msg) {
    try {
        const group = msg?.key?.remoteJid;

        if (
            !group?.endsWith('@g.us') ||
            !msg?.message ||
            msg.key.fromMe
        ) {
            return false;
        }

        const settings =
            database.getGroupSettings(group) || {};

        if (settings.antiviewonce !== true) {
            return false;
        }

        const found = findViewOnce(msg.message);

        if (!found) return false;

        const stream = await downloadContentFromMessage(
            found.media,
            found.downloadType
        );

        const chunks = [];

        for await (const chunk of stream) {
            chunks.push(chunk);
        }

        const buffer = Buffer.concat(chunks);

        if (!buffer.length) {
            throw new Error(
                'WhatsApp returned empty view-once media.'
            );
        }

        const sender =
            msg.key.participant ||
            msg.key.remoteJid;

        const senderNumber = String(sender)
            .split('@')[0]
            .split(':')[0];

        const caption = found.media.caption
            ? `${found.media.caption}\n\n`
            : '';

        const attribution =
            `👁️ View-once revealed · sent by @${senderNumber}`;

        if (found.downloadType === 'image') {
            await sock.sendMessage(group, {
                image: buffer,
                caption: `${caption}${attribution}`,
                mentions: [sender]
            }, {
                quoted: msg
            });
        } else if (found.downloadType === 'video') {
            await sock.sendMessage(group, {
                video: buffer,
                caption: `${caption}${attribution}`,
                mimetype: found.media.mimetype || 'video/mp4',
                mentions: [sender]
            }, {
                quoted: msg
            });
        } else {
            await sock.sendMessage(group, {
                audio: buffer,
                mimetype:
                    found.media.mimetype ||
                    'audio/ogg; codecs=opus',
                ptt: Boolean(found.media.ptt)
            }, {
                quoted: msg
            });

            await sock.sendMessage(group, {
                text: attribution,
                mentions: [sender]
            });
        }

        return true;
    } catch (error) {
        console.error(
            '[ANTIVIEWONCE] Reveal failed:',
            error.message
        );

        return false;
    }
}

module.exports = {
    name: 'antiviewonce',
    aliases: [
        'antivo',
        'noviewonce',
        'revealvo'
    ],
    category: 'admin',
    description: 'Auto-reveal view-once images, videos and audio in groups',
    usage: '.antiviewonce on/off',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: false,

    handleAntiviewonce,

    async execute(sock, msg, args, extra) {
        const group = extra.from;
        const sub = String(args[0] || '').toLowerCase();

        const settings =
            database.getGroupSettings(group) || {};

        if (!sub) {
            return extra.reply(
                `👁️ *Anti View-Once*\n` +
                `Status: *${settings.antiviewonce ? 'ON' : 'OFF'}*\n\n` +
                `When enabled, view-once images, videos and audio sent in this group are automatically revealed.\n\n` +
                `.antiviewonce on\n` +
                `.antiviewonce off`
            );
        }

        if (sub === 'on' || sub === 'off') {
            database.updateGroupSettings(group, {
                antiviewonce: sub === 'on'
            });

            return extra.reply(
                `✅ Anti View-Once ${sub === 'on' ? 'enabled' : 'disabled'}.`
            );
        }

        return extra.reply(
            'Usage: .antiviewonce on | off'
        );
    }
};
