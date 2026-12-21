"use strict";

/*
 * Shared YouTube helpers used by .play / .song and .vid3e
 *
 *   firstVideo(query)            -> { url, title, seconds, timestamp, author, thumbnail, ... }
 *   getYoutubeFile(url, kind)    -> Buffer   (kind = "audio" | "video")
 *   ensureMp3(buffer)            -> Buffer   (real MP3 data, converted with ffmpeg if needed)
 *   cleanName(text, max)         -> safe file name
 *
 * CypherX is tried first. Existing providers and direct YouTube fallback
 * remain available as backup sources.
 */

const fs = require("fs");
const axios = require("axios");
const ytdl = require("@distube/ytdl-core");
const yts = require("yt-search");
const ffmpeg = require("fluent-ffmpeg");
const ffmpegPath = require("./ffmpegPath");
const { createTempFilePath, deleteTempFile } = require("./tempManager");

ffmpeg.setFfmpegPath(ffmpegPath);

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MAX_MEDIA_BYTES = 60 * 1024 * 1024;
const CYpherX_BASE = String(process.env.DAVE_API_URL || "https://media.cypherx.site").trim().replace(/\/+$/, "");

let ytAgent;
try {
    if (process.env.YT_COOKIES) ytAgent = ytdl.createAgent(JSON.parse(process.env.YT_COOKIES));
} catch (e) {
    console.log("YT_COOKIES could not be read:", e.message);
}
const ytOpts = ytAgent ? { agent: ytAgent } : {};

/* ---------- search ---------- */

function youtubeId(text) {
    const m = String(text || "").match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([A-Za-z0-9_-]{11})/i);
    return m ? m[1] : null;
}

async function firstVideo(query) {
    const id = youtubeId(query);

    if (id) {
        try {
            const info = await yts({ videoId: id });
            if (info && info.title) {
                return {
                    url: `https://www.youtube.com/watch?v=${id}`,
                    title: info.title,
                    timestamp: info.timestamp,
                    seconds: info.seconds,
                    views: info.views,
                    ago: info.ago,
                    author: info.author,
                    thumbnail: info.thumbnail
                };
            }
        } catch (e) { /* fall through */ }

        return { url: `https://www.youtube.com/watch?v=${id}`, title: "YouTube", seconds: 0 };
    }

    const r = await yts(query);
    return r.videos && r.videos[0];
}

/* ---------- download providers ---------- */

const AUDIO_PROVIDERS = [
    u => `https://api.cod3uchiha.com/downloaders/ytmp3?url=${u}&format=mp3`,
    u => `https://apissupreme.vercel.app/media/ytmp3?apikey=supreme&url=${u}`,
    u => `https://api.siputzx.my.id/api/d/ytmp3?url=${u}`,
    u => `https://api.ryzumi.vip/api/downloader/ytmp3?url=${u}`,
    u => `https://api.vreden.my.id/api/ytmp3?url=${u}`,
    u => `https://apis.davidcyriltech.my.id/youtube/mp3?url=${u}`,
    u => `https://api.giftedtech.co.ke/api/download/ytmp3?apikey=gifted&url=${u}`
];

const VIDEO_PROVIDERS = [
    u => `https://apissupreme.vercel.app/media/ytmp4?apikey=supreme&url=${u}`,
    u => `https://apiskeith2-production-ec66.up.railway.app/download/video?url=${u}&quality=best`,
    u => `https://api.siputzx.my.id/api/d/ytmp4?url=${u}`,
    u => `https://api.ryzumi.vip/api/downloader/ytmp4?url=${u}`,
    u => `https://api.vreden.my.id/api/ytmp4?url=${u}`,
    u => `https://apis.davidcyriltech.my.id/youtube/mp4?url=${u}`,
    u => `https://api.giftedtech.co.ke/api/download/ytmp4?apikey=gifted&url=${u}`
];

function providerList(kind) {
    const custom = kind === "audio" ? process.env.YT_API_AUDIO : process.env.YT_API_VIDEO;
    const list = kind === "audio" ? [...AUDIO_PROVIDERS] : [...VIDEO_PROVIDERS];

    if (custom && custom.includes("{url}")) {
        list.unshift(u => custom.replace("{url}", u));
    }

    return list;
}

function pickMediaUrl(data) {
    const found = [];

    const walk = (node, key) => {
        if (typeof node === "string") {
            if (/^https?:\/\//i.test(node.trim())) {
                found.push({ key: String(key || "").toLowerCase(), url: node.trim() });
            }
        } else if (Array.isArray(node)) {
            node.forEach(item => walk(item, key));
        } else if (node && typeof node === "object") {
            for (const [k, v] of Object.entries(node)) walk(v, k);
        }
    };

    walk(data, "");

    const bad = /\.(jpe?g|png|webp|gif)(\?|$)|ytimg\.com|thumb|cover|poster|image|youtube\.com\/watch|youtu\.be\//i;
    const good = found.filter(f => !bad.test(f.url) && !bad.test(f.key));

    const rank = f =>
        /download|^dl$|dlink/.test(f.key) ? 0 :
        /mp3|mp4|audio|video|media|file/.test(f.key) ? 1 :
        /url|link/.test(f.key) ? 2 : 3;

    good.sort((a, b) => rank(a) - rank(b));

    return good[0] ? good[0].url : null;
}

async function fetchMedia(link) {
    const r = await axios.get(link, {
        responseType: "arraybuffer",
        timeout: 120000,
        maxContentLength: MAX_MEDIA_BYTES,
        maxBodyLength: MAX_MEDIA_BYTES,
        headers: { "User-Agent": UA }
    });

    const type = String(r.headers["content-type"] || "").toLowerCase();

    if (/text\/html|application\/json/.test(type)) {
        throw new Error("the link was a web page, not a file");
    }

    const buf = Buffer.from(r.data);

    if (buf.length < 20000) throw new Error("the file was empty or too small");

    return buf;
}

async function streamToBuffer(stream, limitBytes = MAX_MEDIA_BYTES) {
    const chunks = [];
    let size = 0;

    for await (const c of stream) {
        size += c.length;
        if (size > limitBytes) throw new Error("File is too large to send");
        chunks.push(c);
    }

    return Buffer.concat(chunks);
}

async function getCypherXMedia(videoUrl, kind) {
    if (!/^https?:\/\//i.test(String(CYpherX_BASE))) {
        throw new Error("CypherX API address is invalid");
    }

    const response = await axios.get(`${CYpherX_BASE}/download`, {
        params: {
            url: videoUrl,
            type: kind === "audio" ? "audio" : "video"
        },
        timeout: 180000,
        headers: {
            "User-Agent": UA,
            Accept: "application/json"
        }
    });

    const data = response.data;

    if (!data || typeof data !== "object" || data.success === false) {
        throw new Error(data?.message || "CypherX returned an unsuccessful response");
    }

    const result = data.result || data.data || data;
    const link = result.download_url || result.downloadUrl || pickMediaUrl(result);

    if (!link || !/^https?:\/\//i.test(link)) {
        throw new Error("CypherX did not return a valid media URL");
    }

    return fetchMedia(link);
}

async function getYoutubeFile(videoUrl, kind) {
    if (!["audio", "video"].includes(kind)) {
        throw new Error('Download kind must be "audio" or "video".');
    }

    // Primary provider: CypherX unified downloader.
    try {
        return await getCypherXMedia(videoUrl, kind);
    } catch (e) {
        console.log(`[${kind}] CypherX failed: ${e.message}`);
    }

    // Existing providers remain as fallbacks.
    const encoded = encodeURIComponent(videoUrl);

    for (const build of providerList(kind)) {
        let host = "provider";

        try {
            const requestUrl = build(encoded);
            host = new URL(requestUrl).hostname;

            const res = await axios.get(requestUrl, {
                timeout: 25000,
                headers: { "User-Agent": UA, Accept: "application/json, */*" }
            });

            const link = pickMediaUrl(res.data);
            if (!link) throw new Error("no download link in the reply");

            return await fetchMedia(link);
        } catch (e) {
            console.log(`[${kind}] ${host} failed: ${e.message}`);
        }
    }

    // Last resort: ask YouTube directly (often blocked on free servers).
    try {
        const stream = kind === "audio"
            ? ytdl(videoUrl, { filter: "audioonly", quality: "highestaudio", ...ytOpts })
            : ytdl(videoUrl, { quality: "lowest", filter: "audioandvideo", ...ytOpts });

        return await streamToBuffer(stream);
    } catch (e) {
        console.log(`[${kind}] direct YouTube failed: ${e.message}`);
    }

    throw new Error("every download source failed");
}

/* ---------- MP3 handling ---------- */

function looksLikeMp3(buf) {
    if (!buf || buf.length < 4) return false;
    if (buf.slice(0, 3).toString("latin1") === "ID3") return true;
    return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
}

async function ensureMp3(buf) {
    if (looksLikeMp3(buf)) return buf;

    const input = createTempFilePath("yt_in", "bin");
    const output = createTempFilePath("yt_out", "mp3");

    try {
        fs.writeFileSync(input, buf);

        await new Promise((resolve, reject) => {
            ffmpeg(input)
                .noVideo()
                .audioCodec("libmp3lame")
                .audioBitrate("128k")
                .format("mp3")
                .on("error", reject)
                .on("end", resolve)
                .save(output);
        });

        const out = fs.readFileSync(output);
        if (!out.length) throw new Error("conversion gave an empty file");
        return out;
    } finally {
        deleteTempFile(input);
        deleteTempFile(output);
    }
}

function cleanName(text, max = 80) {
    return String(text || "")
        .replace(/[\\/:*?"<>|\x00-\x1F]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max) || "file";
}

module.exports = {
    firstVideo,
    getYoutubeFile,
    ensureMp3,
    looksLikeMp3,
    cleanName,
    youtubeId
};
