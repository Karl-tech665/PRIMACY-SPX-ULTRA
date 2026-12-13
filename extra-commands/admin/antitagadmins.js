
'use strict';

const fs = require('fs');
const path = require('path');

const identity = require(path.join(
    global.__CORE__,
    'utils',
    'identity'
));

const { isBotAdmin } = require(path.join(
    global.__CORE__,
    'utils',
    'auth'
));

const { issueWarning } = require(path.join(
    global.__CORE__,
    'utils',
    'warningManager'
));

const CONFIG_PATH = path.join(
    __dirname,
    '../../data/antitagadmins.json'
);

function loadConfig() {
    try {
        fs.mkdirSync(path.dirname(CONFIG_PATH), {
            recursive: true
        });

        if (!fs.existsSync(CONFIG_PATH)) {
            fs.writeFileSync(CONFIG_PATH, '{}');
        }

        const parsed = JSON.parse(
            fs.readFileSync(CONFIG_PATH, 'utf8')
        );

        return parsed && typeof parsed === 'object'
            ? parsed
            : {};
    } catch (error) {
        console.error(
            '[ANTITAGADMINS] Config read failed:',
            error.message
        );

        return {};
    }
}

function saveConfig(config) {
    try {
        fs.mkdirSync(path.dirname(CONFIG_PATH), {
            recursive: true
        });

        const temporary = `${CONFIG_PATH}.tmp`;

        fs.writeFileSync(
            temporary,
            JSON.stringify(config, null, 2)
        );

        fs.renameSync(temporary, CONFIG_PATH);

        return true;
    } catch (error) {
        console.error(
            '[ANTITAGADMINS] Config save failed:',
            error.message
        );

        return false;
    }
}

function unwrap(message) {
    let current = message || {};

    const wrappers = [
        'ephemeralMessage',
        'viewOnceMessage',
        'viewOnceMessageV2',
        'viewOnceMessageV2Extension',
        'documentWithCaptionMessage'
    ];

    for (let depth = 0; depth < 10; depth++) {
        const wrapper = wrappers.find(
            key => current?.[key]?.message
        );

        if (!wrapper) break;

        current = current[wrapper].message;
    }

    return current;
}

function contextInfo(message) {
    const content = unwrap(message);

    return (
        content.extendedTextMessage?.contextInfo ||
        content.imageMessage?.contextInfo ||
        content.videoMessage?.contextInfo ||
        content.documentMessage?.contextInfo ||
        content.audioMessage?.contextInfo ||
        {}
    );
}

const ACTION_LABELS = {
    kick: '👢 Kick',
    warn: '⚠️ Warn',
    delete: '🗑️ Delete'
};

module.exports = {
    name: 'antitagadmins',
    aliases: [
        'antiadmintag',
        'antitagadmin',
        'notagadmin'
    ],
    category: 'admin',
    description: 'Prevent non-admins from tagging group administrators',
    usage: '.antitagadmins on [kick|warn|delete] | .antitagadmins off',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: false,

    async execute(sock, msg, args, extra) {
        const group = extra.from;
        const cfg = loadConfig();

        const current = cfg[group] || {
            enabled: false,
            action: 'warn'
        };

        const option = String(args[0] || '').toLowerCase();

        if (!option) {
            return extra.reply(
                `🛡️ *AntiTagAdmins*\n` +
                `Status: *${current.enabled ? 'ON' : 'OFF'}*\n` +
                `Action: *${ACTION_LABELS[current.action] || current.action}*\n\n` +
                `.antitagadmins on [kick|warn|delete]\n` +
                `.antitagadmins off`
            );
        }

        if (option === 'off') {
            current.enabled = false;
            cfg[group] = current;

            return saveConfig(cfg)
                ? extra.reply('🛡️ AntiTagAdmins disabled.')
                : extra.reply('❌ Could not save AntiTagAdmins settings.');
        }

        if (option === 'on') {
            const action = String(args[1] || 'warn').toLowerCase();

            if (!['kick', 'warn', 'delete'].includes(action)) {
                return extra.reply(
                    'Valid actions: kick | warn | delete'
                );
            }

            current.enabled = true;
            current.action = action;
            cfg[group] = current;

            return saveConfig(cfg)
                ? extra.reply(
                    `🛡️ AntiTagAdmins enabled. Action: *${ACTION_LABELS[action]}*.`
                )
                : extra.reply('❌ Could not save AntiTagAdmins settings.');
        }

        return extra.reply(
            'Usage: .antitagadmins on [kick|warn|delete] | .antitagadmins off'
        );
    },

    async handleMessage(sock, msg, groupMetadata, sender, group) {
        try {
            if (
                !group?.endsWith('@g.us') ||
                !msg?.key ||
                msg.key.fromMe
            ) {
                return false;
            }

            const cfg = loadConfig();
            const groupCfg = cfg[group];

            if (!groupCfg?.enabled) return false;

            const mentioned =
                contextInfo(msg.message).mentionedJid || [];

            if (!Array.isArray(mentioned) || !mentioned.length) {
                return false;
            }

            const participants =
                groupMetadata?.participants || [];

            const senderIds = await identity.senderIds(
                sock,
                msg,
                sender
            );

            const senderIsAdmin = participants.some(participant => {
                const ids = identity.participantIds(participant);

                return participant.admin &&
                    [...senderIds].some(id => ids.has(id));
            });

            if (senderIsAdmin) return false;

            const adminIds = participants
                .filter(participant => participant.admin)
                .map(participant =>
                    identity.participantIds(participant)
                );

            const taggedAdmins = mentioned.filter(jid => {
                const ids = identity.expand(jid, new Set());

                return adminIds.some(adminSet =>
                    [...ids].some(id => adminSet.has(id))
                );
            });

            if (!taggedAdmins.length) return false;

            const action = [
                'delete',
                'warn',
                'kick'
            ].includes(groupCfg.action)
                ? groupCfg.action
                : 'warn';

            try {
                if (await isBotAdmin(sock, group)) {
                    await sock.sendMessage(group, {
                        delete: msg.key
                    });
                } else if (action !== 'warn') {
                    await sock.sendMessage(group, {
                        text:
                            '⚠️ AntiTagAdmins detected an admin mention, ' +
                            'but I need group-admin rights to delete the message or remove the sender.'
                    });

                    return true;
                }
            } catch (error) {
                console.error(
                    '[ANTITAGADMINS] Delete failed:',
                    error.message
                );
            }

            if (action === 'warn') {
                await issueWarning(
                    sock,
                    group,
                    sender,
                    'TAGGING GROUP ADMINISTRATORS'
                );

                return true;
            }

            if (action === 'kick') {
                if (!await isBotAdmin(sock, group)) {
                    return true;
                }

                await sock.groupParticipantsUpdate(
                    group,
                    [sender],
                    'remove'
                );

                await sock.sendMessage(group, {
                    text:
                        `🚫 @${String(sender).split('@')[0].split(':')[0]} ` +
                        'was removed for tagging group administrators.',
                    mentions: [sender]
                });

                return true;
            }

            return true;
        } catch (error) {
            console.error(
                '[ANTITAGADMINS] Handler failed:',
                error
            );

            return false;
        }
    }
};
