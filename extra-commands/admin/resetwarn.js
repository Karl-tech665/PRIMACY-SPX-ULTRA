
'use strict';

const path = require('path');

const database = require(path.join(
    global.__CORE__,
    'database'
));

const identity = require(path.join(
    global.__CORE__,
    'utils',
    'identity'
));

function getContext(msg) {
    let content = msg?.message || {};

    const wrappers = [
        'ephemeralMessage',
        'viewOnceMessage',
        'viewOnceMessageV2',
        'viewOnceMessageV2Extension',
        'documentWithCaptionMessage'
    ];

    for (let i = 0; i < 10; i++) {
        const wrapper = wrappers.find(
            key => content?.[key]?.message
        );

        if (!wrapper) break;

        content = content[wrapper].message;
    }

    return (
        content.extendedTextMessage?.contextInfo ||
        content.imageMessage?.contextInfo ||
        content.videoMessage?.contextInfo ||
        content.documentMessage?.contextInfo ||
        content.audioMessage?.contextInfo ||
        {}
    );
}

module.exports = {
    name: 'resetwarn',
    aliases: [
        'resetwarning',
        'clearwarn',
        'unwarn',
        'delwarn'
    ],
    category: 'admin',
    description: 'Reset a group member warning count',
    usage: '.resetwarn @user',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: false,

    async execute(sock, msg, args, extra) {
        try {
            const context = getContext(msg);

            const target =
                context.mentionedJid?.[0] ||
                (
                    context.quotedMessage
                        ? context.participant
                        : null
                );

            if (!target) {
                return extra.reply(
                    '❌ Mention or reply to the member whose warnings you want to reset.\n' +
                    'Example: .resetwarn @user'
                );
            }

            const participants =
                extra.groupMetadata?.participants || [];

            const targetIds = await identity.expandLive(
                sock,
                target,
                new Set()
            );

            const member = participants.find(item => {
                const ids = identity.participantIds(item);

                return [...targetIds].some(id => ids.has(id));
            });

            if (!member) {
                return extra.reply(
                    '❌ That member could not be found in this group.'
                );
            }

            const canonical =
                member.id ||
                member.jid ||
                member.lid ||
                target;

            const candidates = new Set([
                String(target),
                String(canonical)
            ]);

            for (const id of targetIds) {
                candidates.add(`${id}@s.whatsapp.net`);
                candidates.add(`${id}@lid`);
                candidates.add(`${id}@hosted.lid`);
            }

            let previous = 0;

            for (const candidate of candidates) {
                previous = Math.max(
                    previous,
                    Number(
                        database.getWarnings(
                            extra.from,
                            candidate
                        )?.count
                    ) || 0
                );
            }

            if (!previous) {
                return extra.reply(
                    `✅ @${String(canonical).split('@')[0]} has no warnings to reset.`,
                    {
                        mentions: [canonical]
                    }
                );
            }

            for (const candidate of candidates) {
                database.clearWarnings(
                    extra.from,
                    candidate
                );
            }

            await sock.sendMessage(
                extra.from,
                {
                    text:
                        `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
                        `┃ ✅ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆𝐒 𝐑𝐄𝐒𝐄𝐓\n` +
                        `┃ 👤 @${String(canonical).split('@')[0]}\n` +
                        `┃ ⚠️ Previous warnings: ${previous}\n` +
                        `┃ All warnings have been cleared.\n` +
                        `╰━━━━━━━━━━━━━━━━⬣\n\n` +
                        '> Powered by ⚜️PRIME⚜️',
                    mentions: [canonical]
                },
                {
                    quoted: msg
                }
            );
        } catch (error) {
            console.error('[RESETWARN]', error);

            await extra.reply(
                `❌ Could not reset warnings: ${error.message}`
            );
        }
    }
};
