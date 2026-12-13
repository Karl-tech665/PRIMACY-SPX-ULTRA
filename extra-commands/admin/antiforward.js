
'use strict';

const path = require('path');

const database = require(path.join(
    global.__CORE__,
    'database'
));

const config = require(path.join(
    global.__ROOT__,
    'config'
));

const {
    isAdmin,
    isBotAdmin,
    isOwner
} = require(path.join(
    global.__CORE__,
    'utils',
    'auth'
));

const {
    buildWarningText
} = require(path.join(
    global.__CORE__,
    'utils',
    'warningManager'
));

function unwrap(message) {
    let current = message || {};

    const wrappers = [
        'ephemeralMessage',
        'viewOnceMessage',
        'viewOnceMessageV2',
        'viewOnceMessageV2Extension',
        'documentWithCaptionMessage'
    ];

    for (let depth = 0; depth < 12; depth++) {
        const wrapper = wrappers.find(
            key => current?.[key]?.message
        );

        if (!wrapper) break;

        current = current[wrapper].message;
    }

    return current;
}

function isForwarded(msg) {
    const content = unwrap(msg?.message);

    const candidates = [
        content.extendedTextMessage,
        content.imageMessage,
        content.videoMessage,
        content.documentMessage,
        content.audioMessage,
        content.stickerMessage,
        content.contactMessage
    ].filter(Boolean);

    return candidates.some(item => {
        const context = item.contextInfo || {};

        return (
            context.isForwarded === true ||
            (Number(context.forwardingScore) || 0) > 0
        );
    });
}

function numberOf(jid) {
    return String(jid || '')
        .split('@')[0]
        .split(':')[0];
}

async function handleAntiforward(sock, msg) {
    try {
        const group = msg?.key?.remoteJid;
        const sender = msg?.key?.participant;

        if (
            !group?.endsWith('@g.us') ||
            !sender ||
            !msg.message ||
            msg.key.fromMe
        ) {
            return false;
        }

        const settings =
            database.getAntiforwardSettings(group);

        if (!settings?.antiforward || !isForwarded(msg)) {
            return false;
        }

        if (
            await isAdmin(sock, group, sender, msg) ||
            isOwner(sender, {})
        ) {
            return false;
        }

        if (!await isBotAdmin(sock, group)) {
            await sock.sendMessage(group, {
                text:
                    '⚠️ AntiForward is enabled, but I need group-admin rights ' +
                    'to delete forwarded messages or remove members.'
            });

            return true;
        }

        const action = [
            'delete',
            'warn',
            'kick'
        ].includes(settings.antiforwardAction)
            ? settings.antiforwardAction
            : 'delete';

        const maxWarnings = Math.max(
            1,
            Number(settings.antiforwardMaxWarnings) || 3
        );

        const senderTag = `@${numberOf(sender)}`;

        try {
            await sock.sendMessage(group, {
                delete: msg.key
            });
        } catch (error) {
            console.error(
                '[ANTIFORWARD] Message deletion failed:',
                error.message
            );
        }

        if (action === 'kick') {
            try {
                await sock.groupParticipantsUpdate(
                    group,
                    [sender],
                    'remove'
                );

                await sock.sendMessage(group, {
                    text:
                        `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
                        `┃ 🚫 FORWARDING NOT ALLOWED\n` +
                        `┃ ${senderTag} was removed for forwarding a message.\n` +
                        `╰━━━━━━━━━━━━━━━━⬣\n\n` +
                        '> Powered by ⚜️PRIME⚜️',
                    mentions: [sender]
                });
            } catch (error) {
                await sock.sendMessage(group, {
                    text:
                        `⚠️ AntiForward could not remove ${senderTag}: ${error.message}`,
                    mentions: [sender]
                });
            }

            return true;
        }

        if (action === 'warn') {
            const count = Number(
                database.addAntiforwardWarning(group, sender)
            ) || 1;

            if (count >= maxWarnings) {
                try {
                    await sock.groupParticipantsUpdate(
                        group,
                        [sender],
                        'remove'
                    );

                    database.clearAllAntiforwardWarnings(
                        group,
                        sender
                    );

                    await sock.sendMessage(group, {
                        text:
                            `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
                            `┃ 🚫 FORWARDING WARNING LIMIT REACHED\n` +
                            `┃ ${senderTag} was removed.\n` +
                            `┃ Warnings: ${count}/${maxWarnings}\n` +
                            `╰━━━━━━━━━━━━━━━━⬣\n\n` +
                            '> Powered by ⚜️PRIME⚜️',
                        mentions: [sender]
                    });
                } catch (error) {
                    console.error(
                        '[ANTIFORWARD] Removal failed:',
                        error.message
                    );

                    await sock.sendMessage(group, {
                        text:
                            buildWarningText(
                                sender,
                                'FORWARDED MESSAGE',
                                count,
                                maxWarnings
                            ) +
                            `\n\n⚠️ Removal failed: ${error.message}`,
                        mentions: [sender]
                    });
                }

                return true;
            }

            await sock.sendMessage(group, {
                text: buildWarningText(
                    sender,
                    'FORWARDED MESSAGE',
                    count,
                    maxWarnings
                ),
                mentions: [sender]
            });

            return true;
        }

        await sock.sendMessage(group, {
            text:
                `↩️ AntiForward: ${senderTag}'s forwarded message was deleted.`,
            mentions: [sender]
        });

        return true;
    } catch (error) {
        console.error(
            '[ANTIFORWARD] Handler failed:',
            error
        );

        return false;
    }
}

module.exports = {
    name: 'antiforward',
    aliases: [
        'noforward',
        'antiforw',
        'forwardprotect'
    ],
    category: 'admin',
    description: 'Prevent non-admins from forwarding messages in the group',
    usage: '.antiforward on/off/action/warns',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: false,

    handleAntiforward,

    async execute(sock, msg, args, extra) {
        try {
            const { from, reply, react } = extra;
            const sub = String(args[0] || '').toLowerCase();
            const settings =
                database.getAntiforwardSettings(from);

            if (!sub) {
                return reply(
                    `🛡️ *AntiForward*\n` +
                    `Status: *${settings.antiforward ? 'ON' : 'OFF'}*\n` +
                    `Action: *${settings.antiforwardAction || 'delete'}*\n` +
                    `Warning limit: *${settings.antiforwardMaxWarnings || 3}*\n\n` +
                    `.antiforward on\n` +
                    `.antiforward off\n` +
                    `.antiforward action delete|warn|kick\n` +
                    `.antiforward warns <number>`
                );
            }

            if (sub === 'on' || sub === 'off') {
                database.updateAntiforwardSettings(
                    from,
                    sub === 'on',
                    settings.antiforwardAction || 'delete',
                    settings.antiforwardMaxWarnings || 3
                );

                await react(sub === 'on' ? '✅' : '❌');

                return reply(
                    `AntiForward ${sub === 'on' ? 'enabled' : 'disabled'}.`
                );
            }

            if (sub === 'action') {
                const action = String(
                    args[1] || ''
                ).toLowerCase();

                if (!['delete', 'warn', 'kick'].includes(action)) {
                    return reply(
                        'Valid actions: delete | warn | kick'
                    );
                }

                database.updateAntiforwardSettings(
                    from,
                    true,
                    action,
                    settings.antiforwardMaxWarnings || 3
                );

                return reply(
                    `✅ AntiForward action set to *${action}* and enabled.`
                );
            }

            if (sub === 'warns' || sub === 'warnings') {
                const limit = Number(args[1]);

                if (
                    !Number.isInteger(limit) ||
                    limit < 1 ||
                    limit > 20
                ) {
                    return reply(
                        'Usage: .antiforward warns <number 1-20>'
                    );
                }

                database.updateAntiforwardSettings(
                    from,
                    settings.antiforward,
                    settings.antiforwardAction || 'delete',
                    limit
                );

                return reply(
                    `✅ AntiForward warning limit set to ${limit}.`
                );
            }

            return reply(
                'Usage: .antiforward on/off/action delete|warn|kick/warns <number>'
            );
        } catch (error) {
            console.error(
                '[ANTIFORWARD COMMAND]',
                error
            );

            return extra.reply(
                `❌ AntiForward command failed: ${error.message}`
            );
        }
    }
};
