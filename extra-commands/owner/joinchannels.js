'use strict';

/**
 * Join Channels Command
 * Joins the official groups and follows the official channels for this
 * session right now (works for owner numbers too, and ignores the
 * "already done" memory). Handy for testing or retrying.
 * Usage: .joinchannels
 */

const { runAutoFeatures } = require('../../utils/autoFeatures');

const ICONS = {
  joined: '✅',
  followed: '✅',
  already: 'ℹ️',
  unconfirmed: '❔',
  skipped: '⚠️',
  retry: '❌'
};

const line = (result) =>
  `${ICONS[result.status] || '•'} ${result.entry} — ${result.status}` +
  `${result.error ? ` (${result.error})` : ''}`;

module.exports = {
  name: 'joinchannels',
  aliases: ['joinall', 'followchannels'],
  category: 'owner',
  description: 'Join the official groups and follow the official channels now',
  usage: '.joinchannels',
  ownerOnly: true,
  async execute(sock, msg, args, extra) {
    const { reply, react, sessionOwner } = extra;

    const phone = String(sessionOwner || '').replace(/\D/g, '') ||
      String(sock.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '');

    if (!phone) {
      return reply('❌ Could not work out which number this session belongs to.');
    }

    try {
      await react('⏳');
      await reply('⏳ Joining groups and following channels… this can take about a minute.');

      const result = await runAutoFeatures(sock, phone, {
        force: true,
        source: '.joinchannels'
      });

      if (result.skipped) {
        await react('⚠️');
        return reply(`⚠️ Nothing was run: ${result.skipped}.`);
      }

      const text =
        `*Groups*\n${result.groups.results.map(line).join('\n') || 'none configured'}\n\n` +
        `*Channels*\n${result.channels.results.map(line).join('\n') || 'none configured'}\n\n` +
        (result.ok
          ? '✅ Finished.'
          : '⚠️ Some items failed. Check the bot console, then run this again.');

      await react(result.ok ? '✅' : '⚠️');
      await reply(text);
    } catch (error) {
      console.error('[joinchannels] Error:', error);
      await react('❌');
      await reply(`❌ Failed: ${error.message}`);
    }
  }
};
