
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
            const context =
                msg.message?.extendedTextMessage?.contextInfo || {};

            const target =
                context.mentionedJid?.[0] ||
                (context.quotedMessage ? context.participant : null);

            if (!target) {
                return extra.reply(
                    '❌ Mention or reply to the member you want to warn.\n' +
                    'Example: .warn @user Breaking group rules'
                );
            }

            const participants =
                extra.groupMetadata?.participants || [];

            const sameIdentity = (a, b) => {
                if (!a || !b) return false;

                const clean = value =>
                    String(value).split('@')[0].split(':')[0];

                return clean(a) === clean(b);
            };

            const targetParticipant = participants.find(participant =>
                [
                    participant.id,
                    participant.jid,
                    participant.lid
                ].some(id => sameIdentity(id, target))
            );

            if (!targetParticipant) {
                return extra.reply(
                    '❌ That member could not be found in this group.'
                );
            }

            if (
                targetParticipant.admin === 'admin' ||
                targetParticipant.admin === 'superadmin'
            ) {
                return extra.reply(
                    '❌ Group administrators cannot be warned.'
                );
            }

            const selfIds = [
                sock.user?.id,
                sock.user?.lid
            ].filter(Boolean);

            if (selfIds.some(id => sameIdentity(id, target))) {
                return extra.reply('🤖 I cannot warn myself.');
            }

            const reason =
                args.join(' ').trim() || 'Breaking group rules';

            const maxWarnings = Math.max(
                1,
                Number(config.maxWarnings) || 3
            );

            const warning = database.addWarning(
                extra.from,
                target,
                reason
            );

            const count = Number(warning?.count) || 1;
            const remaining = Math.max(0, maxWarnings - count);

            const tag =
                `@${String(target).split('@')[0].split(':')[0]}`;

            const text =
                '╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n' +
                '┃ ⚠️ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆 — 𝐆𝐑𝐎𝐔𝐏 𝐑𝐔𝐋𝐄𝐒 ❌\n' +
                '┃\n' +
                `┃ 👤 ${tag}\n` +
                `┃ 📝 ${reason}\n` +
                `┃ ⚠️ Warnings: ${count}/${maxWarnings}\n` +
                `┃ ➤ Remaining warns: ${remaining}\n` +
                (remaining === 0
                    ? '┃ 🚫 Warning limit reached. Removal will be attempted.\n'
                    : '┃ Please follow the group rules.\n') +
                '╰━━━━━━━━━━━━━━━━⬣\n\n' +
                '> Powered by ⚜️PRIME⚜️';

            await sock.sendMessage(
                extra.from,
                {
                    text,
                    mentions: [target]
                },
                { quoted: msg }
            );

            if (count >= maxWarnings) {
                if (!extra.isBotAdmin) {
                    return extra.reply(
                        '⚠️ The warning limit was reached, but I cannot remove the member because I am not a group admin.'
                    );
                }

                try {
                    await sock.groupParticipantsUpdate(
                        extra.from,
                        [target],
                        'remove'
                    );

                    database.clearWarnings(extra.from, target);

                } catch (error) {
                    console.error(
                        '[WARN] Member removal failed:',
                        error.message
                    );

                    await extra.reply(
                        '⚠️ The warning limit was reached, but WhatsApp did not allow me to remove the member.'
                    );
                }
            }

        } catch (error) {
            console.error('[WARN COMMAND]', error);

            await extra.reply(
                '❌ Warning command failed: ' + error.message
            );
        }
    }
};
