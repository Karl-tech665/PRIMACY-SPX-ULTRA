/**
 * SoundCloud Command — powered by Dave Tech APIs
 * Search or resolve: GET /downloader/soundcloud?q=<song name or soundcloud.com URL>
 */

const { sendButtons } = require('gifted-btns');
const config = require('../../config');
const dave = require('../../utils/dave');

const MAX_RESULTS = 5;
const isSoundCloudUrl = text => /https?:\/\/(www\.|m\.)?soundcloud\.com\/[^\s]+/i.test(text);

function normTrack(t) {
  const artist = t.artist || t.author?.name || t.user?.username || t.author || 'N/A';
  return {
    title: String(t.title || 'Unknown title'),
    artist: typeof artist === 'object' ? artist.name || 'N/A' : String(artist),
    duration: dave.fmtDuration(t.duration_ms ?? t.duration),
    genre: t.genre || '',
    url: t.url || '',
    streamUrl: t.stream_url || t.play_url || t.download_url || dave.findUrl(t, dave.AUDIO_KEYS) || ''
  };
}

async function soundcloudLookup(q) {
  const data = dave.unwrap(await dave.getJson('/downloader/soundcloud', { q }, 60000));
  const list = dave.asList(data).filter(x => x && typeof x === 'object');
  const items = (list.length ? list : (data && typeof data === 'object' ? [data] : [])).map(normTrack);
  if (!items.length) throw new Error('No results found');
  return items;
}

async function downloadTrack(track) {
  let t = track;
  if (!t.streamUrl && t.url) t = (await soundcloudLookup(t.url))[0];
  return dave.fetchFirst([async () => t.streamUrl], { ext: 'mp3', timeout: 600000, maxBytes: 80 * 1024 * 1024 });
}

async function sendTrack(sock, from, track, formatType, quoted) {
  const file = await downloadTrack(track);
  try {
    const cleanTitle = dave.safeName(track.title, 100, 'track');
    if (formatType === 'audiodoc') {
      await sock.sendMessage(from, {
        document: { url: file.filePath },
        mimetype: dave.audioMime(file.ext),
        fileName: `${cleanTitle}.${file.ext}`,
        caption: `🎧 ${track.title}\n> ${config.botName}`
      }, { quoted });
    } else {
      await sock.sendMessage(from, { audio: { url: file.filePath }, mimetype: dave.audioMime(file.ext) }, { quoted });
    }
  } finally {
    await file.cleanup();
  }
}

function formatButtons(prefix, dateNow) {
  return [
    { id: `${prefix}scfmt_audio_${dateNow}`, text: '🎶 Audio' },
    { id: `${prefix}scfmt_audiodoc_${dateNow}`, text: '📄 Audio Document' }
  ];
}

module.exports = {
  name: 'soundcloud',
  aliases: ['sc', 'scdl', 'scplay'],
  category: 'media',
  description: 'Search and download SoundCloud tracks',
  usage: '.soundcloud <track name | soundcloud link>',
  async execute(sock, msg, args, extra) {
    const query = args.join(' ').trim() || dave.quotedText(msg);
    if (!query) {
      return extra.reply(`🎧 *SoundCloud Downloader*\n\n*Usage:*\n• \`.soundcloud faded\` — search by name\n• \`.soundcloud https://soundcloud.com/...\` — download via link\n• Reply to a message with \`.soundcloud\` — use replied text as query`);
    }
    if (query.length > 200) return extra.reply('📝 Query too long! Max 200 chars.');

    const from = extra.from;
    const prefix = config.prefix || '.';
    const sender = msg.key.participant || msg.key.remoteJid;

    let tracks;
    try {
      await dave.react(sock, msg, isSoundCloudUrl(query) ? '🔗' : '🔍');
      tracks = (await soundcloudLookup(query)).slice(0, MAX_RESULTS);
    } catch (e) {
      console.error('[soundcloud] lookup error:', e.message);
      await dave.react(sock, msg, '❌');
      return extra.reply(`❌ ${isSoundCloudUrl(query) ? 'Could not read that link' : 'Search failed'}: ${e.message}`);
    }

    // Direct link — go straight to the format buttons
    if (isSoundCloudUrl(query)) {
      const track = tracks[0];
      const fmtDateNow = Date.now();
      await sendButtons(sock, from, {
        title: '🎧 SOUNDCLOUD LINK',
        text: `⿻ *Title:* ${track.title}\n⿻ *Artist:* ${track.artist}\n⿻ *Link:* ${query}\n\n*Select download format:*`,
        footer: `Made by ${config.botName}`,
        buttons: formatButtons(prefix, fmtDateNow)
      }, { quoted: msg });
      await dave.react(sock, msg, '✅');

      dave.onButton(sock, { from, sender, token: `scfmt_` }, async (fmtMsg, fmtId) => {
        if (!fmtId.includes(`_${fmtDateNow}`)) return;
        await dave.react(sock, msg, '⏬');
        try {
          await sendTrack(sock, from, track, fmtId.replace(prefix, '').split('_')[1], fmtMsg);
          await dave.react(sock, msg, '✅');
        } catch (error) {
          console.error('[soundcloud] link download error:', error.message);
          await dave.react(sock, msg, '❌');
          await sock.sendMessage(from, { text: `🚫 Error: ${error.message}\n\n_Try again later._` }, { quoted: fmtMsg });
        }
      });
      return;
    }

    // Search flow
    const dateNow = Date.now();
    const trackList = tracks.map((t, i) => `*${i + 1}.* ${t.title}\n    🎤 ${t.artist}  •  ⏱ ${t.duration}${t.genre ? `  •  🎼 ${t.genre}` : ''}`).join('\n\n');
    await sendButtons(sock, from, {
      title: '🎧 SOUNDCLOUD SEARCH',
      text: `*Query:* _${query}_\n\n${trackList}\n\n*Select a track to download:*`,
      footer: `Made by ${config.botName}`,
      buttons: tracks.map((t, i) => ({
        id: `${prefix}sctrack_${i}_${dateNow}`,
        text: `${i + 1}. ${t.title.substring(0, 22)}${t.title.length > 22 ? '…' : ''}`
      }))
    }, { quoted: msg });
    await dave.react(sock, msg, '✅');

    dave.onButton(sock, { from, sender, token: `sctrack_` }, async (messageData, selectedId) => {
      if (!selectedId.includes(`_${dateNow}`)) return;
      const match = selectedId.replace(prefix, '').match(/^sctrack_(\d+)_/);
      if (!match) return;
      const track = tracks[parseInt(match[1], 10)];
      if (!track) return;

      const fmtDateNow = Date.now();
      await sendButtons(sock, from, {
        title: `🎧 ${track.title}`,
        text: `⿻ *Title:*    ${track.title}\n⿻ *Artist:*   ${track.artist}\n⿻ *Duration:* ${track.duration}\n⿻ *Genre:*    ${track.genre || 'N/A'}\n⿻ *Link:*     ${track.url || 'N/A'}\n\n*Select download format:*`,
        footer: `Made by ${config.botName}`,
        buttons: formatButtons(prefix, fmtDateNow)
      }, { quoted: messageData });
      await dave.react(sock, msg, '⬇️');

      dave.onButton(sock, { from, sender, token: `scfmt_` }, async (fmtMsg, fmtId) => {
        if (!fmtId.includes(`_${fmtDateNow}`)) return;
        await dave.react(sock, msg, '⏬');
        try {
          await sendTrack(sock, from, track, fmtId.replace(prefix, '').split('_')[1], fmtMsg);
          await dave.react(sock, msg, '✅');
        } catch (error) {
          console.error('[soundcloud] download error:', error.message);
          await dave.react(sock, msg, '❌');
          await sock.sendMessage(from, { text: `🚫 Error: ${error.message}\n\n_Try again later._` }, { quoted: fmtMsg });
        }
      });
    });
  }
};
