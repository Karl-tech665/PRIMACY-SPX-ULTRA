/**
 * Spotify Command (buttons) — powered by Dave Tech APIs
 * Search: Dave /search/spotify  |  Audio: full song found on YouTube via Dave (Spotify itself only gives previews)
 */

const { sendButtons } = require('gifted-btns');
const config = require('../../config');
const dave = require('../../utils/dave');

module.exports = {
  name: 'spotify2',
  aliases: ['sp2', 'spdl2', 'spplay2'],
  category: 'media',
  description: 'Search and download Spotify songs',
  usage: '.spotify2 <song name>',
  async execute(sock, msg, args, extra) {
    const query = args.join(' ').trim() || dave.quotedText(msg);
    if (!query) {
      return extra.reply(`🎵 *Spotify Downloader*\n\n*Usage:*\n• \`.spotify2 faded\` — search + download\n• Reply to a message with \`.spotify2\` — use replied text as query`);
    }
    if (query.length > 100) return extra.reply('📝 Song name too long! Max 100 chars.');

    const from = extra.from;
    const prefix = config.prefix || '.';
    const sender = msg.key.participant || msg.key.remoteJid;
    await dave.react(sock, msg, '🔍');

    let tracks;
    try {
      tracks = await dave.searchSpotify(query, 5);
    } catch (e) {
      console.error('[spotify2] search error:', e.message);
      return extra.reply(`❌ Search failed: ${e.message}`);
    }

    const dateNow = Date.now();
    const trackList = tracks.map((t, i) => `*${i + 1}.* ${t.title}\n    👤 ${t.artist}  •  ⏱ ${t.duration}  •  💿 ${t.album || 'N/A'}`).join('\n\n');
    await sendButtons(sock, from, {
      title: '🎵 SPOTIFY SEARCH',
      text: `*Query:* _${query}_\n\n${trackList}\n\n*Select a track to download:*`,
      footer: `Made by ${config.botName}`,
      buttons: tracks.map((t, i) => ({
        id: `${prefix}sptrack_${i}_${dateNow}`,
        text: `${i + 1}. ${t.title.substring(0, 22)}${t.title.length > 22 ? '…' : ''}`
      }))
    }, { quoted: msg });
    await dave.react(sock, msg, '✅');

    // Track selection — multi-tap allowed
    dave.onButton(sock, { from, sender, token: `sptrack_` }, async (messageData, selectedId) => {
      if (!selectedId.includes(`_${dateNow}`)) return;
      const match = selectedId.replace(prefix, '').match(/^sptrack_(\d+)_/);
      if (!match) return;
      const track = tracks[parseInt(match[1], 10)];
      if (!track) return;

      const fmtDateNow = Date.now();
      await sendButtons(sock, from, {
        title: `🎵 ${track.title}`,
        text: `⿻ *Title:*    ${track.title}\n⿻ *Artist:*   ${track.artist}\n⿻ *Album:*    ${track.album || 'N/A'}\n⿻ *Duration:* ${track.duration}\n⿻ *Released:* ${track.release_date || 'N/A'}\n⿻ *Link:*     ${track.url || 'N/A'}\n\n*Select download format:*`,
        footer: `Made by ${config.botName}`,
        buttons: [
          { id: `${prefix}spfmt_audio_${fmtDateNow}`, text: '🎶 Audio' },
          { id: `${prefix}spfmt_audiodoc_${fmtDateNow}`, text: '📄 Audio Document' }
        ]
      }, { quoted: messageData });
      await dave.react(sock, msg, '⬇️');

      dave.onButton(sock, { from, sender, token: `spfmt_` }, async (fmtMsg, fmtId) => {
        if (!fmtId.includes(`_${fmtDateNow}`)) return;
        await dave.react(sock, msg, '⏬');
        let file;
        try {
          const formatType = fmtId.replace(prefix, '').split('_')[1];
          const video = await dave.resolveYt(`${track.artist} - ${track.title}`);
          file = await dave.ytAudioFile(video);
          const cleanTitle = dave.safeName(`${track.artist} - ${track.title}`, 100, 'spotify');
          if (formatType === 'audiodoc') {
            await sock.sendMessage(from, {
              document: { url: file.filePath },
              mimetype: dave.audioMime(file.ext),
              fileName: `${cleanTitle}.${file.ext}`,
              caption: `> ${config.botName}`
            }, { quoted: fmtMsg });
          } else {
            await sock.sendMessage(from, { audio: { url: file.filePath }, mimetype: dave.audioMime(file.ext) }, { quoted: fmtMsg });
          }
          await dave.react(sock, msg, '✅');
        } catch (error) {
          console.error('[spotify2] download error:', error.message);
          await dave.react(sock, msg, '❌');
          await sock.sendMessage(from, { text: `🚫 Error: ${error.message}\n\n_Try again later._` }, { quoted: fmtMsg });
        } finally {
          if (file) await file.cleanup();
        }
      });
    });
  }
};
