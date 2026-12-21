'use strict';

const settingsStore = require('../../utils/settingsStore');
const identity = require('../../utils/identity');

const SETTING_SUFFIX = '_myreact';
const IGNORED_TYPES = new Set([
    'reactionMessage',
    'encReactionMessage',
    'protocolMessage',
    'senderKeyDistributionMessage'
]);

const reactedBySocket = new WeakMap();

function digits(value) {
    return String(value || '')
        .split('@')[0]
        .split(':')[0]
        .replace(/\D/g, '');
}

function getSessionNumber(sock) {
    return digits(sock && sock.user && sock.user.id);
}

function getEmojiSetting(sock) {
    const number = getSessionNumber(sock);
    if (!number) return null;

    const emoji = settingsStore.get(number + SETTING_SUFFIX, null);
    return typeof emoji === 'string' && emoji.trim()
        ? emoji.trim()
        : null;
}

function isSingleEmoji(value) {
    const emoji = String(value || '').trim();

    if (!emoji || /\s/.test(emoji) || /[a-z0-9]/i.test(emoji)) {
        return false;
    }

    if (!/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3]/u.test(emoji)) {
        return false;
    }

    if (typeof Intl.Segmenter === 'function') {
        const segments = [...new Intl.Segmenter(undefined, {
            granularity: 'grapheme'
        }).segment(emoji)];

        return segments.length === 1;
    }

    return Array.from(emoji).length <= 12;
}

function getReacted(sock) {
    let reacted = reactedBySocket.get(sock);

    if (!reacted) {
        reacted = new Set();
        reactedBySocket.set(sock, reacted);
    }

    return reacted;
}

async function isSessionHolderMessage(sock, msg) {
    if (msg && msg.key && msg.key.fromMe) {
        return true;
    }

    const sessionNumber = getSessionNumber(sock);
    if (!sessionNumber) return false;

    const key = msg && msg.key ? msg.key : {};
    const candidates = [
        key.participant,
        key.participantPn,
        key.participantAlt,
        key.senderPn,
        key.remoteJidAlt,
        msg && msg.participant,
        msg && msg.senderPn,
        msg && msg.sender
    ].filter(value => typeof value === 'string' && value);

    const senderIds = new Set();

    try {
        const resolved = await identity.senderIds(
            sock,
            msg,
            candidates[0] || ''
        );

        for (const value of resolved) {
            senderIds.add(digits(value));
        }
    } catch (_) {
        // Try the individual sender identifiers below.
    }

    for (const candidate of candidates) {
        try {
            await identity.expandLive(sock, candidate, senderIds);
        } catch (_) {
            // Continue with other identifiers.
        }
    }

    return senderIds.has(sessionNumber);
}

async function handleSessionReaction(sock, msg) {
    try {
        const from = String(
            msg && msg.key && msg.key.remoteJid || ''
        );

        // This feature is deliberately restricted to groups and channels.
        if (
            !from.endsWith('@g.us') &&
            !from.endsWith('@newsletter')
        ) {
            return;
        }

        if (!msg || !msg.key || !msg.key.id || !msg.message) return;

        const emoji = getEmojiSetting(sock);
        if (!emoji) return;

        const messageContent =
            msg.message.ephemeralMessage && msg.message.ephemeralMessage.message ||
            msg.message.viewOnceMessageV2 && msg.message.viewOnceMessageV2.message ||
            msg.message.viewOnceMessage && msg.message.viewOnceMessage.message ||
            msg.message;

        const messageTypes = Object.keys(messageContent || {});

        if (
            !messageTypes.length ||
            messageTypes.some(type => IGNORED_TYPES.has(type))
        ) {
            return;
        }

        if (!(await isSessionHolderMessage(sock, msg))) {
            return;
        }

        const reacted = getReacted(sock);
        const messageId = from + ':' + msg.key.id;

        if (reacted.has(messageId)) return;

        reacted.add(messageId);

        if (reacted.size > 500) {
            reacted.delete(reacted.values().next().value);
        }

        if (from.endsWith('@newsletter')) {
            if (typeof sock.newsletterReactMessage !== 'function') {
                console.error('[myreact] newsletterReactMessage is unavailable.');
                return;
            }

            const serverId = msg.newsletterServerId || msg.key.id;
            await sock.newsletterReactMessage(from, String(serverId), emoji);
            return;
        }

        await sock.sendMessage(from, {
            react: {
                text: emoji,
                key: msg.key
            }
        });
    } catch (error) {
        console.error('[myreact] Reaction failed:', error.message);
    }
}

module.exports = {
    name: 'myreact',
    aliases: ['sessionreact', 'ownerreact'],
    category: 'owner',
    description: 'Set a custom reaction for this session holder in groups and channels',
    usage: '.myreact <emoji|off|status>',
    ownerOnly: true,

    async execute(sock, msg, args, extra) {
        const sessionNumber = String(
            extra && extra.sessionOwner || getSessionNumber(sock)
        ).replace(/\D/g, '');

        if (!sessionNumber) {
            return extra.reply('Could not identify this bot session.');
        }

        const option = String(args && args[0] || '').trim().toLowerCase();

        if (!option || option === 'status') {
            const current = settingsStore.get(
                sessionNumber + SETTING_SUFFIX,
                null
            );

            return extra.reply(
                current
                    ? '✨ *SESSION REACTION*\n\nStatus: *ON*\nEmoji: ' + current +
                      '\nScope: Groups and channels\n\nUse .myreact <emoji> to change it or .myreact off to disable it.'
                    : '✨ *SESSION REACTION*\n\nStatus: *OFF*\n\nUse .myreact <emoji> to enable a custom reaction for this session only.'
            );
        }

        if (option === 'off' || option === 'disable') {
            settingsStore.set(sessionNumber + SETTING_SUFFIX, null);
            return extra.reply('Your session custom reaction is now OFF.');
        }

        const emoji = args.join('').trim();

        if (!isSingleEmoji(emoji)) {
            return extra.reply(
                'Send one valid emoji.\n\nExample: .myreact ❤️\nDisable: .myreact off'
            );
        }

        settingsStore.set(sessionNumber + SETTING_SUFFIX, emoji);

        return extra.reply(
            '✅ *SESSION REACTION SAVED*\n\nEmoji: ' + emoji +
            '\nApplies to: This session only\nWhere: Groups and channels\n\nOther paired users will not inherit this setting.'
        );
    },

    async handleStatusReply(sock, msg) {
        await handleSessionReaction(sock, msg);
    }
};
