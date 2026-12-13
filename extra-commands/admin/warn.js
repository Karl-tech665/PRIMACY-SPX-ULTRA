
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

const {
    issueWarning
} = require(path.join(
    global.__CORE__,
    'utils',
    'warningManager'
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

function sameMember(a, b) {
    if (!a || !b) return false;

    const left = String(a)
        .split('@')[0]
        .split(':')[0];

    const right = String(b)
        .split('@')[0]
        .split(':')[0];

    return left === right || a === b;
}

module.exports = {
    name: 'warn',
    aliases: ['warning'],
    category: 'admin',
    description: 'Warn a group member and remove them at the warning limit',
    usage: '.warn @user <reason>',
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
                    '❌ Mention or reply to the member you want to warn.\n' +
                    'Example: .warn @user Breaking group rules'
                );
            }

            const participants =
                extra.groupMetadata?.participants || [];

            const targetIds = identity.expand(
                target,
                new Set()
            );

            const participant = participants.find(item => {
                const ids = identity.participantIds(item);

                return (
                    [...targetIds].some(id => ids.has(id)) ||
                    [
                        item.id,
                        item.jid,
                        item.lid
                    ].some(id => sameMember(id, target))
                );
            });

            if (!participant) {
                return extra.reply(
                    '❌ That member could not be found in this group.'
                );
            }

            if (
                participant.admin === 'admin' ||
                participant.admin === 'superadmin'
            ) {
                return extra.reply(
                    '❌ Group administrators cannot be warned.'
                );
            }

            const botIds = await identity.senderIds(
                sock,
                null,
                sock.user?.id
            );

            const targetIdentity =
                identity.participantIds(participant);

            if (
                [...botIds].some(id => targetIdentity.has(id))
            ) {
                return extra.reply(
                    '🤖 I cannot warn myself.'
                );
            }

            const reason =
                args.join(' ').trim() ||
                'Breaking group rules';

            const result = await issueWarning(
                sock,
                extra.from,
                target,
                reason,
                { quoted: msg }
            );

            if (result.removed) {
                console.log(
                    `[WARN] Removed ${target} from ${extra.from} after ${result.count} warnings.`
                );
            }
        } catch (error) {
            console.error('[WARN COMMAND]', error);

            await extra.reply(
                `❌ Warning command failed: ${error.message}`
            );
        }
    }
};
