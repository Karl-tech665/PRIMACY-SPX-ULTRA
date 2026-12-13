
'use strict';

const database = require(require('path').join(global.__CORE__, 'database'));
const config = require(require('path').join(global.__ROOT__, 'config'));

module.exports = {
    name: 'warn',
    aliases: ['warning'],
    category: 'admin',
    description: 'Warn a group member',
    usage: '.warn @user <reason>',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: false,

    async execute(sock, msg, args, extra) {
        try {
            const { from, reply, groupMetadata } = extra;

            const context =
                msg.message?.extendedTextMessage?.contextInfo || {};

            const mentioned = context.mentionedJid || [];
            let target = mentioned[0] || null;

            if (!target && context.participant && context.quotedMessage) {
                target = context.participant;
            }

            if (!target) {
                return reply(
                    '❌ Mention or reply to the member you want to warn.\n\n' +
                    'Example: .warn @user Breaking group rules'
                );
            }

            const participants = groupMetadata?.participants || [];

            const findParticipant = jid => participants.find(p =>
                [p.id, p.jid, p.lid].filter(Boolean).includes(jid)
            );

            const targetParticipant = findParticipant(target);

            if (!targetParticipant) {
                return reply('❌ I could not find that member in this group.');
            }

            const targetIsAdmin =
                targetParticipant.admin === 'admin' ||
                targetParticipant.admin === 'superadmin';

            if (targetIsAdmin) {
                return reply('❌ Group administrators cannot be warned.');
            }

            const botId = sock.user?.id || '';
            const botLid = sock.user?.lid || '';

            const botNumbers = [
                botId,
                botId.split(':')[0].split('@')[0] + '@s.whatsapp.net',
                botLid
            ].filter(Boolean);

            if (botNumbers.includes(target)) {
                return reply('🤖 I cannot warn myself.');
            }

            const reason = args
                .slice(mentioned.length ? 1 : 0)
                .join(' ')
                .trim() || 'Breaking group rules';

            const maxWarnings = Math.max(
                1,
                Number(config.maxWarnings) || 3
            );

            const warning = database.addWarning(
                from,
                target,
                reason
            );

            const count = warning.count;
            const remaining = Math.max(0, maxWarnings - count);
            const tag = '@' + target.split('@')[0];

            let text =
                '╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n' +
                '┃ ⚠️ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆 𝐍𝐎𝐓𝐈𝐂𝐄 ❌\n' +
                '┃\n' +
                `┃ 👤 𝐔𝐬𝐞𝐫: ${tag}\n` +
                `┃ 📝 𝐑𝐞𝐚𝐬𝐨𝐧: ${reason}\n` +
                `┃ ⚠️ 𝐖𝐚𝐫𝐧𝐢𝐧𝐠𝐬: ${count}/${maxWarnings}\n'`;

            let shouldRemove = count >= maxWarnings;

            if (shouldRemove) {
                text +=
                    '┃\n' +
                    '┃ 🚫 𝐌𝐀𝐗𝐈𝐌𝐔𝐌 𝐖𝐀𝐑𝐍𝐈𝐍𝐆𝐒 𝐑𝐄𝐀𝐂𝐇𝐄𝐃\n' +
                    '┃ Removal will be attempted.';
            } else {
                text +=
                    '┃\n' +
                    `┃ ⚠️ 𝐑𝐞𝐦𝐚𝐢𝐧𝐢𝐧𝐠 𝐰𝐚𝐫𝐧𝐬: ${remaining}\n` +
                    '┃ Another warning may result in removal.';
            }

            text +=
                '\n╰━━━━━━━━━━━━━━━━⬣\n\n' +
                '> Powered by ⚜️PRIME⚜️';

            await sock.sendMessage(
                from,
                {
                    text,
                    mentions: [target]
                },
                { quoted: msg }
            );

            if (shouldRemove) {
                if (!extra.isBotAdmin) {
                    return reply(
                        '⚠️ The warning limit was reached, but I cannot remove the member because I am not a group admin.'
                    );
                }

                try {
                    await sock.groupParticipantsUpdate(
                        from,
                        [target],
                        'remove'
                    );

                    database.clearWarnings(from, target);
                } catch (error) {
                    console.error('[WARN] Removal failed:', error.message);
                    await reply(
                        '⚠️ The warning limit was reached, but WhatsApp did not allow me to remove the member.'
                    );
                }
            }

        } catch (error) {
            console.error('[WARN COMMAND]', error);
            await extra.reply('❌ Warning command failed: ' + error.message);
        }
    }
};
