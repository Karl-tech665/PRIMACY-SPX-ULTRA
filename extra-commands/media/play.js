'use strict';

const config = require('../../config');
const dave = require('../../utils/dave');

async function execute(sock, msg, args, extra = {}) {
  const chatId = extra.from || msg?.key?.remoteJid;
  if (!chatId) return;
  const query = (args || []).join(' ').trim() || dave.quotedText(msg);
  if (!query) {
    const prefix = extra.prefix || config.prefix || '.';
    return extra.reply?.(`🎵 *PLAY / SONG*\n\nUse:\n• ${prefix}play <song title or YouTube URL>\n• ${prefix}song <song title or YouTube URL>\n\nExample: ${prefix}play Faded Alan Walker`);
  }

  await dave.react(sock, msg, '🔎');
  try { await sock.sendPresenceUpdate('recording', chatId); } catch (_) {}

  let file;
  try {
    const video = await dave.resolveYt(query);
    file = await dave.ytAudioFile(video);
    await sock.sendMessage(chatId, {
      audio: { url: file.filePath },
      mimetype: dave.audioMime(file.ext),
      fileName: `${dave.safeName(video.title, 70, 'audio')}.${file.ext}`,
      ptt: false
    }, { quoted: msg });
    await dave.react(sock, msg, '✅');
  } catch (error) {
    console.error('[PLAY/SONG] Error:', error?.message || error);
    await dave.react(sock, msg, '❌');
    if (extra.reply) await extra.reply(`❌ Could not fetch audio for *${query}*.\nReason: ${error?.message || 'YouTube audio unavailable.'}`);
  } finally {
    if (file) await file.cleanup();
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
