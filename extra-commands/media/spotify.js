/**
 * Spotify Command — powered by Dave Tech APIs
 * Search: Dave /search/spotify  |  Audio: full song found on YouTube via Dave (Spotify itself only gives previews)
 * Reply-based track selection (no buttons).
 */

const config = require('../../config');
const dave = require('../../utils/dave');

const SELECTION_TIMEOUT = 60000; // 60 s to pick a track

module.exports = {
  name: 'spotify',
  aliases: ['sp', 'spdl', 'spplay'],
  category: 'media',
  description: 'Search and download Spotify songs',
  usage: '.spotify <song name>',
  async execute(sock, msg, args, extra) {
    const query = args.join(' ').trim() || dave.quotedText(msg);
    if (!query) {
      return extra.reply(`🎵 *Spotify Downloader*\n\n*Usage:*\n• \`.spotify faded\` — search + download\n• Reply to a message with \`.spotify\` — use replied text as query`);
    }
    if (query.length > 100) return extra.reply('📝 Song name too long! Max 100 chars.');

    const from = extra.from;
    const originalSender = msg.key.participant || msg.key.remoteJid;
    await dave.react(sock, msg, '🔍');

    let tracks;
    try {
      tracks = await dave.searchSpotify(query, 5);
    } catch (e) {
      console.error('[spotify] search error:', e.message);
      return extra.reply(`❌ Search failed: ${e.message}`);
    }

    const resultText = tracks.map((t, i) => `*${i + 1}.* ${t.title}\n    👤 ${t.artist}  •  ⏱ ${t.duration}  •  💿 ${t.album || 'N/A'}`).join('\n\n');
    await extra.reply(`🎵 *Spotify Search Results*\n*Query:* _${query}_\n\n${resultText}\n\n_Reply with a number (1–${tracks.length}) to download_`);
    await dave.react(sock, msg, '✅');

    const handleSelection = async event => {
      const messageData = event.messages?.[0];
      if (!messageData?.message) return;
      if (messageData.key?.remoteJid !== from) return;
      const responseSender = messageData.key?.participant || messageData.key?.remoteJid;
      if (from.endsWith('@g.us') && responseSender !== originalSender) return;

      const text = (messageData.message?.conversation || messageData.message?.extendedTextMessage?.text || '').trim();
      if (!/^[1-5]$/.test(text)) return;
      const track = tracks[parseInt(text, 10) - 1];
      if (!track) return;

      sock.ev.off('messages.upsert', handleSelection);
      clearTimeout(selectionTimer);
      await dave.react(sock, msg, '⬇️');

      let file;
      try {
        const video = await dave.resolveYt(`${track.artist} - ${track.title}`);
        file = await dave.ytAudioFile(video);
        const cleanTitle = dave.safeName(`${track.artist} - ${track.title}`, 100, 'spotify');

        await sock.sendMessage(from, { audio: { url: file.filePath }, mimetype: dave.audioMime(file.ext) }, { quoted: messageData });
        await sock.sendMessage(from, {
          document: { url: file.filePath },
          mimetype: dave.audioMime(file.ext),
          fileName: `${cleanTitle}.${file.ext}`,
          caption: `> ${config.botName}`
        }, { quoted: messageData });
        await dave.react(sock, msg, '✅');
      } catch (error) {
        console.error('[spotify] download error:', error.message);
        await dave.react(sock, msg, '❌');
        await sock.sendMessage(from, { text: `🚫 Error: ${error.message}\n\n_Try again later._` }, { quoted: messageData });
      } finally {
        if (file) await file.cleanup();
      }
    };
    sock.ev.on('messages.upsert', handleSelection);

    const selectionTimer = setTimeout(() => {
      sock.ev.off('messages.upsert', handleSelection);
      sock.sendMessage(from, { text: `⏳ Selection timed out. Run \`.spotify ${query}\` again.` });
    }, SELECTION_TIMEOUT);
  }
};
