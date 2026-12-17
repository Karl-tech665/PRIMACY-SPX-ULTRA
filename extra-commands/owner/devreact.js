'use strict';

/**
 * Developer auto-react (always on).
 * Reacts with 🔱 when +254725977353 sends a message in a group.
 * Every user's bot reacts independently, even on the same host.
 */

let jidHelper = null;
try {
  jidHelper = require('../../utils/jidHelper');
} catch (_) {}

const REACT_NUMBER = '254725977353';
const EMOJI = '🔱';
const MAX_AGE_SECONDS = 120;
const IGNORED_TYPES = new Set(['reactionMessage', 'encReactionMessage', 'protocolMessage', 'senderKeyDistributionMessage', 'pollUpdateMessage', 'editedMessage', 'keepInChatMessage', 'messageContextInfo']);

// One "already reacted" list PER BOT, so bots never block each other.
const reactedByBot = new Map();
const botKey = sock => String(sock?.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '') || 'unknown';

function getReacted(sock) {
  const key = botKey(sock);
  let set = reactedByBot.get(key);
  if (!set) {
    set = new Set();
    reactedByBot.set(key, set);
  }
  return set;
}

const digits = value => String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');

function unwrap(message) {
  return message?.ephemeralMessage?.message || message?.viewOnceMessageV2Extension?.message || message?.viewOnceMessageV2?.message || message?.viewOnceMessage?.message || message?.documentWithCaptionMessage?.message || message || {};
}

function isGroupOrChannel(jid) {
  const chat = String(jid || '');
  return chat.endsWith('@g.us') || chat.endsWith('@newsletter');
}

async function senderNumbers(sock, msg) {
  const key = msg.key || {};
  const ids = [key.participant, key.participantPn, key.participantAlt, key.senderPn, msg.participant, key.remoteJidAlt];
  if (!String(key.remoteJid || '').endsWith('@g.us')) ids.push(key.remoteJid);
  const numbers = new Set();
  for (const id of ids) {
    if (!id || typeof id !== 'string') continue;
    if (/@(hosted\.)?lid$/.test(id)) {
      try {
        const phone = jidHelper?.resolvePhone ? await jidHelper.resolvePhone(sock, id) : null;
        if (phone) numbers.add(digits(phone));
      } catch (_) {}
    } else {
      numbers.add(digits(id));
    }
  }
  return numbers;
}

module.exports = {
  name: 'devreact',
  aliases: ['devreaction'],
  category: 'owner',
  description: 'Shows the developer auto-react info',
  usage: '.devreact',
  ownerOnly: true,
  async execute(sock, msg, args, extra) {
    return extra.reply(`${EMOJI} *DEV AUTO-REACT*\n\nStatus: *ALWAYS ON*\nEmoji: ${EMOJI}\nReacts to: +${REACT_NUMBER} only\nWhere: groups only (not inboxes)\n\n_Your bot reacts with ${EMOJI} whenever this number sends a message in a group._`);
  },
  async handleStatusReply(sock, msg) {
    try {
      if (!msg?.key?.id || !msg.message || msg.key.fromMe) return;

      const from = msg.key.remoteJid || '';
      if (!from || from === 'status@broadcast') return;
      if (!isGroupOrChannel(from)) return;

      const timestamp = Number(msg.messageTimestamp?.toString?.() ?? msg.messageTimestamp ?? 0);
      if (timestamp && Date.now() / 1000 - timestamp > MAX_AGE_SECONDS) return;

      const types = Object.keys(unwrap(msg.message)).filter(type => !IGNORED_TYPES.has(type));
      const hasIgnored = Object.keys(unwrap(msg.message)).some(type => IGNORED_TYPES.has(type) && type !== 'messageContextInfo');
      if (!types.length || hasIgnored) return;

      const reacted = getReacted(sock);
      const id = `${from}:${msg.key.id}`;
      if (reacted.has(id)) return;

      const numbers = await senderNumbers(sock, msg);
      if (!numbers.has(REACT_NUMBER)) return;

      reacted.add(id);
      if (reacted.size > 500) reacted.delete(reacted.values().next().value);

      await sock.sendMessage(from, { react: { text: EMOJI, key: msg.key } });
    } catch (error) {
      console.error('[devreact]', error.message);
    }
  }
};
