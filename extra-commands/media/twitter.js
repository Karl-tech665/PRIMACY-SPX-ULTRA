/**
 * Twitter/X Command — powered by Dave Tech APIs
 * Sends every video / image found in the tweet (up to 10).
 */

const config = require('../../config');
const dave = require('../../utils/dave');

const twitterPattern = /https?:\/\/(?:www\.|mobile\.)?(?:twitter\.com|x\.com)\/[^\s]+/i;

module.exports = {
  name: 'twitter',
  aliases: ['tw', 'xdl', 'twdl', 'xdown'],
  category: 'media',
  description: 'Download Twitter/X videos and images',
  usage: '.twitter <tweet url>',
  async execute(sock, msg, args, extra) {
    const input = args.join(' ').trim() || dave.quotedText(msg);
    if (!input) {
      return extra.reply(`🐦 *Twitter/X Downloader*\n\n*Usage:*\n• \`.twitter https://twitter.com/user/status/...\` — download media\n• \`.twitter https://x.com/user/status/...\` — also works\n• Reply to a message with \`.twitter\` — use replied text as link`);
    }
    const link = input.match(twitterPattern)?.[0];
    if (!link) return extra.reply('❌ Invalid URL. Please provide a valid Twitter/X tweet link.');

    const from = extra.from;
    await dave.react(sock, msg, '🔍');
    try {
      const data = dave.unwrap(await dave.getJson('/downloader/twitter', { url: link }, 90000));
      const items = dave.collectEntries(data, true).filter(e => e.url !== link && !/twitter\.com|x\.com/i.test(new URL(e.url).hostname)).slice(0, 10);
      if (!items.length) throw new Error('No media found in this tweet');
      const title = String(dave.pick(data, ['title', 'text', 'description', 'caption']) || '').substring(0, 200);

      let sent = 0;
      for (const item of items) {
        let file;
        try {
          file = await dave.downloadToFile(item.url, { ext: item.type === 'image' ? 'jpg' : 'mp4' });
          await dave.sendFile(sock, from, file, { caption: `🐦 ${title}\n> ${config.botName}`, quoted: msg });
          sent++;
        } catch (e) {
          console.error('[twitter] media failed:', e.message);
        } finally {
          if (file) await file.cleanup();
        }
      }
      if (!sent) throw new Error('Could not download the media');
      await dave.react(sock, msg, '✅');
    } catch (e) {
      console.error('[twitter] error:', e.message);
      await dave.react(sock, msg, '❌');
      extra.reply(`❌ Failed: ${e.message}`);
    }
  }
};
