'use strict';

/**
 * Developer auto-react
 *
 * Reacts with 🔱 only when +254725977353 (and no other number, including
 * the other owner number) sends a message, and only in groups or channels -
 * never in a private inbox/DM chat.
 *
 * It works through the "handleStatusReply" hook that utils/vendorEvents.js
 * calls for every new incoming message, so no change to index.js is needed.
 *
 * Always on for every user's bot. There is no off switch.
 *
 * NOTE: this file has now reverted to an earlier, broader version THREE
 * times. If that happens again, something in your deploy/sync process is
 * overwriting it on every deploy - find and fix that before re-patching
 * this a fourth time, or it will just keep resetting.
 */

let jidHelper = null;
try {
  jidHelper = require('../../utils/jidHelper');
} catch (_) {}

const REACT_NUMBER = '254725977353';
const EMOJI = '🔱';
const MAX_AGE_SECONDS = 120;
const IGNORED_TYPES = new Set(['reactionMessage', 'encReactionMessage', 'protocolMessage', 'senderKeyDistributionMessage', 'pollUpdateMessage', 'editedMessage', 'keepInChatMessage', 'messageContextInfo']);
// One "already reacted" list PER BOT (keyed by the bot's own number).
// A single shared list made the first user's bot claim the message and every
// other user's bot on the same host skip it.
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
  description: 'Shows the developer auto-react settings',
  usage: '.devreact',
  ownerOnly: true,
  async execute(sock, msg, args, extra) {
    return extra.reply(`${EMOJI} *DEV AUTO-REACT*\n\nStatus: *ALWAYS ON*\nEmoji: ${EMOJI}\nReacts to: +${REACT_NUMBER} only\nWhere: groups and channels only (not inboxes)\n\n_The bot reacts with ${EMOJI} only when this number sends a message in a group or channel._`);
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

      await sock.sendMessage(from, {
        react: {
          text: EMOJI,
          key: msg.key
        }
      });
    } catch (error) {
      console.error('[devreact]', error.message);
    }
  }
};
