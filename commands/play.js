"use strict";

/*
 * .play / .song <song name or YouTube link>
 *
 * Sends, in this order:
 *   1. an info card with the thumbnail
 *   2. the song as a playable audio message
 *   3. the same song as an MP3 file (document) so it can be saved and shared
 *
 * This file loads after media.js, so it replaces the old play command.
 */

const config = require("../config/config");
const { firstVideo, getYoutubeFile, ensureMp3, cleanName } = require("../utils/ytfetch");

const MAX_SECONDS = 20 * 60;

const say = (sock, from, msg, text) => sock.sendMessage(from, { text }, { quoted: msg });
const clip = (text, n) => {
    const s = String(text || "");
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
};

function card(v, status) {
    return [
        "╭━━〔 🎵 𝐍𝐎𝐖 𝐏𝐋𝐀𝐘𝐈𝐍𝐆 〕━━⬣",
        `┃ 🎧 *${clip(v.title, 90)}*`,
        v.author && v.author.name ? `┃ 👤 ${v.author.name}` : null,
        v.timestamp ? `┃ ⏱️ ${v.timestamp}` : null,
        v.views ? `┃ 👁️ ${Number(v.views).toLocaleString("en-US")} views` : null,
        v.ago ? `┃ 📅 ${v.ago}` : null,
        `┃ 🔗 ${v.url}`,
        "╰━━━━━━━━━━━━━━━━⬣",
        status ? `\n${status}` : null
    ].filter(Boolean).join("\n");
}

module.exports = {
    name: "play",
    aliases: ["song", "ytaudio", "ytmp3", "music", "yta", "audio"],
    category: "media",
    description: "Download a song from YouTube (audio + MP3 file)",

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX || ".";
        const query = (args || []).join(" ").trim();

        if (!query) {
            return say(sock, from, msg, `❌ Usage: ${prefix}play <song name or YouTube link>`);
        }

        let video;

        try {
            try { await sock.sendPresenceUpdate("recording", from); } catch (_) {}
            try { await sock.sendMessage(from, { react: { text: "🔎", key: msg.key } }); } catch (_) {}

            video = await firstVideo(query);
            if (!video) return say(sock, from, msg, "❌ No results found.");

            if (video.seconds && video.seconds > MAX_SECONDS) {
                return say(sock, from, msg, "❌ That track is longer than 20 minutes. Please pick a shorter one.");
            }

            const caption = card(video, "⏳ _Fetching your audio, please wait..._");

            if (video.thumbnail) {
                try {
                    await sock.sendMessage(from, { image: { url: video.thumbnail }, caption }, { quoted: msg });
                } catch (_) {
                    await sock.sendMessage(from, { text: caption }, { quoted: msg });
                }
            } else {
                await sock.sendMessage(from, { text: caption }, { quoted: msg });
            }

            const raw = await getYoutubeFile(video.url, "audio");
            const mp3 = await ensureMp3(raw);
            const name = cleanName(video.title, 80);

            // 1) playable audio message
            await sock.sendMessage(from, {
                audio: mp3,
                mimetype: "audio/mpeg",
                fileName: `${name}.mp3`,
                ptt: false
            }, { quoted: msg });

            // 2) the MP3 file itself
            await sock.sendMessage(from, {
                document: mp3,
                mimetype: "audio/mpeg",
                fileName: `${name}.mp3`,
                caption: `🎵 *${clip(video.title, 150)}*\n📥 MP3 file`
            }, { quoted: msg });

            try { await sock.sendMessage(from, { react: { text: "✅", key: msg.key } }); } catch (_) {}
        } catch (e) {
            console.log("play failed:", e.message);
            try { await sock.sendMessage(from, { react: { text: "❌", key: msg.key } }); } catch (_) {}

            const info = video && video.url
                ? `\n\n🎵 *${video.title}*${video.timestamp ? `\n⏱️ ${video.timestamp}` : ""}\n🔗 ${video.url}`
                : "";

            await say(sock, from, msg, `❌ I could not download that song right now. All download sources are busy or blocked.${info}\n\n_Try again in a minute, or open the link above to listen._`);
        }
    }
};
