/**
 * YTMP4 Command — powered by Dave Tech APIs (with Video / Video Document buttons)
 */

const { sendButtons } = require('gifted-btns');
const config = require('../../config');
const dave = require('../../utils/dave');

module.exports = {
  name: 'video2',
  aliases: ['ytvideo2', 'mp42', 'ytv2'],
  category: 'media',
  description: 'Search and download YouTube videos as MP4',
  usage: '.video2 <video name>',
  async execute(sock, msg, args, extra) {
    const query = args.join(' ').trim() || dave.quotedText(msg);
    if (!query) {
      return extra.reply(`🎬 *YouTube Video Downloader*\n\n*Usage:*\n• \`.video2 not like us\` — search + download\n• Reply to a message with \`.video2\` — use replied text as query`);
    }
    if (query.length > 100) return extra.reply('📝 Video name too long! Max 100 chars.');

    const from = extra.from;
    const prefix = config.prefix || '.';
    const sender = msg.key.participant || msg.key.remoteJid;
    await dave.react(sock, msg, '🎥');

    let video;
    try {
      video = await dave.resolveYt(query);
    } catch (e) {
      console.error('[video2] search error:', e.message);
      return extra.reply(`❌ Search failed: ${e.message}`);
    }

    const dateNow = Date.now();
    await sendButtons(sock, from, {
      title: '🎬 VIDEO DOWNLOADER',
      text: `⿻ *Title:* ${video.title}\n⿻ *Duration:* ${video.timestamp || 'N/A'}\n⿻ *Views:* ${video.views?.toLocaleString?.() ?? 'N/A'}\n⿻ *Channel:* ${video.author || 'N/A'}\n⿻ *Link:* ${video.url}\n\n*Select download format:*`,
      footer: `Made by ${config.botName}`,
      buttons: [
        { id: `${prefix}video_${video.id}_${dateNow}`, text: '🎬 Video' },
        { id: `${prefix}videodoc_${video.id}_${dateNow}`, text: '📄 Video Document' }
      ]
    }, { quoted: msg });
    await dave.react(sock, msg, '✅');

    dave.onButton(sock, { from, sender, token: `_${dateNow}` }, async (m, id) => {
      await dave.react(sock, msg, '⬇️');
      let file;
      try {
        const buttonType = id.replace(prefix, '').split('_')[0];
        file = await dave.ytVideoFile(video, '720');
        const cleanTitle = dave.safeName(video.title, 100, 'video');
        if (buttonType === 'videodoc') {
          await sock.sendMessage(from, {
            document: { url: file.filePath },
            mimetype: 'video/mp4',
            fileName: `${cleanTitle}.mp4`,
            caption: `🎬 ${video.title}\n\n> Downloaded via ${config.botName}`
          }, { quoted: m });
        } else {
          await sock.sendMessage(from, { video: { url: file.filePath }, mimetype: 'video/mp4', caption: `🎬 ${video.title}` }, { quoted: m });
        }
        await dave.react(sock, msg, '✅');
      } catch (error) {
        console.error('[video2] download error:', error.message);
        await dave.react(sock, msg, '❌');
        await sock.sendMessage(from, { text: `🚫 Error: ${error.message}\n\n_Try again later._` }, { quoted: m });
      } finally {
        if (file) await file.cleanup();
      }
    });
  }
};
