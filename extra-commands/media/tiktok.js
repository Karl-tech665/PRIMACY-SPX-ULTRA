// commands/tiktok.js — TikTok downloader with Video / Audio buttons (Dave Tech APIs)

const { sendButtons } = require('gifted-btns');
const config = require('../../config');
const dave = require('../../utils/dave');

const processedMessages = new Set();
const tiktokPattern = /https?:\/\/(?:(?:www|vm|vt|m)\.)?tiktok\.com\/\S+/i;

module.exports = {
  name: 'tiktok2',
  aliases: ['tt2', 'ttdl2', 'tiktokdl2'],
  category: 'media',
  description: 'Download TikTok videos without watermark (or just the audio)',
  usage: '.tiktok2 <TikTok URL>',
  async execute(sock, msg, args, extra) {
    const from = extra.from;
    const prefix = config.prefix || '.';
    try {
      if (processedMessages.has(msg.key.id)) return;
      processedMessages.add(msg.key.id);
      setTimeout(() => processedMessages.delete(msg.key.id), 5 * 60 * 1000);

      const url = args.join(' ').trim() || dave.quotedText(msg).match(tiktokPattern)?.[0] || '';
      if (!url) {
        return await sock.sendMessage(from, { text: `❌ Please provide a TikTok URL.\n\nUsage: \`${prefix}tiktok2 <URL>\`` }, { quoted: msg });
      }
      if (!tiktokPattern.test(url)) {
        return await sock.sendMessage(from, { text: '❌ Invalid TikTok URL. Please send a valid TikTok video link.' }, { quoted: msg });
      }

      await dave.react(sock, msg, '⏳');
      const data = dave.unwrap(await dave.getJson('/downloader/tiktok', { url }, 60000));
      const videoUrl = dave.findUrl(data, dave.VIDEO_KEYS);
      if (!videoUrl) throw new Error('No download URL found in the API response.');

      const author = dave.pick(data, ['unique_id', 'username', 'author', 'nickname']) || 'unknown';
      const title = String(dave.pick(data, ['title', 'desc', 'description', 'caption']) || 'N/A').substring(0, 80);
      const stats = ['duration', 'digg_count', 'likes', 'comment_count', 'comments', 'share_count', 'shares'];
      const stat = (...keys) => {
        const v = dave.pick(data, keys.filter(k => stats.includes(k)));
        return v === undefined ? 'N/A' : Number(v).toLocaleString();
      };

      const dateNow = Date.now();
      const sender = msg.key.participant || msg.key.remoteJid;
      await sendButtons(sock, from, {
        title: '📥 TIKTOK DOWNLOADER',
        text: `⿻ *Author:* @${author}\n⿻ *Caption:* ${title}\n⿻ *Duration:* ${dave.pick(data, ['duration']) ?? 'N/A'}s\n⿻ *Likes:* ${stat('digg_count', 'likes')}\n⿻ *Comments:* ${stat('comment_count', 'comments')}\n⿻ *Shares:* ${stat('share_count', 'shares')}\n\n*Select download format:*`,
        footer: `Made by ${config.botName}`,
        buttons: [
          { id: `${prefix}ttvideo_${dateNow}`, text: '🎬 Video (No Watermark)' },
          { id: `${prefix}ttaudio_${dateNow}`, text: '🎵 Audio (MP3)' },
          { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: '🔗 Open on TikTok', url }) }
        ]
      }, { quoted: msg });
      await dave.react(sock, msg, '✅');

      dave.onButton(sock, { from, sender, token: `_${dateNow}` }, async (m, id) => {
        await dave.react(sock, msg, '⬇️');
        let file;
        try {
          if (id.includes('ttaudio_')) {
            const a = dave.unwrap(await dave.getJson('/downloader/tiktokaudio', { url }, 60000));
            const audioUrl = dave.findUrl(a, dave.AUDIO_KEYS);
            if (!audioUrl) throw new Error('No audio URL found in the API response.');
            file = await dave.downloadToFile(audioUrl, { ext: 'mp3' });
            await sock.sendMessage(from, { audio: { url: file.filePath }, mimetype: dave.audioMime(file.ext), ptt: false }, { quoted: m });
          } else {
            file = await dave.downloadToFile(videoUrl, { ext: 'mp4' });
            await sock.sendMessage(from, { video: { url: file.filePath }, mimetype: 'video/mp4' }, { quoted: m });
          }
          await dave.react(sock, msg, '✅');
        } catch (err) {
          console.error('[tiktok2] download error:', err.message);
          await dave.react(sock, msg, '❌');
          await sock.sendMessage(from, { text: `🚫 Error: ${err.message}\n\n_Try again later._` }, { quoted: m });
        } finally {
          if (file) await file.cleanup();
        }
      });
    } catch (error) {
      console.error('[tiktok2] command error:', error.message || error);
      await sock.sendMessage(from, { text: `❌ ${error.message || 'An unexpected error occurred. Please try again.'}` }, { quoted: msg });
    }
  }
};
