/**
 * Owner Command - Sends the contact cards (vCards) of every bot owner
 *
 * Shows all numbers listed in OWNER_NUMBER (config/config.js).
 * Give them names with the OWNER_NAMES setting on your host, in the same
 * order as the numbers, e.g.  OWNER_NAMES=Prime,Prime Two
 */

const config = require('../../config');

function ownerList() {
  const numbers = [].concat(config.ownerNumber || [])
    .map(n => String(n).replace(/\D/g, ''))
    .filter(Boolean);

  const custom = (process.env.OWNER_NAMES || '')
    .split(',')
    .map(n => n.trim())
    .filter(Boolean);

  const base = [].concat(config.ownerName || 'Bot Owner')[0];

  return numbers.map((number, index) => ({
    number,
    name: custom[index] || (numbers.length > 1 ? `${base} • Dev ${index + 1}` : base)
  }));
}

function makeVCard({ name, number }) {
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:;${name};;;`,
    `FN:${name}`,
    `ORG:${config.botName || 'PRIMACY SPX ULTRA'} Developers;`,
    'TITLE:Developer',
    `TEL;type=CELL;type=VOICE;waid=${number}:+${number}`,
    'END:VCARD'
  ].join('\n');
}

module.exports = {
  name: 'owner',
  aliases: ['creator', 'dev', 'botowner', 'owners'],
  category: 'general',
  description: 'Show the bot owners and their contact cards',
  usage: '.owner',
  ownerOnly: false,
  async execute(sock, msg, args, extra) {
    try {
      const chatId = extra.from;
      const owners = ownerList();

      if (!owners.length) {
        return extra.reply('❌ No owner number is set. Add OWNER_NUMBER on your host.');
      }

      await sock.sendMessage(chatId, {
        contacts: {
          displayName: owners.length > 1 ? `${owners.length} Bot Owners` : owners[0].name,
          contacts: owners.map(owner => ({ vcard: makeVCard(owner) }))
        }
      }, { quoted: msg });

      const lines = owners.map((owner, index) =>
        `${index + 1}. *${owner.name}*\n   📞 wa.me/${owner.number}`
      );

      await extra.reply(
        `👑 *BOT ${owners.length > 1 ? 'OWNERS' : 'OWNER'}*\n\n${lines.join('\n\n')}\n\n_Tap a contact card above to message or save it._`
      );
    } catch (error) {
      console.error('Owner command error:', error);
      await extra.reply(`❌ Error: ${error.message}`);
    }
  }
};
