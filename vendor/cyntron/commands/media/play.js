'use strict';

const yts = require('yt-search');
const ytdl = require('@distube/ytdl-core');
const config = require('../../config');

const MAX_AUDIO_BYTES = 48 * 1024 * 1024;

function isYouTubeUrl(value) {
  try {
    const u = new URL(value);
    return /(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(u.hostname);
  } catch (_) {
    return false;
  }
}


async function resolveVideo(query) {
  if (isYouTubeUrl(query)) {
    const info = await ytdl.getInfo(query);
    return { url: query, title: info.videoDetails?.title || 'YouTube audio' };
  }
  const result = await yts(query);
  const first = result?.videos?.find(v => v?.url && v?.title);
  if (!first) throw new Error('No matching YouTube video was found.');
  return { url: first.url, title: first.title };
}


async function downloadAudio(url) {
  return new Promise((resolve, reject) => {
    const stream = ytdl(url, { filter: 'audioonly', quality: 'highestaudio', highWaterMark: 1 << 20 });
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      stream.destroy();
      reject(error);
    };
    stream.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_AUDIO_BYTES) return fail(new Error('Audio is larger than the 48 MB upload limit.'));
      chunks.push(chunk);
    });
    stream.on('error', fail);
    stream.on('end', () => {
      if (settled) return;
      settled = true;
      if (total < 5000) return reject(new Error('The audio stream was empty or incomplete.'));
      resolve(Buffer.concat(chunks, total));
    });
  });
}


async function execute(sock, msg, args, extra = {}) {
  const chatId = extra.from || msg?.key?.remoteJid;
  if (!chatId) return;
  const query = (args || []).join(' ').trim();
  if (!query) {
    const prefix = extra.prefix || config.prefix || '.';
    return extra.reply?.(`🎵 *PLAY / SONG*\n\nUse:\n• ${prefix}play <song title or YouTube URL>\n• ${prefix}song <song title or YouTube URL>\n\nExample: ${prefix}play Faded Alan Walker`);
  }

  try { await sock.sendMessage(chatId, { react: { text: '🔎', key: msg.key } }); } catch (_) {}
  try { await sock.sendPresenceUpdate('recording', chatId); } catch (_) {}

  try {
    const video = await resolveVideo(query);
    const audio = await downloadAudio(video.url);
    const filename = (video.title || 'audio').replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim().slice(0, 70) || 'audio';
    await sock.sendMessage(chatId, {
      audio,
      mimetype: 'audio/mpeg',
      fileName: `${filename}.mp3`,
      ptt: false
    }, { quoted: msg });
    try { await sock.sendMessage(chatId, { react: { text: '✅', key: msg.key } }); } catch (_) {}
  } catch (error) {
    console.error('[PLAY/SONG] Error:', error?.message || error);
    try { await sock.sendMessage(chatId, { react: { text: '❌', key: msg.key } }); } catch (_) {}
    if (extra.reply) await extra.reply(`❌ Could not fetch audio for *${query}*.\nReason: ${error?.message || 'YouTube audio unavailable.'}`);
  }
}


module.exports = {
  name: 'play',
  aliases: ['song', 'music', 'ytmp3', 'yta', 'audio'],
  category: 'media',
  description: 'Find and send audio from YouTube',
  usage: '.play <song title or YouTube URL>',
  execute
};
