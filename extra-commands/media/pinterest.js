/**
 * Pinterest Downloader — powered by Dave Tech APIs
 */

const config = require('../../config');
const dave = require('../../utils/dave');

const processedMessages = new Set();

module.exports = {
  name: 'pinterest',
  aliases: ['pin', 'pindl', 'pinterestdl'],
  category: 'media',
  description: 'Download images/videos from Pinterest',
  usage: '.pinterest <Pinterest URL>',
  async execute(sock, msg, args, extra) {
    if (processedMessages.has(msg.key.id)) return;
    processedMessages.add(msg.key.id);
    setTimeout(() => processedMessages.delete(msg.key.id), 5 * 60 * 1000);

    const text = args.join(' ').trim() || dave.quotedText(msg);
    if (!text) {
      return extra.reply('📌 *Pinterest Downloader*\n\nDownload images or videos from Pinterest.\n\n' + `Usage: ${config.prefix}pinterest <Pinterest URL>\n\nExample:\n${config.prefix}pinterest https://in.pinterest.com/pin/1109363320773690068/`);
    }
    const urlMatch = text.match(/https?:\/\/[^\s]*pinterest[^\s]*\/pin\/[^\s]+/i) || text.match(/https?:\/\/pin\.it\/[^\s]+/i) || text.match(/pin\.it\/[^\s]+/i);
    if (!urlMatch) {
      return extra.reply('❌ Please provide a valid Pinterest pin URL!\n\nExamples:\n• https://in.pinterest.com/pin/1109363320773690068/\n• https://pin.it/dddddd\n• pin.it/dddddd');
    }
    const pinUrl = /^https?:/i.test(urlMatch[0]) ? urlMatch[0] : `https://${urlMatch[0]}`;

    await dave.react(sock, msg, '📥');
    let file;
    try {
      const data = dave.unwrap(await dave.getJson('/downloader/pinterest', { url: pinUrl }, 60000));
      const entries = dave.collectEntries(data, true).filter(e => e.url !== pinUrl);
      const media = entries.find(e => e.type === 'video') || entries.find(e => e.type === 'image') || entries[0];
      if (!media) return extra.reply('❌ No media URL found. The pin might not exist or be private.');

      const title = dave.pick(data, ['title', 'description', 'caption']) || 'Pinterest Pin';
      const author = dave.pick(data, ['author', 'username', 'user', 'name']);
      let caption = `📌 *${title}*\n\n`;
      if (author && author !== title) caption += `👤 Author: ${author}\n`;
      caption += `\n*Downloaded by ${config.botName}*`;

      file = await dave.downloadToFile(media.url, { ext: media.type === 'video' ? 'mp4' : 'jpg', headers: { Referer: 'https://www.pinterest.com/' } });
      await dave.sendFile(sock, extra.from, file, { caption, quoted: msg });
      await dave.react(sock, msg, '✅');
    } catch (error) {
      console.error('Error in pinterest command:', error.message);
      await dave.react(sock, msg, '❌');
      await extra.reply(`❌ Error: ${error.message || 'Unknown error occurred'}`);
    } finally {
      if (file) await file.cleanup();
    }
  }
};
