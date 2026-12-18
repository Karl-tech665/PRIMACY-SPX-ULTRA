'use strict';

const dave = require('../../utils/dave');

module.exports = {
  name: 'ytvideo',
  aliases: ['ytv', 'ytmp4', 'ytvid', 'video'],
  category: 'media',
  description: 'Download a YouTube video and send both playable video and MP4 document',
  usage: '.video <video name or YouTube URL>',

  async execute(sock, msg, args, extra = {}) {
    const chatId = extra.from || msg?.key?.remoteJid;
    if (!chatId) return;

    const query = Array.isArray(args) ? args.join(' ').trim() || dave.quotedText(msg) : '';
    if (!query) {
      const text = '🎬 Please provide a video name or YouTube URL.\nExample: .video Faozia Unethical';
      return extra.reply ? extra.reply(text) : sock.sendMessage(chatId, { text }, { quoted: msg });
    }

    let file;
    try {
      await dave.react(sock, msg, '🎬');
      const video = await dave.resolveYt(query);
      file = await dave.ytVideoFile(video, '720');
      const fileName = `${dave.safeName(video.title, 100, 'video')}.mp4`;

      // Playable video
      await sock.sendMessage(chatId, {
        video: { url: file.filePath },
        mimetype: 'video/mp4',
        fileName,
        caption: `🎬 ${video.title}`
      }, { quoted: msg });

      // Same MP4 as a downloadable document
      await sock.sendMessage(chatId, {
        document: { url: file.filePath },
        mimetype: 'video/mp4',
        fileName,
        caption: `📁 ${fileName}`
      }, { quoted: msg });

      await dave.react(sock, msg, '✅');
    } catch (error) {
      console.error('[VIDEO] Command Error:', error?.stack || error);
      await sock.sendMessage(chatId, { text: `❌ Video download/send failed: ${error?.message || 'Unknown error'}` }, { quoted: msg }).catch(() => {});
      await dave.react(sock, msg, '❌');
    } finally {
      if (file) await file.cleanup();
    }
  }
};
