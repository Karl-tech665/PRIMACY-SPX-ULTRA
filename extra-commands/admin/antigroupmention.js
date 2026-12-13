
'use strict';

const path = require('path');
const database = require(path.join(global.__CORE__, 'database'));

module.exports = {
    name: 'antigroupmention',
    aliases: ['agm'],
    category: 'admin',
    description: 'Block WhatsApp status mentions targeting this group',
    usage: '.antigroupmention on | off | set delete|warn|kick | get',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: false,

    async execute(sock, msg, args, extra) {
        try {
            const group = extra.from;
            const settings = database.getGroupSettings(group) || {};
            const option = String(args[0] || '').toLowerCase();

            if (!option || option === 'get') {
                const status =
                    settings.antigroupmention === true ? 'ON' : 'OFF';

                const action =
                    settings.antigroupmentionAction || 'delete';

                return extra.reply(
                    `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
                    `┃ 📌 Anti-Group Mention: *${status}*\n` +
                    `┃ ⚙️ Action: *${action}*\n` +
                    `╰━━━━━━━━━━━━━━━━⬣\n\n` +
                    `Usage:\n` +
                    `.antigroupmention on\n` +
                    `.antigroupmention off\n` +
                    `.antigroupmention set delete | warn | kick\n` +
                    `.antigroupmention get\n\n` +
                    `_Detects WhatsApp status-mention notifications addressed to this group._`
                );
            }

            if (option === 'on' || option === 'off') {
                database.updateGroupSettings(group, {
                    antigroupmention: option === 'on'
                });

                return extra.reply(
                    `✅ Anti-Group Mention ${option === 'on' ? 'enabled' : 'disabled'}.`
                );
            }

            if (option === 'set') {
                const action = String(args[1] || '').toLowerCase();

                if (!['delete', 'warn', 'kick'].includes(action)) {
                    return extra.reply(
                        'Usage: .antigroupmention set delete | warn | kick'
                    );
                }

                database.updateGroupSettings(group, {
                    antigroupmention: true,
                    antigroupmentionAction: action
                });

                return extra.reply(
                    `✅ Anti-Group Mention enabled. Action set to *${action}*.`
                );
            }

            return extra.reply(
                'Unknown option. Use .antigroupmention to see the commands.'
            );
        } catch (error) {
            console.error('[ANTIGROUPMENTION COMMAND]', error);

            return extra.reply(
                `❌ Anti-Group Mention command failed: ${error.message}`
            );
        }
    }
};
