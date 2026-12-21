const axios = require("axios");
const ytdl = require("@distube/ytdl-core");
const yts = require("yt-search");
const config = require("../config/config");
const { getBuffer } = require("../utils/net");
const { box, clip } = require("../utils/helpers");

const say = (sock, from, msg, text) => sock.sendMessage(from, { text }, { quoted: msg });
const usage = (sock, from, msg, u) => say(sock, from, msg, `❌ Usage: ${config.PREFIX}${u}`);
let ytAgent;
try { if (process.env.YT_COOKIES) ytAgent = ytdl.createAgent(JSON.parse(process.env.YT_COOKIES)); } catch (e) { console.log("YT_COOKIES could not be read:", e.message); }
const ytOpts = ytAgent ? { agent: ytAgent } : {};
const MAX_SECONDS = 20 * 60; // refuse very long videos so the free server is not overloaded

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MAX_MEDIA_BYTES = 60 * 1024 * 1024;

/* YOUTUBE SEARCH */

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
        } catch (e) {}

        return { url: `https://www.youtube.com/watch?v=${id}`, title: "YouTube", seconds: 0 };
    }

    const r = await yts(query);
    return r.videos?.[0];
}

function fmtViews(n) {
    return Number(n || 0).toLocaleString("en-US");
}

function trackCard(v, heading, status) {
    return [
        `╭━━〔 ${heading} 〕━━⬣`,
        `┃ 🎧 *${clip(v.title, 90)}*`,
        v.author?.name ? `┃ 👤 ${v.author.name}` : null,
        v.timestamp ? `┃ ⏱️ ${v.timestamp}` : null,
        v.views ? `┃ 👁️ ${fmtViews(v.views)} views` : null,
        v.ago ? `┃ 📅 ${v.ago}` : null,
        `┃ 🔗 ${v.url}`,
        `╰━━━━━━━━━━━━━━━━⬣`,
        status ? `\n${status}` : null
    ].filter(Boolean).join("\n");
}

async function sendCard(sock, from, msg, v, heading, status) {
    const caption = trackCard(v, heading, status);

    if (v.thumbnail) {
        try {
            await sock.sendMessage(from, { image: { url: v.thumbnail }, caption }, { quoted: msg });
            return;
        } catch (e) {}
    }

    await sock.sendMessage(from, { text: caption }, { quoted: msg });
}

/* DOWNLOAD PROVIDERS
 *
 * YouTube blocks downloads from free hosting servers, so the bot first asks
 * several download services for the file and only then tries YouTube itself.
 * Add your own with these Render variables (use {url} where the link goes):
 *   YT_API_AUDIO=https://example.com/ytmp3?url={url}
 *   YT_API_VIDEO=https://example.com/ytmp4?url={url}
 */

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

// Finds the download link inside whatever JSON a provider sends back.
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

    return good[0]?.url || null;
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

async function cypherxDownload(url, type) {
    const base = String(process.env.DAVE_API_URL || "https://media.cypherx.site").trim().replace(/\\/+$/, "");
    const response = await axios.get(`${base}/download`, {
        params: type ? { url, type } : { url },
        timeout: 180000,
        headers: { "User-Agent": UA, Accept: "application/json" }
    });

    const data = response.data;
    if (!data || typeof data !== "object" || data.success === false) {
        throw new Error(data?.message || "CypherX download failed");
    }

    const result = data.result || data.data || data;
    const link = result.download_url || result.downloadUrl || pickMediaUrl(result);
    if (!link || !/^https?:\\/\\//i.test(link)) {
        throw new Error("CypherX did not return a media URL");
    }

    return { buffer: await fetchMedia(link), result, link };
}

async function getYoutubeFile(videoUrl, kind) {
    try {
        const media = await cypherxDownload(videoUrl, kind === "audio" ? "audio" : "video");
        return media.buffer;
    } catch (e) {
        console.log(`[${kind}] CypherX failed: ${e.message}`);
    }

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

module.exports = [
    {
        name: "play", aliases: ["ytaudio", "song", "ytmp3"],
        async execute(sock, from, args, msg) {
            const q = args.join(" ");
            if (!q) return usage(sock, from, msg, "play <song name or YouTube link>");
            let v;
            try {
                try { await sock.sendPresenceUpdate("recording", from); } catch (e) {}
                v = await firstVideo(q);
                if (!v) return say(sock, from, msg, "❌ No results found.");
                if (v.seconds && v.seconds > MAX_SECONDS) return say(sock, from, msg, "❌ That track is longer than 20 minutes. Please pick a shorter one.");

                await sendCard(sock, from, msg, v, "🎵 𝐍𝐎𝐖 𝐏𝐋𝐀𝐘𝐈𝐍𝐆", "⏳ _Fetching your audio, please wait..._");

                const buf = await getYoutubeFile(v.url, "audio");
                const safeName = String(v.title).replace(/[\\/:*?"<>|]/g, "").slice(0, 80) || "audio";

                await sock.sendMessage(from, {
                    audio: buf,
                    mimetype: "audio/mpeg",
                    fileName: `${safeName}.mp3`
                }, { quoted: msg });
            } catch (e) {
                console.log("play failed:", e.message);
                const info = v && v.url ? `\n\n🎵 *${v.title}*${v.timestamp ? `\n⏱️ ${v.timestamp}` : ""}\n🔗 ${v.url}` : "";
                await say(sock, from, msg, `❌ I could not download that song right now. All download sources are busy or blocked.${info}\n\n_Try again in a minute, or open the link above to listen._`);
            }
        }
    },
    {
        name: "ytvideo", aliases: ["video", "ytmp4"],
        async execute(sock, from, args, msg) {
            const q = args.join(" ");
            if (!q) return usage(sock, from, msg, "ytvideo <video name or YouTube link>");
            let v;
            try {
                v = await firstVideo(q);
                if (!v) return say(sock, from, msg, "❌ No results found.");
                if (v.seconds && v.seconds > 600) return say(sock, from, msg, "❌ Videos longer than 10 minutes are not supported.");

                await sendCard(sock, from, msg, v, "🎬 𝐕𝐈𝐃𝐄𝐎", "⏳ _Fetching your video, please wait..._");

                const buf = await getYoutubeFile(v.url, "video");

                if (buf.length > 16 * 1024 * 1024) {
                    const safeName = String(v.title).replace(/[\\/:*?"<>|]/g, "").slice(0, 80) || "video";
                    await sock.sendMessage(from, { document: buf, mimetype: "video/mp4", fileName: `${safeName}.mp4`, caption: `🎬 ${clip(v.title, 200)}` }, { quoted: msg });
                } else {
                    await sock.sendMessage(from, { video: buf, mimetype: "video/mp4", caption: `🎬 ${clip(v.title, 200)}` }, { quoted: msg });
                }
            } catch (e) {
                console.log("ytvideo failed:", e.message);
                const info = v && v.url ? `\n\n🎬 *${v.title}*${v.timestamp ? `\n⏱️ ${v.timestamp}` : ""}\n🔗 ${v.url}` : "";
                await say(sock, from, msg, `❌ I could not download that video right now. All download sources are busy or blocked.${info}\n\n_Try again in a minute, or open the link above to watch._`);
            }
        }
    },
    {
        name: "yts", aliases: ["ytsearch", "youtube"],
        async execute(sock, from, args, msg) {
            const q = args.join(" ");
            if (!q) return usage(sock, from, msg, "yts <search>");
            try {
                const r = (await yts(q)).videos.slice(0, 5);
                if (!r.length) return say(sock, from, msg, "❌ No results found.");
                await say(sock, from, msg, `🔍 *YouTube results for "${q}"*\n\n` + r.map((v, i) => `*${i + 1}. ${v.title}*\n⏱️ ${v.timestamp}  👀 ${v.views.toLocaleString("en-US")}\n🔗 ${v.url}`).join("\n\n"));
            } catch (e) { await say(sock, from, msg, "❌ Search failed. Try again shortly."); }
        }
    },
    {
        name: "tiktok", aliases: ["tt", "tiktokdl"],
        async execute(sock, from, args, msg) {
            const url = args[0];
            if (!/^https?:\/\//i.test(url || "")) return usage(sock, from, msg, "tiktok <TikTok link>");
            try {
                const media = await cypherxDownload(url, "video");
                const d = media.result || {};
                await sock.sendMessage(from, {
                    video: media.buffer,
                    mimetype: "video/mp4",
                    caption: `📱 *${clip(d.title || d.metadata?.title || "TikTok", 200)}*\n👤 ${d.author || d.metadata?.uploader || ""}`
                }, { quoted: msg });
            } catch (e) {
                console.log("tiktok download failed:", e.message);
                await say(sock, from, msg, "❌ Could not download that TikTok. Make sure the link is public and try again.");
            }
        }
    },
    {
        name: "instagram", aliases: ["ig", "igdl"],
        async execute(sock, from, args, msg) {
            const url = args[0];
            if (!/^https?:\/\//i.test(url || "")) return usage(sock, from, msg, "instagram <post or reel link>");
            try {
                const media = await cypherxDownload(url);
                const result = media.result || {};
                const mediaUrl = media.link || "";
                const kind = String(result.type || "").toLowerCase();
                const isVideo = kind.includes("video") || /\\.(mp4|mov|webm|m4v)(\\?|$)/i.test(mediaUrl);
                await sock.sendMessage(from, {
                    [isVideo ? "video" : "image"]: media.buffer,
                    caption: `📸 Instagram${result.title ? ` — ${clip(result.title, 150)}` : ""}`
                }, { quoted: msg });
            } catch (e) {
                console.log("instagram download failed:", e.message);
                await say(sock, from, msg, "❌ Instagram download failed. Make sure the post is public and try again.");
            }
        }
    },
    {
        name: "facebook", aliases: ["fb", "fbdl"],
        async execute(sock, from, args, msg) {
            const url = args[0];
            if (!/^https?:\/\//i.test(url || "")) return usage(sock, from, msg, "facebook <video link>");
            try {
                const media = await cypherxDownload(url, "video");
                const result = media.result || {};
                await sock.sendMessage(from, {
                    video: media.buffer,
                    mimetype: "video/mp4",
                    caption: `📘 Facebook${result.title ? ` — ${clip(result.title, 150)}` : ""}`
                }, { quoted: msg });
            } catch (e) {
                console.log("facebook download failed:", e.message);
                await say(sock, from, msg, "❌ Facebook download failed. Make sure the video is public and try again.");
            }
        }
    },
    {
        name: "gitclone",
        async execute(sock, from, args, msg) {
            if (!args.length) return usage(sock, from, msg, "gitclone https://github.com/user/repo");
            try {
                const m = args[0].match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
                if (!m) throw new Error("bad link");
                const owner = m[1], repo = m[2].replace(/\.git$/, "");
                const info = (await axios.get(`https://api.github.com/repos/${owner}/${repo}`, { timeout: 20000 })).data;
                const zip = await getBuffer(`https://github.com/${owner}/${repo}/archive/refs/heads/${info.default_branch}.zip`);
                await sock.sendMessage(from, { document: zip, mimetype: "application/zip", fileName: `${repo}.zip`, caption: `📦 *${info.full_name}*\n⭐ ${info.stargazers_count}  🍴 ${info.forks_count}` }, { quoted: msg });
            } catch (e) { await say(sock, from, msg, "❌ Could not download that repository. Check the link."); }
        }
    }
];
