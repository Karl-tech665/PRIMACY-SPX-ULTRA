const config = require('../../config');
const dave = require('../../utils/dave');

module.exports = {
  name: 'play3',
  aliases: ['song3', 'yt3', 'mp3doc'],
  category: 'media',
  description: 'Download a YouTube audio and send as document (MP3)',
  usage: '.play3 <youtube url or search>',
  ownerOnly: false,
  async execute(sock, msg, args, extra) {
    const chatId = extra.from;
    const query = args.join(' ').trim() || dave.quotedText(msg);
    if (!query) return extra.reply(`Usage: ${config.prefix || '.'}play3 <song name>`);
    await dave.react(sock, msg, '⏳');
    let file;
    try {
      const video = await dave.resolveYt(query);
      file = await dave.ytAudioFile(video);
      await sock.sendMessage(chatId, {
        document: { url: file.filePath },
        mimetype: dave.audioMime(file.ext),
        fileName: `${dave.safeName(video.title)}.${file.ext}`
      }, { quoted: msg });
      await dave.react(sock, msg, '✅');
    } catch (err) {
      console.error('[Play3]', err.message);
      await dave.react(sock, msg, '❌');
      await extra.reply(`❌ ${err.message}`);
    } finally {
      if (file) await file.cleanup();
    }
  }
};
