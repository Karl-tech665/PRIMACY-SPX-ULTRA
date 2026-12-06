'use strict';

/**
 * .wallpaper (.wall / .bg / .background)
 *
 * Sets the chat wallpaper from a photo. In a group it changes the wallpaper for everyone.
 *   .wallpaper          reply to a photo (or send a photo with this caption)
 *   .wallpaper reset    back to WhatsApp's default wallpaper
 *
 * IMPORTANT: wallpaper support is a feature of the WhatsApp library, not of this file. Standard
 * Baileys does not have it. The library behind your other bot (wolfsocket) adds
 * setGroupWallpaper / resetGroupWallpaper / setDirectChatWallpaper / resetDirectChatWallpaper.
 * This command uses them when they exist and otherwise says so politely instead of crashing.
 */

const config = require('../../config');
const {
  getMediaTarget,
  download
} = require('../../utils/media');

function helpText(prefix) {
  return `╭─⌈ 🖼️ *CHAT WALLPAPER* ⌋\n` + `│\n` + `├─⊷ *${prefix}wallpaper*\n` + `│  └⊷ Set the wallpaper from the attached photo,\n` + `│     or reply to a photo with ${prefix}wallpaper\n` + `├─⊷ *${prefix}wallpaper reset*\n` + `│  └⊷ Back to WhatsApp's default wallpaper\n` + `├─⊷ *${prefix}wallpaper help*\n` + `│  └⊷ Show this help\n` + `│\n` + `╰⊷ ${config.botName || 'PRIMACY SPX'}`;
}
module.exports = {
  name: 'wallpaper',
  aliases: ['wall', 'bg', 'background'],
  category: 'admin',
  description: 'Set the chat wallpaper from a photo (group wallpaper for everyone)',
  usage: '.wallpaper [reset|help]  (reply to a photo)',
  async execute(sock, msg, args, extra) {
    const jid = extra.from || msg.key.remoteJid;
    const prefix = config.prefix || config.PREFIX || '.';
    const isGroup = jid.endsWith('@g.us');
    const sub = String(args[0] || '').toLowerCase();
    const reply = text => sock.sendMessage(jid, {
      text
    }, {
      quoted: msg
    });
    const react = emoji => sock.sendMessage(jid, {
      react: {
        text: emoji,
        key: msg.key
      }
    }).catch(() => {});
    if (sub === 'help' || sub && sub !== 'reset') return reply(helpText(prefix));
    if (isGroup && !(extra.isAdmin || extra.isOwner)) {
      return reply('❌ Only group admins can change the group wallpaper.');
    }
    const setName = isGroup ? 'setGroupWallpaper' : 'setDirectChatWallpaper';
    const resetName = isGroup ? 'resetGroupWallpaper' : 'resetDirectChatWallpaper';
    const needed = sub === 'reset' ? resetName : setName;
    if (typeof sock[needed] !== 'function') {
      console.warn(`[wallpaper] This WhatsApp library has no ${needed}(). Switch to a library that supports chat wallpapers.`);
      return reply(`❌ Chat wallpaper is not supported by this bot's WhatsApp connection yet.\n\n` + (isGroup ? `You can still change the group picture: reply to a photo with *${prefix}setgroupprofile*.` : ''));
    }
    try {
      await react('⏳');
      const options = {
        scope: 'everyone'
      };
      if (sub === 'reset') {
        await sock[resetName](jid, options);
        await react('🖼️');
        return reply('🖼️ *Wallpaper reset!*\nThis chat is back to the default wallpaper.');
      }
      const target = getMediaTarget(msg);
      if (!target || target.kind !== 'image') {
        await react('❌');
        return reply(helpText(prefix));
      }
      const buffer = await download(sock, target);
      if (!buffer?.length) {
        await react('❌');
        return reply('❌ Could not download that photo.');
      }
      await sock[setName](jid, buffer, options);
      await react('🖼️');
      return reply(isGroup ? '🖼️ *Wallpaper set!*\nThis group now uses your photo as its wallpaper.' : '🖼️ *Wallpaper set!*\nThis chat now uses your photo as its wallpaper.');
    } catch (error) {
      console.error('[wallpaper]', error.message);
      await react('❌');
      return reply(`❌ Failed: ${error.message}`);
    }
  }
};
