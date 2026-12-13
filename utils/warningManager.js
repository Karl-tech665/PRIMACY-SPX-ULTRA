
'use strict';

const database = require('../database');
const identity = require('./identity');
const { isBotAdmin } = require('./auth');

const DEFAULT_WARNING_LIMIT = 3;

function getWarningLimit() {
    return DEFAULT_WARNING_LIMIT;
}

function userNumber(jid) {
    return String(jid || '')
        .split('@')[0]
        .split(':')[0];
}

function buildWarningText(user, reason, count, limit) {
    const remaining = Math.max(0, limit - count);

    return [
        '╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣',
        '┃',
        '┃ ⚠️ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆 — 𝐑𝐔𝐋𝐄 𝐕𝐈𝐎𝐋𝐀𝐓𝐈𝐎𝐍 ❌',
        '┃',
        `┃ 👤 @${userNumber(user)}`,
        `┃ 📝 ${String(reason || 'Breaking group rules').trim()}`,
        `┃ ⚠️ Warnings: ${count}/${limit}`,
        `┃ ➤ Remaining warns: ${remaining}`,
        remaining === 0
            ? '┃ 🚫 Warning limit reached. Removal will be attempted.'
            : '┃ Please follow the group rules.',
        '╰━━━━━━━━━━━━━━━━⬣',
        '',
        '> Powered by ⚜️PRIME⚜️'
    ].join('\n');
}

async function issueWarning(sock, group, user, reason, options = {}) {
    if (!group || !group.endsWith('@g.us')) {
        throw new Error('Warnings can only be issued in a group.');
    }

    if (!user) {
        throw new Error('A valid group member is required.');
    }

    const aliases = new Set([String(user)]);

    try {
        const ids = await identity.expandLive(
            sock,
            user,
            new Set()
        );

        for (const id of ids) {
            aliases.add(`${id}@s.whatsapp.net`);
            aliases.add(`${id}@lid`);
            aliases.add(`${id}@hosted.lid`);
        }
    } catch (error) {
        console.warn(
            '[WARNING] Member identity lookup failed:',
            error.message
        );
    }

    let warningUser = String(user);
    let highestCount = 0;

    for (const candidate of aliases) {
        const record = database.getWarnings(group, candidate);
        const count = Number(record?.count) || 0;

        if (count > highestCount) {
            highestCount = count;
            warningUser = candidate;
        }
    }

    const limit = getWarningLimit();

    const record = database.addWarning(
        group,
        warningUser,
        reason || 'Breaking group rules'
    );

    if (!record || !Number.isFinite(Number(record.count))) {
        throw new Error('Could not save the warning.');
    }

    const count = Number(record.count);

    await sock.sendMessage(
        group,
        {
            text: buildWarningText(user, reason, count, limit),
            mentions: [user]
        },
        options.quoted
            ? { quoted: options.quoted }
            : undefined
    );

    let removed = false;
    let removalError = null;

    if (count >= limit) {
        try {
            if (!await isBotAdmin(sock, group)) {
                throw new Error(
                    'The bot must be a group admin to remove this member.'
                );
            }

            await sock.groupParticipantsUpdate(
                group,
                [user],
                'remove'
            );

            database.clearWarnings(group, warningUser);
            removed = true;
        } catch (error) {
            removalError = error.message;

            await sock.sendMessage(group, {
                text:
                    `⚠️ Warning limit reached for @${userNumber(user)}, ` +
                    `but removal failed: ${removalError}`,
                mentions: [user]
            }).catch(() => {});
        }
    }

    return {
        count,
        limit,
        remaining: Math.max(0, limit - count),
        removed,
        removalError
    };
}

module.exports = {
    getWarningLimit,
    buildWarningText,
    issueWarning
};
