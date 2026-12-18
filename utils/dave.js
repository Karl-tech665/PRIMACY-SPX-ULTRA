
'use strict';

/**
 * Dave Tech APIs — shared helper
 * Every AI and download command uses this file, so the API address lives in ONE place.
 *
 * The API address is set in DEFAULT_BASE below. (You can still override it
 * with a DAVE_API_URL environment variable if you ever need to.)
 */

const axios = require('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const DEFAULT_BASE = 'https://obitotechapis.devs.surf';
const BASE = String(process.env.DAVE_API_URL || DEFAULT_BASE).trim().replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function assertConfigured() {
  if (!/^https?:\/\//i.test(BASE)) {
    throw new Error('Dave API address is not set. Put it in DAVE_API_URL or edit DEFAULT_BASE in utils/dave.js');
  }
}

/** Full URL for a Dave endpoint (used for endpoints that return the file directly). */
function buildUrl(endpoint, params = {}) {
  assertConfigured();
  const u = new URL(BASE + endpoint);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  }
  return u.toString();
}

function errorText(data) {
  if (!data) return 'Dave API error';
  if (typeof data === 'string') return data.slice(0, 200);
  const e = data.error || data.message || data.result?.error || data.result?.message;
  if (e) return typeof e === 'string' ? e : JSON.stringify(e).slice(0, 200);
  return 'Dave API error';
}

/** GET a JSON endpoint. Throws a readable Error when the API reports a failure. */
async function getJson(endpoint, params = {}, timeout = 60000) {
  assertConfigured();
  let res;
  try {
    res = await axios.get(BASE + endpoint, { params, timeout, headers: { 'User-Agent': UA } });
  } catch (e) {
    throw new Error(e.response?.data ? errorText(e.response.data) : e.message);
  }
  const data = res.data;
  if (data == null || typeof data === 'string') throw new Error('Dave API returned an unexpected response');
  if (typeof data === 'object' && (data.status === false || data.success === false)) throw new Error(errorText(data));
  return data;
}

/** The useful part of an API response. */
function unwrap(data) {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (data.result !== undefined && data.result !== null) return data.result;
    if (data.data !== undefined && data.data !== null) return data.data;
    if (data.results !== undefined && data.results !== null) return data.results;
  }
  return data;
}

/** Turn any response shape into clean readable text (never a raw JSON dump). */
function toText(x) {
  if (x == null) return '';
  if (typeof x === 'string') return x.trim();
  if (typeof x === 'number' || typeof x === 'boolean') return String(x);
  if (Array.isArray(x)) return x.map(toText).filter(Boolean).join('\n\n');
  if (typeof x === 'object') {
    const c = x.text ?? x.message ?? x.response ?? x.answer ?? x.reply ?? x.output ?? x.content ?? x.result ?? x.transcript ?? null;
    if (c != null) return toText(c);
    return Object.entries(x).filter(([, v]) => v != null && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join('\n');
  }
  return String(x);
}

/** First non-empty value among the given keys (top level, then nested objects). */
function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '' && typeof obj[k] !== 'object') return obj[k];
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const r = pick(v, keys);
      if (r !== undefined) return r;
    }
  }
  return undefined;
}

const AUDIO_KEYS = ['download_url', 'downloadUrl', 'direct', 'audio_url', 'audioUrl', 'audio', 'mp3', 'stream_url', 'streamUrl', 'play_url', 'playUrl', 'download', 'dl', 'url', 'link'];
const VIDEO_KEYS = ['download_url', 'downloadUrl', 'direct', 'video_url', 'videoUrl', 'nowm', 'no_watermark', 'nowatermark', 'hd', 'video', 'mp4', 'play', 'play_url', 'download', 'dl', 'sd', 'url', 'link'];
const BAD_KEY = /thumb|cover|avatar|profile|artwork|poster|preview|icon|logo|banner|image/i;

/** Find the first media URL inside an API result. */
function findUrl(obj, keys = VIDEO_KEYS, allowImages = false) {
  const bad = allowImages ? /thumb|avatar|profile|icon|logo|banner/i : BAD_KEY;
  const seen = new Set();
  const walk = (o, depth) => {
    if (o == null || depth > 6) return null;
    if (typeof o === 'string') return /^https?:\/\//i.test(o) ? o : null;
    if (typeof o !== 'object' || seen.has(o)) return null;
    seen.add(o);
    if (Array.isArray(o)) {
      for (const i of o) { const r = walk(i, depth + 1); if (r) return r; }
      return null;
    }
    for (const k of keys) if (k in o) { const r = walk(o[k], depth + 1); if (r) return r; }
    for (const [k, v] of Object.entries(o)) {
      if (bad.test(k)) continue;
      const r = walk(v, depth + 1);
      if (r) return r;
    }
    return null;
  };
  return walk(obj, 0);
}

/** Every URL in a result, with the key it came from and the text of its siblings (e.g. "HD"). */
function collectEntries(obj, allowImages = true) {
  const out = [];
  const seenObj = new Set();
  const seenUrl = new Set();
  const bad = /thumb|avatar|profile|icon|logo|banner|cover|poster|preview/i;
  const walk = (o, key, parent, depth) => {
    if (o == null || depth > 6) return;
    if (typeof o === 'string') {
      if (/^https?:\/\//i.test(o) && !bad.test(key || '') && !seenUrl.has(o)) {
        seenUrl.add(o);
        const ctx = parent && !Array.isArray(parent)
          ? Object.entries(parent).filter(([, v]) => v != null && typeof v !== 'object' && !/^https?:\/\//i.test(String(v))).map(([k, v]) => `${k}=${v}`).join(' ')
          : '';
        out.push({ url: o, key: key || '', ctx, type: mediaType(o, key) });
      }
      return;
    }
    if (typeof o !== 'object' || seenObj.has(o)) return;
    seenObj.add(o);
    if (Array.isArray(o)) o.forEach(i => walk(i, key, o, depth + 1));
    else for (const [k, v] of Object.entries(o)) walk(v, k, o, depth + 1);
  };
  walk(obj, '', null, 0);
  return allowImages ? out : out.filter(e => e.type !== 'image');
}

function mediaType(url, key = '') {
  const u = String(url).split('?')[0].toLowerCase();
  if (/\.(mp4|mov|webm|mkv|m4v)$/.test(u) || /video|mp4/i.test(key)) return 'video';
  if (/\.(mp3|m4a|ogg|opus|wav|aac)$/.test(u) || /audio|mp3/i.test(key)) return 'audio';
  if (/\.(jpe?g|png|webp|gif)$/.test(u) || /image|photo|picture/i.test(key)) return 'image';
  return 'unknown';
}

/** Turn an API result into a plain array of items (tracks, videos, ...). */
function asList(result) {
  if (Array.isArray(result)) return result;
  if (result && typeof result === 'object') {
    for (const k of ['results', 'tracks', 'items', 'songs', 'videos', 'data', 'list']) {
      if (Array.isArray(result[k])) return result[k];
    }
    for (const v of Object.values(result)) {
      if (Array.isArray(v) && v.length && typeof v[0] === 'object') return v;
    }
  }
  return [];
}

function safeName(s, max = 80, fallback = 'file') {
  return String(s || fallback).replace(/[<>:"/\\|?*\x00-\x1F]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || fallback;
}

function audioMime(ext) {
  return ext === 'm4a' ? 'audio/mp4' : ext === 'ogg' ? 'audio/ogg' : ext === 'wav' ? 'audio/wav' : ext === 'webm' ? 'audio/webm' : 'audio/mpeg';
}

function fmtDuration(v) {
  if (v == null || v === '') return 'N/A';
  if (typeof v === 'string' && /[:a-z]/i.test(v)) return v;
  let n = Number(v);
  if (!isFinite(n)) return String(v);
  if (n > 100000) n = Math.round(n / 1000); // milliseconds
  const m = Math.floor(n / 60);
  const s = String(Math.round(n % 60)).padStart(2, '0');
  return `${m}:${s}`;
}

// ── Downloading files ─────────────────────────────────────────────────────────

const EXT_BY_TYPE = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac',
  'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif'
};

function readSome(stream, max = 2048) {
  return new Promise(resolve => {
    let buf = '';
    const done = () => resolve(buf);
    stream.on('data', c => { buf += c.toString('utf8'); if (buf.length >= max) { stream.destroy(); done(); } });
    stream.on('end', done);
    stream.on('close', done);
    stream.on('error', done);
  });
}

/**
 * Download a URL to a temp file.
 * Returns { filePath, size, contentType, ext, cleanup() }.
 * Refuses JSON/HTML pages so error messages never get sent as "media".
 */
async function downloadToFile(url, { ext = 'bin', timeout = 180000, maxBytes = 150 * 1024 * 1024, headers = {}, allowText = false } = {}) {
  const res = await axios.get(url, {
    responseType: 'stream',
    timeout,
    maxRedirects: 5,
    headers: { 'User-Agent': UA, ...headers },
    validateStatus: s => s >= 200 && s < 300
  });
  const contentType = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!allowText && /json|html|^text\//.test(contentType)) {
    const body = await readSome(res.data);
    res.data.destroy();
    throw new Error('The server did not return a media file' + (body ? `: ${body.replace(/\s+/g, ' ').slice(0, 120)}` : ''));
  }
  const declared = Number(res.headers['content-length'] || 0);
  if (declared && declared > maxBytes) {
    res.data.destroy();
    throw new Error('File is too large to send');
  }
  const finalExt = EXT_BY_TYPE[contentType] || ext;
  const filePath = path.join(os.tmpdir(), `dave-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${finalExt}`);
  let total = 0;
  const limiter = new Transform({
    transform(chunk, _enc, cb) {
      total += chunk.length;
      if (total > maxBytes) return cb(new Error('File is too large to send'));
      cb(null, chunk);
    }
  });
  const cleanup = () => fs.promises.rm(filePath, { force: true }).catch(() => {});
  try {
    await pipeline(res.data, limiter, fs.createWriteStream(filePath));
  } catch (e) {
    await cleanup();
    throw e;
  }
  if (total < 1000) {
    await cleanup();
    throw new Error('Downloaded file is empty');
  }
  return { filePath, size: total, contentType, ext: finalExt, cleanup };
}

/**
 * Try several ways to get a file. Each candidate is an async function that returns a URL (or null).
 * The first one that downloads successfully wins.
 */
async function fetchFirst(candidates, opts = {}) {
  let lastError = null;
  for (const c of candidates) {
    try {
      const url = await c();
      if (!url) throw new Error('no download link returned');
      return await downloadToFile(url, opts);
    } catch (e) {
      lastError = e;
      console.error('[dave] candidate failed:', e.message);
    }
  }
  throw new Error(lastError ? lastError.message : 'No download link available');
}

// ── YouTube ───────────────────────────────────────────────────────────────────

function ytId(value) {
  const m = String(value || '').match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

/** Search (or look up a link) and return { id, url, title, author, timestamp, views, thumbnail }. */
async function resolveYt(query) {
  const yts = require('yt-search');
  const id = ytId(query);
  if (id) {
    let info = null;
    try { info = await yts({ videoId: id }); } catch (_) {}
    return {
      id,
      url: `https://www.youtube.com/watch?v=${id}`,
      title: info?.title || 'YouTube',
      author: info?.author?.name || '',
      timestamp: info?.timestamp || '',
      views: info?.views,
      thumbnail: info?.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
    };
  }
  if (/^https?:\/\//i.test(query)) throw new Error('Please provide a valid YouTube link.');
  const r = await yts(query);
  const v = (r?.videos || []).find(x => x && x.videoId && x.title);
  if (!v) throw new Error('No matching YouTube video was found.');
  return { id: v.videoId, url: v.url, title: v.title, author: v.author?.name || '', timestamp: v.timestamp || '', views: v.views, thumbnail: v.thumbnail || v.image };
}

function ytAudioFile(video) {
  return fetchFirst([
    async () => buildUrl(`/download/audio/${video.id}`, { format: 'mp3' }),
    async () => findUrl(unwrap(await getJson('/downloader/ytmp3', { url: video.url }, 90000)), AUDIO_KEYS),
    async () => findUrl(unwrap(await getJson('/downloader/yta', { url: video.url }, 90000)), AUDIO_KEYS),
    async () => findUrl(unwrap(await getJson('/downloader/ytplay', { q: video.url }, 90000)), AUDIO_KEYS)
  ], { ext: 'mp3', maxBytes: 80 * 1024 * 1024 });
}

function ytVideoFile(video, quality = '720') {
  return fetchFirst([
    async () => buildUrl(`/download/video/${video.id}`, { quality }),
    async () => findUrl(unwrap(await getJson('/downloader/ytmp4', { url: video.url }, 120000)), VIDEO_KEYS),
    async () => findUrl(unwrap(await getJson('/downloader/ytv', { url: video.url, quality: '360' }, 120000)), VIDEO_KEYS),
    async () => findUrl(unwrap(await getJson('/downloader/video', { url: video.url }, 120000)), VIDEO_KEYS)
  ], { ext: 'mp4', timeout: 600000, maxBytes: 150 * 1024 * 1024 });
}

// ── Spotify (search through Dave, audio through YouTube) ─────────────────────

function normTrack(track) {
  const artistValue = track?.artist || track?.artists || track?.author?.name || track?.author || track?.user?.name || track?.user?.username || '';
  const artist = Array.isArray(artistValue)
    ? artistValue.map(v => typeof v === 'string' ? v : v?.name).filter(Boolean).join(', ')
    : (typeof artistValue === 'object' ? artistValue.name || artistValue.username || '' : String(artistValue));

  const durationValue = track?.duration_ms ?? track?.duration ?? track?.length ?? track?.durationMs;
  return {
    title: String(track?.title || track?.name || track?.track_name || 'Unknown title'),
    artist: artist || 'Unknown artist',
    album: String(track?.album?.name || track?.album || track?.album_name || ''),
    duration: fmtDuration(durationValue),
    duration_ms: durationValue,
    url: String(track?.url || track?.external_url || track?.spotify_url || track?.link || ''),
    image: String(track?.image || track?.thumbnail || track?.cover || track?.album?.images?.[0]?.url || '')
  };
}

async function searchSpotify(query, limit = 5) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Please provide a Spotify search query.');

  const data = unwrap(await getJson('/search/spotify', { q, limit }, 60000));
  const list = asList(data)
    .filter(item => item && typeof item === 'object')
    .map(normTrack)
    .filter(track => track.title && track.title !== 'Unknown title');

  if (!list.length) {
    if (data && typeof data === 'object' && (data.title || data.name)) {
      return [normTrack(data)].slice(0, Math.max(1, Number(limit) || 5));
    }
    throw new Error('No Spotify tracks were found.');
  }

  return list.slice(0, Math.max(1, Number(limit) || 5));
}

// ── WhatsApp helpers ─────────────────────────────────────────────────────────

async function react(sock, msg, emoji) {
  const key = msg?.key;
  if (!sock || !key) return;
  try {
    await sock.sendMessage(key.remoteJid, {
      react: { text: String(emoji || ''), key }
    });
  } catch (error) {
    console.error('[dave] reaction failed:', error.message);
  }
}

function unwrapMessage(message) {
  let current = message;
  for (let i = 0; i < 5 && current && typeof current === 'object'; i++) {
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.viewOnceMessage?.message) current = current.viewOnceMessage.message;
    else if (current.viewOnceMessageV2?.message) current = current.viewOnceMessageV2.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else break;
  }
  return current || {};
}

function messageText(message) {
  const m = unwrapMessage(message);
  return String(
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    ''
  ).trim();
}

function quotedText(msg) {
  const context = msg?.message?.extendedTextMessage?.contextInfo ||
    msg?.message?.imageMessage?.contextInfo ||
    msg?.message?.videoMessage?.contextInfo ||
    msg?.message?.documentMessage?.contextInfo || {};
  return messageText(context.quotedMessage || {}).trim();
}

function getButtonId(message) {
  const m = unwrapMessage(message);
  const direct = m.buttonsResponseMessage?.selectedButtonId ||
    m.templateButtonReplyMessage?.selectedId ||
    m.listResponseMessage?.singleSelectReply?.selectedRowId;
  if (direct) return String(direct);

  const native = m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
  if (native) {
    try {
      const parsed = JSON.parse(native);
      return String(parsed.id || parsed.row_id || parsed.button_id || parsed.selected_id || '');
    } catch (_) {
      return '';
    }
  }
  return '';
}

/**
 * Listen for a button response matching a chat, sender and command token.
 * The callback receives (message, selectedButtonId).
 * Returns a cleanup function for callers that want to unregister the listener.
 */
function onButton(sock, { from, sender, token }, callback) {
  if (!sock?.ev?.on || typeof callback !== 'function') return () => {};

  const handler = async event => {
    for (const messageData of event?.messages || []) {
      if (!messageData?.message) continue;
      if (messageData.key?.remoteJid !== from) continue;

      const responseSender = messageData.key?.participant || messageData.key?.remoteJid;
      if (sender && responseSender !== sender) continue;

      const id = getButtonId(messageData.message);
      if (!id || (token && !id.includes(token))) continue;

      try {
        await callback(messageData, id);
      } catch (error) {
        console.error('[dave] button callback failed:', error);
      }
    }
  };

  sock.ev.on('messages.upsert', handler);
  return () => {
    try { sock.ev.off('messages.upsert', handler); } catch (_) {}
  };
}

async function sendFile(sock, chatId, file, { caption = '', quoted = null, fileName } = {}) {
  if (!file?.filePath) throw new Error('A downloaded file is required.');

  const ext = String(file.ext || path.extname(file.filePath).slice(1) || '').toLowerCase();
  const name = fileName || `download.${ext || 'bin'}`;
  const options = quoted ? { quoted } : undefined;

  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
    return sock.sendMessage(chatId, {
      image: { url: file.filePath },
      caption
    }, options);
  }

  if (['mp4', 'mov', 'webm', 'mkv', 'm4v'].includes(ext)) {
    return sock.sendMessage(chatId, {
      video: { url: file.filePath },
      mimetype: ext === 'mov' ? 'video/quicktime' : 'video/mp4',
      fileName: name,
      caption
    }, options);
  }

  if (['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav'].includes(ext)) {
    return sock.sendMessage(chatId, {
      audio: { url: file.filePath },
      mimetype: audioMime(ext),
      ptt: false
    }, options);
  }

  return sock.sendMessage(chatId, {
    document: { url: file.filePath },
    mimetype: file.contentType || 'application/octet-stream',
    fileName: name,
    caption
  }, options);
}

module.exports = {
  DEFAULT_BASE,
  BASE,
  AUDIO_KEYS,
  VIDEO_KEYS,
  BAD_KEY,
  buildUrl,
  getJson,
  unwrap,
  toText,
  pick,
  findUrl,
  collectEntries,
  mediaType,
  asList,
  safeName,
  audioMime,
  fmtDuration,
  downloadToFile,
  fetchFirst,
  resolveYt,
  ytAudioFile,
  ytVideoFile,
  normTrack,
  searchSpotify,
  react,
  quotedText,
  onButton,
  sendFile
};
