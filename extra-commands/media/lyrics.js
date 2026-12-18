/**
 * Lyrics Finder — powered by Dave Tech APIs
 */

const config = require('../../config');
const dave = require('../../utils/dave');

module.exports = {
  name: 'lyrics',
  aliases: ['lyric', 'lirik'],
  category: 'media',
  description: 'Get lyrics of a song',
  usage: '<song name>',
  async execute(sock, msg, args) {
    const jid = msg.key.remoteJid;
    if (args.length === 0) {
      return sock.sendMessage(jid, { text: `❌ Please provide a song name!\n\nExample: ${config.prefix}lyrics Despacito` });
    }
    const query = args.join(' ');
    try {
      const raw = dave.unwrap(await dave.getJson('/search/lyrics', { q: query }, 30000));
      const r = Array.isArray(raw) ? raw[0] : raw;
      let lyrics = String(r?.lyrics || '').trim();
      if (!lyrics) {
        return sock.sendMessage(jid, { text: '❌ Could not find lyrics for that song. Try a different song name or spelling.' });
      }
      if (lyrics.length > 4000) lyrics = lyrics.substring(0, 4000) + '...\n\n_Lyrics truncated — showing first part only_';

      const caption = `🎵 *${r.title || r.song || 'Unknown Title'}*\n👤 *Artist:* ${r.artist || 'Unknown Artist'}\n\n📝 *Lyrics:*\n${lyrics}\n\n_Fetched by ${config.botName}_`;
      const image = r.image || r.thumbnail;
      if (image && caption.length <= 1024) {
        await sock.sendMessage(jid, { image: { url: image }, caption }, { quoted: msg });
      } else if (image) {
        await sock.sendMessage(jid, { image: { url: image }, caption: `🎵 *${r.title || 'Lyrics'}*\n👤 ${r.artist || ''}` }, { quoted: msg }).catch(() => {});
        await sock.sendMessage(jid, { text: caption }, { quoted: msg });
      } else {
        await sock.sendMessage(jid, { text: caption }, { quoted: msg });
      }
    } catch (error) {
      console.error('Lyrics command error:', error.message);
      await sock.sendMessage(jid, { text: `❌ An error occurred while fetching lyrics!\n_${error.message}_` });
    }
  }
};
