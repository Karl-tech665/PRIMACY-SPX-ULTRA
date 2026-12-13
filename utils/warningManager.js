
'use strict';

const database = require('../database');
const config = require('../config');
const identity = require('./identity');

function maxWarnings() {
    const value = Number(config.maxWarnings);

    return Number.isFinite(value) && value > 0
        ? Math.floor(value)
        : 3;
}

function userNumber(jid) {
    return String(jid || '')
        .split('@')[0]
        .split(':')[0];
}

function buildWarningText(user, reason, count, limit) {
    const remaining = Math.max(0, limit - count);
    const tag = `@${userNumber(user)}`;

    return [
        '╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣',
        '┃ ⚠️ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆 — 𝐑𝐔𝐋𝐄 𝐕𝐈𝐎𝐋𝐀𝐓𝐈𝐎𝐍 ❌',
        '┃',
        `┃ 👤 ${tag}`,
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
    if (!group || !String(group).endsWith('@g.us')) {
        throw new Error('Warnings can only be issued in a group.');
    }

    if (!user || typeof user !== 'string' || !user.includes('@')) {
        throw new Error('A valid group member JID is required.');
    }

    // Keep one warning history when WhatsApp alternates between PN and LID.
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
        // The supplied JID remains usable if identity lookup fails.
    }

    let warningUser = String(user);
    let highestCount = -1;

    for (const candidate of aliases) {
        const existing = database.getWarnings(group, candidate);
        const count = Math.max(
            0,
            Number(existing?.count) || 0
        );

        if (count > highestCount) {
            highestCount = count;
            warningUser = candidate;
        }
    }

    const limit = maxWarnings();

    const record = database.addWarning(
        group,
        warningUser,
        reason || 'Breaking group rules'
    );

    const count = Math.max(
        1,
        Number(record?.count) || 1
    );

    await sock.sendMessage(
        group,
        {
            text: buildWarningText(
                user,
                reason,
                count,
                limit
            ),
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
            const { isBotAdmin } = require('./auth');

            if (!await isBotAdmin(sock, group)) {
                removalError =
                    'The warning limit was reached, but the bot is not a group admin.';
            } else {
                await sock.groupParticipantsUpdate(
                    group,
                    [user],
                    'remove'
                );

                database.clearWarnings(
                    group,
                    warningUser
                );

                removed = true;
            }
        } catch (error) {
            removalError = error.message || String(error);
        }

        if (removalError) {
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
    maxWarnings,
    buildWarningText,
    issueWarning
};
