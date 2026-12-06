'use strict';

/**
 * .owner — shows the bot owners.
 *
 * 1) A contact card with every owner ("Name and 1 other contact  ·  View all"), tap to save or message.
 * 2) A picture card with the owners' numbers and a "Chat" button for each one.
 *
 * Owner numbers come from OWNER_NUMBER (config/config.js). To give them names, set OWNER_NAMES on your
 * host in the same order as the numbers, for example:  OWNER_NAMES=Prime,Prime Two
 *
 * Main commands are loaded alphabetically and a later file replaces an earlier command with the same
 * name, so this file replaces any older "owner" command.
 */

const fs = require('fs');
const config = require('../config');

const FOOTER_TEXT = '⚜️ PRIMACY SPX ⚜️';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const digits = value => String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');

function ownerList() {
  const numbers = [...new Set([].concat(config.ownerNumber || config.OWNER_NUMBER || []).map(digits).filter(Boolean))];
  const custom = (process.env.OWNER_NAMES || '').split(',').map(name => name.trim()).filter(Boolean);
  const base = String([].concat(config.ownerName || config.OWNER_NAME || 'Bot Owner')[0]);
  return numbers.map((number, index) => ({
    number,
    name: custom[index] || (numbers.length > 1 ? `${base} • Dev ${index + 1}` : base)
  }));
}

// vCard text must not contain raw line breaks, semicolons or commas inside a value
const esc = text => String(text).replace(/\r?\n/g, ' ').replace(/[\\;,]/g, match => '\\' + match);

function makeVCard({
  name,
  number
}) {
  return ['BEGIN:VCARD', 'VERSION:3.0', `N:;${esc(name)};;;`, `FN:${esc(name)}`, `ORG:${esc(config.botName || 'PRIMACY SPX ULTRA')} Developers;`, 'TITLE:Developer', `TEL;type=CELL;type=VOICE;waid=${number}:+${number}`, 'END:VCARD'].join('\n');
}

function buildCard(owners, sessionOwner) {
  const lines = ['┌─〔 👑 PRIMACY SPX OWNERS 〕', '│'];
  owners.forEach((owner, index) => {
    lines.push(`│ ✧ *Owner ${index + 1}* : ${owner.name}`);
    lines.push(`│    📞 wa.me/${owner.number}`);
    lines.push('│');
  });
  if (sessionOwner && !owners.some(owner => owner.number === sessionOwner)) {
    lines.push(`│ 📱 *Session owner* : +${sessionOwner}`);
    lines.push('│');
  }
  lines.push('│ _Tap a button below to chat_ 💬');
  lines.push('└──────────────────');
  return lines.join('\n');
}
module.exports = [{
  name: 'owner',
  aliases: ['owners', 'dev', 'creator', 'botowner', 'developer'],
  async execute(sock, from, args, msg, extra = {}) {
    const owners = ownerList();
    if (!owners.length) {
      return sock.sendMessage(from, {
        text: '❌ No owner number is set. Add OWNER_NUMBER on your host.'
      }, {
        quoted: msg
      });
    }

    // 1) Contact card: "Name and N other contacts"
    try {
      await sock.sendMessage(from, {
        contacts: {
          displayName: owners.length > 1 ? `${owners.length} Bot Owners` : owners[0].name,
          contacts: owners.map(owner => ({
            displayName: owner.name,
            vcard: makeVCard(owner)
          }))
        }
      }, {
        quoted: msg
      });
    } catch (error) {
      console.error('[owner] contact card failed:', error.message);
    }

    // 2) Picture card with "Chat" buttons (falls back to a plain picture, then plain text)
    await delay(500);
    const sessionOwner = digits(extra.sessionOwner);
    const card = buildCard(owners, sessionOwner);
    const image = [config.MENU_IMAGE, config.REPO_IMAGE].find(file => file && fs.existsSync(file));
    try {
      const {
        sendButtons
      } = require('gifted-btns');
      await sendButtons(sock, from, {
        title: '',
        text: card,
        footer: FOOTER_TEXT,
        ...(image ? {
          image: {
            url: image
          }
        } : {}),
        buttons: owners.slice(0, 3).map((owner, index) => ({
          name: 'cta_url',
          buttonParamsJson: JSON.stringify({
            display_text: `💬 Chat Owner ${index + 1}`,
            url: `https://wa.me/${owner.number}`
          })
        }))
      }, {
        quoted: msg
      });
      return;
    } catch (error) {
      console.error('[owner] buttons failed, sending plain card:', error.message);
    }
    if (image) {
      try {
        await sock.sendMessage(from, {
          image: fs.readFileSync(image),
          caption: card
        }, {
          quoted: msg
        });
        return;
      } catch (error) {
        console.error('[owner] picture failed:', error.message);
      }
    }
    await sock.sendMessage(from, {
      text: card
    }, {
      quoted: msg
    });
  }
}];
