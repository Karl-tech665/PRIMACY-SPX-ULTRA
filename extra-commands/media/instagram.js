/**
 * Instagram Downloader — powered by Dave Tech APIs
 */

const config = require('../../config');
const dave = require('../../utils/dave');

const processedMessages = new Set();
const igPattern = /https?:\/\/(?:www\.)?(?:instagram\.com|instagr\.am)\/\S+/i;

module.exports = {
  name: 'instagram',
  aliases: ['ig', 'insta', 'igdl', 'reels'],
  category: 'media',
  description: 'Download Instagram photos/videos/reels',
  usage: '<Instagram URL>',
  async execute(sock, msg, args, extra) {
    const chatId = extra.from;
    try {
      if (processedMessages.has(msg.key.id)) return;
      processedMessages.add(msg.key.id);
      setTimeout(() => processedMessages.delete(msg.key.id), 5 * 60 * 1000);

      const text = args.join(' ').trim() || dave.quotedText(msg);
      if (!text) return extra.reply('Please provide an Instagram link for the video.');
      const link = text.match(igPattern)?.[0];
      if (!link) return extra.reply('That is not a valid Instagram link. Please provide a valid Instagram post, reel, or video link.');

      await dave.react(sock, msg, '📥');
      const data = dave.unwrap(await dave.getJson('/downloader/instagram', { url: link }, 90000));
      const items = dave.collectEntries(data, true).filter(e => e.url !== link).slice(0, 20);
      if (!items.length) return extra.reply('❌ No media found at the provided link. The post might be private or the link is invalid.');

      const caption = `*DOWNLOADED BY ${String(config.botName).toUpperCase()}*`;
      let sent = 0;
      for (let i = 0; i < items.length; i++) {
        let file;
        try {
          file = await dave.downloadToFile(items[i].url, { ext: /reel|\/tv\//.test(link) ? 'mp4' : 'jpg' });
          await dave.sendFile(sock, chatId, file, { caption, quoted: msg });
          sent++;
          if (i < items.length - 1) await new Promise(r => setTimeout(r, 1000));
        } catch (mediaError) {
          console.error(`[instagram] media ${i + 1} failed:`, mediaError.message);
        } finally {
          if (file) await file.cleanup();
        }
      }
      if (!sent) return extra.reply('❌ Could not download the media. The post might be private or unavailable.');
      await dave.react(sock, msg, '✅');
    } catch (error) {
      console.error('Error in Instagram command:', error.message);
      await extra.reply(`❌ An error occurred while processing the Instagram request.\n_${error.message}_`);
    }
  }
};
