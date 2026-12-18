const config = require('../../config');
const dave = require('../../utils/dave');

module.exports = {
  name: 'video3',
  aliases: ['vid3', 'ytv3', 'mp4doc'],
  category: 'media',
  description: 'Download a YouTube video and send as document (MP4)',
  usage: '.video3 <youtube url or search>',
  ownerOnly: false,
  async execute(sock, msg, args, extra) {
    const chatId = extra.from;
    const query = args.join(' ').trim() || dave.quotedText(msg);
    if (!query) return extra.reply(`Usage: ${config.prefix || '.'}video3 <youtube url or search>`);
    await dave.react(sock, msg, '⏳');
    let file;
    try {
      const video = await dave.resolveYt(query);
      file = await dave.ytVideoFile(video, '720');
      await sock.sendMessage(chatId, {
        document: { url: file.filePath },
        mimetype: 'video/mp4',
        fileName: `${dave.safeName(video.title)}.mp4`
      }, { quoted: msg });
      await dave.react(sock, msg, '✅');
    } catch (err) {
      console.error('[video3]', err.message);
      await dave.react(sock, msg, '❌');
      await extra.reply(`❌ ${err.message}`);
    } finally {
      if (file) await file.cleanup();
    }
  }
};
