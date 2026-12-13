
'use strict';

const path = require('path');
const database = require(path.join(global.__CORE__, 'database'));
const {
    isAdmin,
    isBotAdmin
} = require(path.join(global.__CORE__, 'utils', 'auth'));
const {
    issueWarning
} = require(path.join(global.__CORE__, 'utils', 'warningManager'));

const tracker = new Map();
const processed = new Map();

const DEFAULT_LIMIT = 5;
const DEFAULT_WINDOW = 5;

function prune(times, windowMs, now) {
    while (times.length && times[0] <= now - windowMs) {
        times.shift();
    }
}

async function handleAntispam(sock, msg) {
    try {
        const group = msg?.key?.remoteJid;
        const sender = msg?.key?.participant;
        const messageId = msg?.key?.id;

        if (
            !group?.endsWith('@g.us') ||
            !sender ||
            !messageId ||
            !msg.message ||
            msg.key.fromMe
        ) {
            return false;
        }

        const unique = `${group}|${messageId}|${sender}`;
        const now = Date.now();

        if (
            processed.has(unique) &&
            now - processed.get(unique) < 120000
        ) {
            return false;
        }

        processed.set(unique, now);

        if (processed.size > 3000) {
            for (const [key, time] of processed) {
                if (now - time > 120000) {
                    processed.delete(key);
                }
            }
        }

        const settings = database.getGroupSettings(group) || {};

        if (settings.antiSpam !== true) {
            return false;
        }

        if (await isAdmin(sock, group, sender, msg)) {
            return false;
        }

        const limit = Math.max(
            2,
            Math.min(
                100,
                Number(settings.antiSpamLimit) || DEFAULT_LIMIT
            )
        );

        const seconds = Math.max(
            1,
            Math.min(
                300,
                Number(settings.antiSpamWindow) || DEFAULT_WINDOW
            )
        );

        const configuredAction = String(
            settings.antiSpamAction || 'delete'
        ).toLowerCase();

        const action = [
            'delete',
            'warn',
            'kick',
            'mute'
        ].includes(configuredAction)
            ? configuredAction
            : 'delete';

        if (!tracker.has(group)) {
            tracker.set(group, new Map());
        }

        const users = tracker.get(group);
        const times = users.get(sender) || [];

        prune(times, seconds * 1000, now);
        times.push(now);
        users.set(sender, times);

        if (times.length < limit) {
            return false;
        }

        users.delete(sender);

        if (!users.size) {
            tracker.delete(group);
        }

        try {
            await sock.sendMessage(group, {
                delete: msg.key
            });
        } catch (error) {
            console.error(
                '[ANTISPAM] Delete failed:',
                error.message
            );
        }

        if (action === 'kick') {
            if (!await isBotAdmin(sock, group)) {
                await sock.sendMessage(group, {
                    text:
                        `⚠️ Anti-Spam detected @${sender.split('@')[0].split(':')[0]}, ` +
                        'but I cannot remove them until I am a group admin.',
                    mentions: [sender]
                });

                return true;
            }

            await sock.groupParticipantsUpdate(
                group,
                [sender],
                'remove'
            );

            await sock.sendMessage(group, {
                text:
                    `🚫 Anti-Spam: @${sender.split('@')[0].split(':')[0]} ` +
                    'was removed for repeated messages.',
                mentions: [sender]
            });

            return true;
        }

        if (action === 'delete') {
            return true;
        }

        // WhatsApp has no supported per-member mute action.
        // Keep the old "mute" setting compatible as delete + warning.
        try {
            await issueWarning(
                sock,
                group,
                sender,
                `ANTI-SPAM (${limit} messages in ${seconds}s)`
            );
        } catch (error) {
            console.error(
                '[ANTISPAM] Warning failed:',
                error.message
            );

            await sock.sendMessage(group, {
                text:
                    `⚠️ Anti-Spam detected repeated messages from ` +
                    `@${sender.split('@')[0].split(':')[0]}.`,
                mentions: [sender]
            });
        }

        return true;
    } catch (error) {
        console.error('[ANTISPAM] Handler failed:', error);
        return false;
    }
}

module.exports = {
    name: 'antispam',
    aliases: ['spamprotect', 'nospam'],
    category: 'admin',
    description: 'Prevent repeated messages in groups',
    usage: '.antispam on/off/set/action',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: false,

    handleAntispam,

    async execute(sock, msg, args, extra) {
        const group = extra.from;
        const reply = extra.reply;
        const settings = database.getGroupSettings(group) || {};
        const sub = String(args[0] || '').toLowerCase();

        if (!sub) {
            const limit =
                settings.antiSpamLimit || DEFAULT_LIMIT;

            const seconds =
                settings.antiSpamWindow || DEFAULT_WINDOW;

            const action =
                settings.antiSpamAction || 'delete';

            return reply(
                `🛡️ *Anti-Spam Settings*\n` +
                `━━━━━━━━━━━━━━━\n` +
                `📌 Status: *${settings.antiSpam ? 'ON' : 'OFF'}*\n` +
                `📊 Limit: *${limit} messages / ${seconds}s*\n` +
                `⚡ Action: *${action}*\n\n` +
                `Commands:\n` +
                `.antispam on\n` +
                `.antispam off\n` +
                `.antispam set <count> <seconds>\n` +
                `.antispam action delete|warn|kick|mute\n\n` +
                `Note: mute is enforced as delete + warning because WhatsApp does not support muting one member individually.`
            );
        }

        if (sub === 'on' || sub === 'off') {
            database.updateGroupSettings(group, {
                antiSpam: sub === 'on'
            });

            if (sub === 'off') {
                tracker.delete(group);
            }

            return reply(
                `✅ Anti-Spam ${sub === 'on' ? 'enabled' : 'disabled'}.`
            );
        }

        if (sub === 'set') {
            const count = Number(args[1]);
            const seconds = Number(args[2]);

            if (
                !Number.isInteger(count) ||
                count < 2 ||
                count > 100 ||
                !Number.isInteger(seconds) ||
                seconds < 1 ||
                seconds > 300
            ) {
                return reply(
                    'Usage: .antispam set <count 2-100> <seconds 1-300>'
                );
            }

            database.updateGroupSettings(group, {
                antiSpamLimit: count,
                antiSpamWindow: seconds
            });

            tracker.delete(group);

            return reply(
                `✅ Anti-Spam threshold set to ${count} messages in ${seconds} seconds.`
            );
        }

        if (sub === 'action') {
            const action = String(args[1] || '').toLowerCase();

            if (!['delete', 'warn', 'kick', 'mute'].includes(action)) {
                return reply(
                    'Valid actions: delete | warn | kick | mute'
                );
            }

            database.updateGroupSettings(group, {
                antiSpamAction: action
            });

            return reply(
                `✅ Anti-Spam action set to ${action}.`
            );
        }

        return reply(
            'Unknown option. Use .antispam to see the commands.'
        );
    }
};
