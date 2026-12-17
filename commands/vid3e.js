"use strict";

/*
 * .vid3e <song name or YouTube link> [full|short]
 *
 * Builds a lyric video for a song:
 *   - dark purple background, song title + artist at the top
 *   - the lyrics, line by line, in time with the song (from lrclib.net)
 *   - a progress bar and the elapsed time at the bottom
 *   - a live status message that is edited while the video is being made
 *
 *   full   (default)  the whole song
 *   short             about 60 seconds from the middle of the song
 *
 * If no timed lyrics can be found, the video shows a title card for the song.
 */

const fs = require("fs");
const path = require("path");
const axios = require("axios");
const Jimp = require("jimp");
const ffmpeg = require("fluent-ffmpeg");

const config = require("../config/config");
const ffmpegPath = require("../utils/ffmpegPath");
const { getTempDir } = require("../utils/tempManager");
const { firstVideo, getYoutubeFile, cleanName } = require("../utils/ytfetch");

ffmpeg.setFfmpegPath(ffmpegPath);

const WIDTH = 800;
const HEIGHT = 450;
const FPS = 10;
const MAX_FULL_SECONDS = 10 * 60;
const SHORT_SECONDS = 60;
const MAX_VIDEO_BYTES = 62 * 1024 * 1024;
const BAR_LENGTH = 13;

let busy = false;

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

const asciiOnly = text =>
    String(text || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^\x20-\x7E]/g, "")
        .replace(/\s+/g, " ")
        .trim();

const botName = () => String(config.BOT_NAME || "PRIMACY SPX").replace(/\s+/g, " ").trim();

function fmtClock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function bar(fraction) {
    const filled = Math.max(0, Math.min(BAR_LENGTH, Math.round(fraction * BAR_LENGTH)));
    return "▬".repeat(filled) + "▭".repeat(BAR_LENGTH - filled);
}

function timemarkToSeconds(mark) {
    const m = String(mark || "").match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

/* ------------------------------------------------------------------ */
/* title / artist                                                      */
/* ------------------------------------------------------------------ */

function stripNoise(text) {
    return String(text || "")
        .replace(/[\(\[][^\)\]]*(official|lyric|lyrics|video|audio|visuali[sz]er|hd|hq|4k|remaster|clean|explicit|karaoke|full)[^\)\]]*[\)\]]/gi, "")
        .replace(/\b(official\s*(music\s*)?(video|audio)|lyric\s*video|lyrics?|visuali[sz]er|full\s*song|hd|hq|4k)\b/gi, "")
        .replace(/\s+/g, " ")
        .replace(/[-–—|\s]+$/g, "")
        .trim();
}

function cleanChannel(name) {
    return String(name || "")
        .replace(/\s*-\s*topic$/i, "")
        .replace(/vevo$/i, "")
        .replace(/\s*official$/i, "")
        .trim();
}

function splitTitle(video) {
    const raw = stripNoise(video.title || "");
    const channel = cleanChannel(video.author && video.author.name);
    const dash = raw.match(/^(.+?)\s+[-–—]\s+(.+)$/);

    let artist = channel;
    let title = raw;

    if (dash) {
        artist = dash[1].trim();
        title = dash[2].trim();
    }

    title = title.replace(/\b(feat\.?|ft\.?)\s.+$/i, "").trim() || raw;

    return { title: title || "Unknown", artist: artist || "Unknown artist" };
}

/* ------------------------------------------------------------------ */
/* lyrics (lrclib.net, timed LRC)                                      */
/* ------------------------------------------------------------------ */

function parseLrc(lrc) {
    const lines = [];

    for (const line of String(lrc || "").split(/\r?\n/)) {
        const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
        if (!stamps.length) continue;

        const text = line.replace(/\[[^\]]*\]/g, "").trim();

        for (const m of stamps) {
            const fraction = m[3] ? Number("0." + m[3]) : 0;
            lines.push({ t: Number(m[1]) * 60 + Number(m[2]) + fraction, text });
        }
    }

    return lines.sort((a, b) => a.t - b.t);
}

async function searchLrclib(params) {
    const res = await axios.get("https://lrclib.net/api/search", {
        params,
        timeout: 12000,
        headers: { "User-Agent": "PRIMACY-SPX-Bot (https://github.com/)" }
    });

    return Array.isArray(res.data) ? res.data : [];
}

async function fetchLyrics(title, artist, seconds) {
    const attempts = [
        { track_name: title, artist_name: artist },
        { q: `${title} ${artist}` },
        { q: title }
    ];

    for (const params of attempts) {
        try {
            const found = (await searchLrclib(params)).filter(r => r && r.syncedLyrics);
            if (!found.length) continue;

            found.sort((a, b) =>
                Math.abs((a.duration || 0) - seconds) - Math.abs((b.duration || 0) - seconds));

            const best = found[0];

            if (seconds && best.duration && Math.abs(best.duration - seconds) > 12) continue;

            const lines = parseLrc(best.syncedLyrics);
            if (lines.length >= 4) return lines;
        } catch (e) {
            console.log("[vid3e] lyrics lookup failed:", e.message);
        }
    }

    return null;
}

/* ------------------------------------------------------------------ */
/* timeline                                                            */
/* ------------------------------------------------------------------ */

// A timeline is a list of { start, end, kind: "card" | "lyric", index }
function buildTimeline(lines, duration) {
    if (!lines) return [{ start: 0, end: duration, kind: "card" }];

    const timeline = [];

    if (lines[0].t > 0.6) {
        timeline.push({ start: 0, end: Math.min(lines[0].t, duration), kind: "card" });
    }

    for (let i = 0; i < lines.length; i++) {
        const start = Math.min(lines[i].t, duration);
        const end = Math.min(i + 1 < lines.length ? lines[i + 1].t : duration, duration);

        if (end - start < 0.05) continue;

        timeline.push({
            start,
            end,
            kind: lines[i].text ? "lyric" : "card",
            index: i
        });
    }

    return timeline;
}

function clipTimeline(timeline, from, to) {
    const out = [];

    for (const seg of timeline) {
        if (seg.end <= from || seg.start >= to) continue;
        out.push({ ...seg, start: Math.max(seg.start, from) - from, end: Math.min(seg.end, to) - from });
    }

    return out;
}

/* ------------------------------------------------------------------ */
/* frames                                                              */
/* ------------------------------------------------------------------ */

let fonts = null;

async function loadFonts() {
    if (fonts) return fonts;

    fonts = {
        w16: await Jimp.loadFont(Jimp.FONT_SANS_16_WHITE),
        w32: await Jimp.loadFont(Jimp.FONT_SANS_32_WHITE),
        w64: await Jimp.loadFont(Jimp.FONT_SANS_64_WHITE)
    };

    return fonts;
}

function makeBackground() {
    const data = Buffer.alloc(WIDTH * HEIGHT * 4);

    for (let y = 0; y < HEIGHT; y++) {
        const k = y / (HEIGHT - 1);
        const r = Math.round(10 + 24 * k);
        const g = Math.round(6 + 8 * k);
        const b = Math.round(22 + 40 * k);

        for (let x = 0; x < WIDTH; x++) {
            // soft glow in the middle of the picture
            const dx = (x - WIDTH / 2) / (WIDTH / 2);
            const dy = (y - HEIGHT / 2) / (HEIGHT / 2);
            const glow = Math.max(0, 1 - (dx * dx + dy * dy)) * 18;
            const i = (y * WIDTH + x) * 4;

            data[i] = Math.min(255, r + glow * 0.9);
            data[i + 1] = Math.min(255, g + glow * 0.3);
            data[i + 2] = Math.min(255, b + glow * 1.4);
            data[i + 3] = 255;
        }
    }

    return new Jimp({ data, width: WIDTH, height: HEIGHT });
}

function fillRect(image, x, y, w, h, r, g, b) {
    image.scan(x, y, w, h, function (px, py, idx) {
        this.bitmap.data[idx] = r;
        this.bitmap.data[idx + 1] = g;
        this.bitmap.data[idx + 2] = b;
        this.bitmap.data[idx + 3] = 255;
    });
}

function printCentered(image, font, text, y, maxWidth = WIDTH - 90) {
    const x = Math.round((WIDTH - maxWidth) / 2);

    image.print(
        font,
        x,
        y,
        { text, alignmentX: Jimp.HORIZONTAL_ALIGN_CENTER },
        maxWidth
    );
}

async function renderFrame(base, info, seg, lines, elapsedAt, totalDuration) {
    const f = await loadFonts();
    const frame = base.clone();
    const textWidth = WIDTH - 90;

    // header: title — artist
    printCentered(frame, f.w16, asciiOnly(`${info.title} - ${info.artist}`).slice(0, 80), 22, WIDTH - 60);

    if (seg.kind === "card" || !lines) {
        const title = asciiOnly(info.title) || "Now playing";
        const artist = asciiOnly(info.artist);
        const titleHeight = Jimp.measureTextHeight(f.w64, title, textWidth);
        const top = Math.round((HEIGHT - titleHeight) / 2) - 36;

        printCentered(frame, f.w64, title, top, textWidth);

        if (artist) {
            const layer = new Jimp(WIDTH, HEIGHT, 0x00000000);
            printCentered(layer, f.w32, artist, top + titleHeight + 18, textWidth);
            layer.opacity(0.6);
            frame.composite(layer, 0, 0);
        }
    } else {
        const current = asciiOnly(lines[seg.index].text) || "...";
        const prev = seg.index > 0 ? asciiOnly(lines[seg.index - 1].text) : "";
        const next = seg.index + 1 < lines.length ? asciiOnly(lines[seg.index + 1].text) : "";

        const gap = 26;
        const hCur = Jimp.measureTextHeight(f.w32, current, textWidth);
        const hPrev = prev ? Math.min(Jimp.measureTextHeight(f.w32, prev, textWidth), 80) : 0;
        const hNext = next ? Math.min(Jimp.measureTextHeight(f.w32, next, textWidth), 80) : 0;

        const total = hPrev + (prev ? gap : 0) + hCur + (next ? gap : 0) + hNext;
        let y = Math.max(54, Math.round((HEIGHT - total) / 2));

        const dim = new Jimp(WIDTH, HEIGHT, 0x00000000);

        if (prev) {
            printCentered(dim, f.w32, prev, y, textWidth);
            y += hPrev + gap;
        }

        printCentered(frame, f.w32, current, y, textWidth);
        y += hCur + gap;

        if (next) printCentered(dim, f.w32, next, y, textWidth);

        dim.opacity(0.32);
        frame.composite(dim, 0, 0);
    }

    // footer: bot name, time, progress bar
    const barX = 40;
    const barY = HEIGHT - 34;
    const barW = WIDTH - 80;
    const fraction = totalDuration ? Math.max(0, Math.min(1, elapsedAt / totalDuration)) : 0;

    fillRect(frame, barX, barY, barW, 6, 52, 30, 84);
    fillRect(frame, barX, barY, Math.max(2, Math.round(barW * fraction)), 6, 168, 85, 247);

    frame.print(f.w16, barX, barY - 26, asciiOnly(botName()).slice(0, 40));
    frame.print(
        f.w16,
        barX,
        barY - 26,
        { text: `${fmtClock(elapsedAt)} / ${fmtClock(totalDuration)}`, alignmentX: Jimp.HORIZONTAL_ALIGN_RIGHT },
        barW
    );

    frame.quality(82);

    return frame.getBufferAsync(Jimp.MIME_JPEG);
}

/* ------------------------------------------------------------------ */
/* encode                                                              */
/* ------------------------------------------------------------------ */

function encodeVideo({ listFile, audioFile, outFile, audioStart, length, onProgress }) {
    return new Promise((resolve, reject) => {
        const command = ffmpeg()
            .input(listFile)
            .inputOptions(["-f", "concat", "-safe", "0"]);

        const audioOptions = audioStart > 0 ? ["-ss", String(audioStart)] : [];

        command
            .input(audioFile)
            .inputOptions(audioOptions)
            .outputOptions([
                "-t", String(length),
                "-map", "0:v:0",
                "-map", "1:a:0",
                "-vf", `fps=${FPS},format=yuv420p`,
                "-c:v", "libx264",
                "-preset", "ultrafast",
                "-tune", "stillimage",
                "-crf", "30",
                "-c:a", "aac",
                "-b:a", "128k",
                "-shortest",
                "-movflags", "+faststart"
            ])
            .on("progress", p => onProgress && onProgress(timemarkToSeconds(p.timemark)))
            .on("error", (err, stdout, stderr) => {
                console.log("[vid3e] ffmpeg error:", err.message, String(stderr || "").slice(-400));
                reject(err);
            })
            .on("end", resolve)
            .save(outFile);
    });
}

// Writes the concat list. The last frame is repeated (ffmpeg's concat rule).
function writeConcatList(listFile, frames) {
    const rows = [];

    for (const { file, duration } of frames) {
        rows.push(`file '${file.replace(/'/g, "'\\''")}'`);
        rows.push(`duration ${Math.max(0.05, duration).toFixed(3)}`);
    }

    if (frames.length) {
        rows.push(`file '${frames[frames.length - 1].file.replace(/'/g, "'\\''")}'`);
    }

    fs.writeFileSync(listFile, rows.join("\n"));
}

/* ------------------------------------------------------------------ */
/* command                                                             */
/* ------------------------------------------------------------------ */

module.exports = {
    name: "vid3e",
    aliases: ["lyricvideo", "lyricvid"],
    category: "media",
    description: "Make a lyric video for a song (title card, timed lyrics, progress bar)",

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX || ".";
        const words = [...(args || [])];

        let mode = "full";
        const last = String(words[words.length - 1] || "").toLowerCase();

        if (["full", "short", "chorus"].includes(last)) {
            mode = last === "full" ? "full" : "short";
            words.pop();
        }

        const query = words.join(" ").trim();

        if (!query) {
            return sock.sendMessage(from, {
                text: `🎬 *VID3E - lyric video*\n\nUse:\n• ${prefix}vid3e <song name> — whole song\n• ${prefix}vid3e <song name> short — about 60 seconds\n\nExample: ${prefix}vid3e ordinary kidz bop`
            }, { quoted: msg });
        }

        if (busy) {
            return sock.sendMessage(from, {
                text: "⏳ I'm already making a video. Please try again in a minute."
            }, { quoted: msg });
        }

        busy = true;

        let statusKey = null;
        let workDir = null;
        let lastEdit = 0;

        const setStatus = async (head, line, fraction) => {
            const text = [head, line, bar(fraction)].filter(Boolean).join("\n");

            try {
                if (!statusKey) {
                    const sent = await sock.sendMessage(from, { text }, { quoted: msg });
                    statusKey = sent && sent.key;
                } else {
                    await sock.sendMessage(from, { text, edit: statusKey });
                }
            } catch (e) {
                console.log("[vid3e] status update failed:", e.message);
            }
        };

        try {
            try { await sock.sendMessage(from, { react: { text: "⏳", key: msg.key } }); } catch (_) {}

            /* 1. find the song */
            const video = await firstVideo(query);
            if (!video) {
                await sock.sendMessage(from, { text: "❌ No results found for that song." }, { quoted: msg });
                return;
            }

            const seconds = Number(video.seconds) || 0;

            if (mode === "full" && seconds > MAX_FULL_SECONDS) {
                await sock.sendMessage(from, {
                    text: `❌ That track is ${fmtClock(seconds)} long. Use *${prefix}vid3e ${query} short* for a 60 second clip.`
                }, { quoted: msg });
                return;
            }

            const info = splitTitle(video);
            const head = `🎵 *${info.title}* — ${info.artist} · ${seconds}s · ${mode === "full" ? "full" : "short"}`;

            await setStatus(head, "🔎 Finding lyrics...", 0.05);

            /* 2. lyrics + audio at the same time */
            const [lines, audioRaw] = await Promise.all([
                fetchLyrics(info.title, info.artist, seconds),
                (async () => {
                    await setStatus(head, "⬇️ Downloading the song...", 0.1);
                    return getYoutubeFile(video.url, "audio");
                })()
            ]);

            workDir = fs.mkdtempSync(path.join(getTempDir(), "vid3e_"));

            const audioFile = path.join(workDir, "audio.mp3");
            fs.writeFileSync(audioFile, audioRaw);

            const duration = seconds || 180;

            /* 3. choose what part of the song to use */
            let windowStart = 0;
            let windowEnd = duration;

            if (mode === "short") {
                const center = duration * 0.45;
                windowStart = Math.max(0, Math.min(center - SHORT_SECONDS / 2, duration - SHORT_SECONDS));

                if (lines) {
                    // start on the first lyric line at or after the chosen point
                    const nearest = lines.find(l => l.t >= windowStart);
                    if (nearest) windowStart = Math.max(0, nearest.t - 1);
                }

                windowEnd = Math.min(duration, windowStart + SHORT_SECONDS);
            }

            const length = windowEnd - windowStart;
            const timeline = clipTimeline(buildTimeline(lines, duration), windowStart, windowEnd);

            if (!timeline.length) timeline.push({ start: 0, end: length, kind: "card" });

            /* 4. draw the pictures */
            await setStatus(head, lines ? "🎨 Drawing the lyrics..." : "🎨 Drawing the title card (no timed lyrics found)...", 0.2);

            const base = makeBackground();
            const frames = [];

            for (let i = 0; i < timeline.length; i++) {
                const seg = timeline[i];
                const file = path.join(workDir, `f_${String(i).padStart(4, "0")}.jpg`);
                const elapsed = seg.start + windowStart;

                fs.writeFileSync(file, await renderFrame(base, info, seg, lines, elapsed, duration));
                frames.push({ file, duration: seg.end - seg.start });

                if (Date.now() - lastEdit > 5000) {
                    lastEdit = Date.now();
                    await setStatus(head, "🎨 Drawing the lyrics...", 0.2 + 0.3 * ((i + 1) / timeline.length));
                }
            }

            /* 5. make the video */
            const listFile = path.join(workDir, "frames.txt");
            const outFile = path.join(workDir, "video.mp4");

            writeConcatList(listFile, frames);

            await setStatus(head, "🎞️ Rendering the video...", 0.55);

            await encodeVideo({
                listFile,
                audioFile,
                outFile,
                audioStart: windowStart,
                length,
                onProgress: done => {
                    if (Date.now() - lastEdit < 5000) return;
                    lastEdit = Date.now();
                    const pct = Math.max(0, Math.min(1, done / length));
                    setStatus(head, `🎞️ Rendering the video... ${Math.round(pct * 100)}%`, 0.55 + 0.4 * pct);
                }
            });

            const size = fs.statSync(outFile).size;
            if (!size) throw new Error("the video came out empty");

            await setStatus(head, "✅ Done — video below", 1);

            /* 6. send it */
            const caption = `🎞️🎵 *${info.title}* — ${info.artist}\n⚜️ ${botName()}`;

            if (size > MAX_VIDEO_BYTES) {
                await sock.sendMessage(from, {
                    document: { url: outFile },
                    mimetype: "video/mp4",
                    fileName: `${cleanName(`${info.title} - ${info.artist}`, 80)}.mp4`,
                    caption
                }, { quoted: msg });
            } else {
                await sock.sendMessage(from, {
                    video: { url: outFile },
                    mimetype: "video/mp4",
                    caption
                }, { quoted: msg });
            }

            try { await sock.sendMessage(from, { react: { text: "✅", key: msg.key } }); } catch (_) {}
        } catch (e) {
            console.log("[vid3e] failed:", e.message);
            try { await sock.sendMessage(from, { react: { text: "❌", key: msg.key } }); } catch (_) {}

            await sock.sendMessage(from, {
                text: `❌ I could not make that video.\nReason: ${e.message || "unknown error"}\n\n_Try again in a minute, or use *${prefix}vid3e ${query} short*._`
            }, { quoted: msg });
        } finally {
            busy = false;

            if (workDir) {
                try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
            }
        }
    }
};
