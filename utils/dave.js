'use strict';

/**
 * PRIMACY SPX ULTRA — shared media/API helper.
 * CypherX handles media downloads. Spotify search remains on its
 * previous API because CypherX Spotify search support is unconfirmed.
 */

const axios = require('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const DEFAULT_BASE = 'https://media.cypherx.site';
const BASE = String(process.env.DAVE_API_URL || DEFAULT_BASE).trim().replace(/\/+$/, '');
const SPOTIFY_BASE = String(process.env.DAVE_SPOTIFY_API_URL || 'https://obitotechapis.devs.surf').trim().replace(/\/+$/, '');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function assertConfigured() {
    if (!/^https?:\/\//i.test(BASE)) {
        throw new Error('Media API address is invalid.');
    }
}

function buildUrl(endpoint, params = {}) {
    assertConfigured();
    const url = new URL(BASE + endpoint);

    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== '') {
            url.searchParams.set(key, String(value));
        }
    }

    return url.toString();
}

function errorText(data) {
    if (!data) return 'Media API error';
    if (typeof data === 'string') return data.slice(0, 200);

    const error =
        data.error ||
        data.message ||
        data.result?.error ||
        data.result?.message;

    return error
        ? (typeof error === 'string' ? error : JSON.stringify(error).slice(0, 200))
        : 'Media API error';
}

async function getJson(endpoint, params = {}, timeout = 120000) {
    assertConfigured();

    let response;

    try {
        response = await axios.get(BASE + endpoint, {
            params,
            timeout,
            maxRedirects: 5,
            headers: {
                'User-Agent': UA,
                Accept: 'application/json'
            }
        });
    } catch (error) {
        throw new Error(
            error.response?.data
                ? errorText(error.response.data)
                : error.message
        );
    }

    const data = response.data;

    if (!data || typeof data !== 'object') {
        throw new Error('Media API returned an unexpected response.');
    }

    if (data.success === false || data.status === false) {
        throw new Error(errorText(data));
    }

    return data;
}

function unwrap(data) {
    if (data && typeof data === 'object' && !Array.isArray(data)) {
        if (data.result != null) return data.result;
        if (data.data != null) return data.data;
        if (data.results != null) return data.results;
    }

    return data;
}

function toText(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value.trim();

    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }

    if (Array.isArray(value)) {
        return value.map(toText).filter(Boolean).join('\n\n');
    }

    if (typeof value === 'object') {
        const content =
            value.text ??
            value.message ??
            value.response ??
            value.answer ??
            value.reply ??
            value.output ??
            value.content ??
            value.result ??
            value.transcript;

        if (content != null) return toText(content);

        return Object.entries(value)
            .filter(([, item]) => item != null && typeof item !== 'object')
            .map(([key, item]) => `${key}: ${item}`)
            .join('\n');
    }

    return String(value);
}

function pick(obj, keys) {
    if (!obj || typeof obj !== 'object') return undefined;

    for (const key of keys) {
        const value = obj[key];

        if (
            value !== undefined &&
            value !== null &&
            value !== '' &&
            typeof value !== 'object'
        ) {
            return value;
        }
    }

    for (const value of Object.values(obj)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            const result = pick(value, keys);
            if (result !== undefined) return result;
        }
    }

    return undefined;
}

const AUDIO_KEYS = [
    'download_url', 'downloadUrl', 'direct',
    'audio_url', 'audioUrl', 'audio', 'mp3',
    'stream_url', 'streamUrl', 'play_url',
    'playUrl', 'download', 'dl', 'url', 'link'
];

const VIDEO_KEYS = [
    'download_url', 'downloadUrl', 'direct',
    'video_url', 'videoUrl', 'nowm',
    'no_watermark', 'nowatermark', 'hd',
    'video', 'mp4', 'play', 'play_url',
    'download', 'dl', 'sd', 'url', 'link'
];

const BAD_KEY = /thumb|cover|avatar|profile|artwork|poster|preview|icon|logo|banner|image/i;

function findUrl(obj, keys = VIDEO_KEYS, allowImages = false) {
    const bad = allowImages
        ? /thumb|avatar|profile|icon|logo|banner/i
        : BAD_KEY;

    const seen = new Set();

    function walk(value, depth) {
        if (value == null || depth > 6) return null;

        if (typeof value === 'string') {
            return /^https?:\/\//i.test(value) ? value : null;
        }

        if (typeof value !== 'object' || seen.has(value)) return null;

        seen.add(value);

        if (Array.isArray(value)) {
            for (const item of value) {
                const result = walk(item, depth + 1);
                if (result) return result;
            }
            return null;
        }

        for (const key of keys) {
            if (key in value) {
                const result = walk(value[key], depth + 1);
                if (result) return result;
            }
        }

        for (const [key, item] of Object.entries(value)) {
            if (bad.test(key)) continue;

            const result = walk(item, depth + 1);
            if (result) return result;
        }

        return null;
    }

    return walk(obj, 0);
}

function collectEntries(obj, allowImages = true) {
    const output = [];
    const seenObjects = new Set();
    const seenUrls = new Set();
    const bad = /thumb|avatar|profile|icon|logo|banner|cover|poster|preview/i;

    function walk(value, key, parent, depth) {
        if (value == null || depth > 6) return;

        if (typeof value === 'string') {
            if (
                /^https?:\/\//i.test(value) &&
                !bad.test(key || '') &&
                !seenUrls.has(value)
            ) {
                seenUrls.add(value);

                const context = parent && !Array.isArray(parent)
                    ? Object.entries(parent)
                        .filter(([, item]) =>
                            item != null &&
                            typeof item !== 'object' &&
                            !/^https?:\/\//i.test(String(item))
                        )
                        .map(([name, item]) => `${name}=${item}`)
                        .join(' ')
                    : '';

                output.push({
                    url: value,
                    key: key || '',
                    ctx: context,
                    type: mediaType(value, key)
                });
            }

            return;
        }

        if (typeof value !== 'object' || seenObjects.has(value)) return;

        seenObjects.add(value);

        if (Array.isArray(value)) {
            value.forEach(item => walk(item, key, value, depth + 1));
        } else {
            for (const [name, item] of Object.entries(value)) {
                walk(item, name, value, depth + 1);
            }
        }
    }

    walk(obj, '', null, 0);

    return allowImages
        ? output
        : output.filter(item => item.type !== 'image');
}

function mediaType(url, key = '') {
    const value = String(url).split('?')[0].toLowerCase();

    if (/\.(mp4|mov|webm|mkv|m4v)$/.test(value) || /video|mp4/i.test(key)) {
        return 'video';
    }

    if (/\.(mp3|m4a|ogg|opus|wav|aac)$/.test(value) || /audio|mp3/i.test(key)) {
        return 'audio';
    }

    if (/\.(jpe?g|png|webp|gif)$/.test(value) || /image|photo|picture/i.test(key)) {
        return 'image';
    }

    return 'unknown';
}

function asList(result) {
    if (Array.isArray(result)) return result;

    if (result && typeof result === 'object') {
        for (const key of [
            'results', 'tracks', 'items', 'songs',
            'videos', 'data', 'list'
        ]) {
            if (Array.isArray(result[key])) return result[key];
        }

        for (const value of Object.values(result)) {
            if (Array.isArray(value) && value.length && typeof value[0] === 'object') {
                return value;
            }
        }
    }

    return [];
}

function safeName(value, max = 80, fallback = 'file') {
    return String(value || fallback)
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max) || fallback;
}

function audioMime(ext) {
    return ext === 'm4a' ? 'audio/mp4'
        : ext === 'ogg' ? 'audio/ogg'
        : ext === 'wav' ? 'audio/wav'
        : ext === 'webm' ? 'audio/webm'
        : 'audio/mpeg';
}

function fmtDuration(value) {
    if (value == null || value === '') return 'N/A';

    if (typeof value === 'string' && /[:a-z]/i.test(value)) {
        return value;
    }

    let number = Number(value);
    if (!Number.isFinite(number)) return String(value);

    if (number > 100000) number = Math.round(number / 1000);

    const minutes = Math.floor(number / 60);
    const seconds = String(Math.round(number % 60)).padStart(2, '0');

    return `${minutes}:${seconds}`;
}

// ── Media download handling ────────────────────────────────────────────────

const EXT_BY_TYPE = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
    'audio/webm': 'webm',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
};

function readSome(stream, max = 2048) {
    return new Promise(resolve => {
        let buffer = '';

        const done = () => resolve(buffer);

        stream.on('data', chunk => {
            buffer += chunk.toString('utf8');

            if (buffer.length >= max) {
                stream.destroy();
                done();
            }
        });

        stream.on('end', done);
        stream.on('close', done);
        stream.on('error', done);
    });
}

async function downloadToFile(
    url,
    {
        ext = 'bin',
        timeout = 180000,
        maxBytes = 150 * 1024 * 1024,
        headers = {},
        allowText = false
    } = {}
) {
    if (!/^https?:\/\//i.test(String(url || ''))) {
        throw new Error('Invalid media download URL.');
    }

    const response = await axios.get(url, {
        responseType: 'stream',
        timeout,
        maxRedirects: 5,
        headers: {
            'User-Agent': UA,
            ...headers
        },
        validateStatus: status => status >= 200 && status < 300
    });

    const contentType = String(
        response.headers['content-type'] || ''
    ).split(';')[0].trim().toLowerCase();

    if (!allowText && /json|html|^text\//i.test(contentType)) {
        const body = await readSome(response.data);
        response.data.destroy();

        throw new Error(
            'The server did not return a media file' +
            (body ? `: ${body.replace(/\s+/g, ' ').slice(0, 120)}` : '')
        );
    }

    const declaredSize = Number(response.headers['content-length'] || 0);

    if (declaredSize && declaredSize > maxBytes) {
        response.data.destroy();
        throw new Error('File is too large to send.');
    }

    const finalExt = EXT_BY_TYPE[contentType] || ext;

    const filePath = path.join(
        os.tmpdir(),
        `primacy-media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${finalExt}`
    );

    let total = 0;

    const limiter = new Transform({
        transform(chunk, encoding, callback) {
            total += chunk.length;

            if (total > maxBytes) {
                return callback(new Error('File is too large to send.'));
            }

            callback(null, chunk);
        }
    });

    const cleanup = () =>
        fs.promises.rm(filePath, { force: true }).catch(() => {});

    try {
        await pipeline(
            response.data,
            limiter,
            fs.createWriteStream(filePath)
        );
    } catch (error) {
        await cleanup();
        throw error;
    }

    if (total < 1000) {
        await cleanup();
        throw new Error('Downloaded file is empty.');
    }

    return {
        filePath,
        size: total,
        contentType,
        ext: finalExt,
        cleanup
    };
}

/**
 * CypherX confirmed response:
 * {
 *   success: true,
 *   result: {
 *     type, quality, title, url, thumbnail, download_url
 *   }
 * }
 */
async function cypherxDownload(url, type = 'audio', quality) {
    if (!/^https?:\/\//i.test(String(url || ''))) {
        throw new Error('Please provide a valid media URL.');
    }

    const params = {
        url,
        type
    };

    if (quality) params.quality = quality;

    const response = await getJson('/download', params, 180000);
    const result = unwrap(response);

    const downloadUrl =
        result?.download_url ||
        result?.downloadUrl ||
        findUrl(result, type === 'audio' ? AUDIO_KEYS : VIDEO_KEYS);

    if (!downloadUrl || !/^https?:\/\//i.test(downloadUrl)) {
        throw new Error('CypherX did not return a valid download URL.');
    }

    return {
        downloadUrl,
        title: result?.title || result?.metadata?.title || 'Media',
        author: result?.author || result?.metadata?.uploader || '',
        thumbnail: result?.thumbnail || result?.metadata?.thumbnail || '',
        type: result?.type || type,
        quality: result?.quality || quality || '',
        duration: result?.metadata?.duration || null,
        metadata: result?.metadata || {}
    };
}

async function downloadCypherxFile(url, type = 'audio', quality) {
    const info = await cypherxDownload(url, type, quality);

    const file = await downloadToFile(info.downloadUrl, {
        ext: type === 'audio' ? 'mp3' : 'mp4',
        timeout: 600000,
        maxBytes: type === 'audio'
            ? 80 * 1024 * 1024
            : 150 * 1024 * 1024
    });

    return {
        ...file,
        title: info.title,
        author: info.author,
        thumbnail: info.thumbnail,
        quality: info.quality,
        metadata: info.metadata
    };
}

async function fetchFirst(candidates, options = {}) {
    let lastError = null;

    for (const candidate of candidates) {
        try {
            const url = await candidate();

            if (!url) throw new Error('No download link returned.');

            return await downloadToFile(url, options);
        } catch (error) {
            lastError = error;
            console.error('[dave] candidate failed:', error.message);
        }
    }

    throw new Error(lastError ? lastError.message : 'No download link available.');
}

// ── YouTube ─────────────────────────────────────────────────────────────────

function ytId(value) {
    const match = String(value || '').match(
        /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/
    );

    return match ? match[1] : null;
}

async function resolveYt(query) {
    const yts = require('yt-search');
    const id = ytId(query);

    if (id) {
        let info = null;

        try {
            info = await yts({ videoId: id });
        } catch (_) {}

        return {
            id,
            url: `https://www.youtube.com/watch?v=${id}`,
            title: info?.title || 'YouTube',
            author: info?.author?.name || '',
            timestamp: info?.timestamp || '',
            views: info?.views,
            thumbnail: info?.thumbnail ||
                `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
        };
    }

    if (/^https?:\/\//i.test(query)) {
        throw new Error('Please provide a valid YouTube link.');
    }

    const result = await yts(query);
    const video = (result?.videos || []).find(
        item => item && item.videoId && item.title
    );

    if (!video) throw new Error('No matching YouTube video was found.');

    return {
        id: video.videoId,
        url: video.url,
        title: video.title,
        author: video.author?.name || '',
        timestamp: video.timestamp || '',
        views: video.views,
        thumbnail: video.thumbnail || video.image
    };
}

function normalizeVideoQuality(quality) {
    const value = String(quality || '').toLowerCase().replace(/p$/, '');

    if (value === '2160' || value === '4k') return 'video4k';
    if (value === '1440' || value === '2k') return 'video2k';
    if (value === '1080') return 'videofhd';
    if (value === '720') return 'videohd';

    return 'video';
}

function ytAudioFile(video) {
    return downloadCypherxFile(video.url, 'audio');
}

function ytVideoFile(video, quality = '720') {
    return downloadCypherxFile(
        video.url,
        normalizeVideoQuality(quality)
    );
}

// ── Spotify search (kept on its previous API) ────────────────────────────────

function normTrack(track) {
    const artistValue =
        track?.artist ||
        track?.artists ||
        track?.author?.name ||
        track?.author ||
        track?.user?.name ||
        track?.user?.username ||
        '';

    const artist = Array.isArray(artistValue)
        ? artistValue
            .map(value => typeof value === 'string' ? value : value?.name)
            .filter(Boolean)
            .join(', ')
        : (
            typeof artistValue === 'object'
                ? artistValue.name || artistValue.username || ''
                : String(artistValue)
        );

    const durationValue =
        track?.duration_ms ??
        track?.duration ??
        track?.length ??
        track?.durationMs;

    return {
        title: String(
            track?.title ||
            track?.name ||
            track?.track_name ||
            'Unknown title'
        ),
        artist: artist || 'Unknown artist',
        album: String(track?.album?.name || track?.album || track?.album_name || ''),
        duration: fmtDuration(durationValue),
        duration_ms: durationValue,
        url: String(
            track?.url ||
            track?.external_url ||
            track?.spotify_url ||
            track?.link ||
            ''
        ),
        image: String(
            track?.image ||
            track?.thumbnail ||
            track?.cover ||
            track?.album?.images?.[0]?.url ||
            ''
        )
    };
}

async function searchSpotify(query, limit = 5) {
    const value = String(query || '').trim();

    if (!value) {
        throw new Error('Please provide a Spotify search query.');
    }

    let response;

    try {
        response = await axios.get(`${SPOTIFY_BASE}/search/spotify`, {
            params: {
                q: value,
                limit
            },
            timeout: 60000,
            headers: { 'User-Agent': UA }
        });
    } catch (error) {
        throw new Error(
            error.response?.data
                ? errorText(error.response.data)
                : error.message
        );
    }

    const data = unwrap(response.data);

    const list = asList(data)
        .filter(item => item && typeof item === 'object')
        .map(normTrack)
        .filter(track =>
            track.title && track.title !== 'Unknown title'
        );

    if (!list.length) {
        if (data && typeof data === 'object' && (data.title || data.name)) {
            return [
                normTrack(data)
            ].slice(0, Math.max(1, Number(limit) || 5));
        }

        throw new Error('No Spotify tracks were found.');
    }

    return list.slice(0, Math.max(1, Number(limit) || 5));
}

// ── WhatsApp helpers ────────────────────────────────────────────────────────

async function react(sock, msg, emoji) {
    const key = msg?.key;

    if (!sock || !key) return;

    try {
        await sock.sendMessage(key.remoteJid, {
            react: {
                text: String(emoji || ''),
                key
            }
        });
    } catch (error) {
        console.error('[dave] reaction failed:', error.message);
    }
}

function unwrapMessage(message) {
    let current = message;

    for (let index = 0; index < 5 && current && typeof current === 'object'; index++) {
        if (current.ephemeralMessage?.message) {
            current = current.ephemeralMessage.message;
        } else if (current.viewOnceMessage?.message) {
            current = current.viewOnceMessage.message;
        } else if (current.viewOnceMessageV2?.message) {
            current = current.viewOnceMessageV2.message;
        } else if (current.documentWithCaptionMessage?.message) {
            current = current.documentWithCaptionMessage.message;
        } else {
            break;
        }
    }

    return current || {};
}

function messageText(message) {
    const current = unwrapMessage(message);

    return String(
        current.conversation ||
        current.extendedTextMessage?.text ||
        current.imageMessage?.caption ||
        current.videoMessage?.caption ||
        current.documentMessage?.caption ||
        current.buttonsResponseMessage?.selectedDisplayText ||
        current.listResponseMessage?.title ||
        ''
    ).trim();
}

function quotedText(msg) {
    const context =
        msg?.message?.extendedTextMessage?.contextInfo ||
        msg?.message?.imageMessage?.contextInfo ||
        msg?.message?.videoMessage?.contextInfo ||
        msg?.message?.documentMessage?.contextInfo ||
        {};

    return messageText(context.quotedMessage || {}).trim();
}

function getButtonId(message) {
    const current = unwrapMessage(message);

    const direct =
        current.buttonsResponseMessage?.selectedButtonId ||
        current.templateButtonReplyMessage?.selectedId ||
        current.listResponseMessage?.singleSelectReply?.selectedRowId;

    if (direct) return String(direct);

    const native =
        current.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;

    if (native) {
        try {
            const parsed = JSON.parse(native);

            return String(
                parsed.id ||
                parsed.row_id ||
                parsed.button_id ||
                parsed.selected_id ||
                ''
            );
        } catch (_) {
            return '';
        }
    }

    return '';
}

function onButton(sock, { from, sender, token }, callback) {
    if (!sock?.ev?.on || typeof callback !== 'function') {
        return () => {};
    }

    const handler = async event => {
        for (const messageData of event?.messages || []) {
            if (!messageData?.message) continue;
            if (messageData.key?.remoteJid !== from) continue;

            const responseSender =
                messageData.key?.participant ||
                messageData.key?.remoteJid;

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
        try {
            sock.ev.off('messages.upsert', handler);
        } catch (_) {}
    };
}

async function sendFile(
    sock,
    chatId,
    file,
    { caption = '', quoted = null, fileName } = {}
) {
    if (!file?.filePath) {
        throw new Error('A downloaded file is required.');
    }

    const ext = String(
        file.ext ||
        path.extname(file.filePath).slice(1) ||
        ''
    ).toLowerCase();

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
    cypherxDownload,
    downloadCypherxFile,
    fetchFirst,
    resolveYt,
    ytAudioFile,
    ytVideoFile,
    normalizeVideoQuality,
    normTrack,
    searchSpotify,
    react,
    quotedText,
    onButton,
    sendFile
};
