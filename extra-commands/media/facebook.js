/**
 * Facebook Downloader — powered by Dave Tech APIs
 */

const config = require('../../config');
const dave = require('../../utils/dave');

const processedMessages = new Set();
const fbPattern = /https?:\/\/(?:www\.|m\.|web\.)?(?:facebook\.com|fb\.watch|fb\.com)\/\S+/i;

async function fetchFacebook(url) {
  let lastError;
  for (const endpoint of ['/downloader/facebook', '/downloader/facebookv2']) {
    try {
      const data = dave.unwrap(await dave.getJson(endpoint, { url }, 90000));
      const entries = dave.collectEntries(data, false).filter(e => e.url !== url);
      if (!entries.length) throw new Error('no video link returned');
      const best = entries.find(e => /\b(hd|high|720|1080)\b/i.test(`${e.key} ${e.ctx}`)) || entries[0];
      return { videoUrl: best.url, title: dave.pick(data, ['title', 'caption', 'description']) };
    } catch (e) {
      lastError = e;
      console.error(`[facebook] ${endpoint} failed:`, e.message);
    }
  }
  throw lastError || new Error('Failed to fetch video');
}

module.exports = {
  name: 'facebook',
  aliases: ['fb', 'fbdl', 'facebookdl'],
  category: 'media',
  description: 'Download Facebook videos',
  usage: '.facebook <Facebook URL>',
  async execute(sock, msg, args, extra) {
    const chatId = extra.from;
    if (processedMessages.has(msg.key.id)) return;
    processedMessages.add(msg.key.id);
    setTimeout(() => processedMessages.delete(msg.key.id), 5 * 60 * 1000);

    const input = args.join(' ').trim() || dave.quotedText(msg);
    if (!input) return sock.sendMessage(chatId, { text: 'Please provide a Facebook link for the video.' }, { quoted: msg });
    const url = input.match(fbPattern)?.[0];
    if (!url) return sock.sendMessage(chatId, { text: 'That is not a valid Facebook link. Please provide a valid Facebook video link.' }, { quoted: msg });

    await dave.react(sock, msg, '↘️');
    let file;
    try {
      const { videoUrl, title } = await fetchFacebook(url);
      file = await dave.downloadToFile(videoUrl, { ext: 'mp4' });
      await sock.sendMessage(chatId, {
        video: { url: file.filePath },
        mimetype: 'video/mp4',
        caption: title ? `${title}\n\n${config.botName}` : config.botName
      }, { quoted: msg });
      await dave.react(sock, msg, '✅');
    } catch (error) {
      console.error('[facebook]', error.message || error);
      await dave.react(sock, msg, '❌');
      await sock.sendMessage(chatId, { text: `Failed to download the Facebook video.\n_${error.message}_` }, { quoted: msg });
    } finally {
      if (file) await file.cleanup();
    }
  }
};
