const config = require('../../config');
const dave = require('../../utils/dave');

module.exports = [{
  name: 'tiktok',
  aliases: ['tt', 'tiktokdl'],
  category: 'media',
  async execute(sock, msg, args, extra) {
    const url = args[0] || dave.quotedText(msg).match(/https?:\/\/[^\s]*tiktok\.com[^\s]*/)?.[0];
    if (!url || !url.includes('tiktok.com')) {
      return extra.reply(`❌ Provide a valid TikTok URL!\n\nExample: ${config.prefix}tiktok <url>`);
    }
    await extra.react('⏳');
    let file;
    try {
      const data = dave.unwrap(await dave.getJson('/downloader/tiktok', { url }, 60000));
      const videoUrl = dave.findUrl(data, dave.VIDEO_KEYS);
      if (!videoUrl) {
        await extra.react('❌');
        return extra.reply('❌ Could not download that TikTok video. Try a different URL.');
      }
      file = await dave.downloadToFile(videoUrl, { ext: 'mp4' });
      await sock.sendMessage(extra.from, {
        video: { url: file.filePath },
        mimetype: 'video/mp4',
        caption: `> *TIKTOK DOWNLOADER*\n\n_Fetched by ${config.botName}_`
      }, { quoted: msg });
      await extra.react('✅');
    } catch (error) {
      console.error('TikTok command error:', error.message);
      await extra.react('❌');
      await extra.reply(`❌ An error occurred while downloading the video!\n_${error.message}_`);
    } finally {
      if (file) await file.cleanup();
    }
  }
}];
