
"use strict";

const yts = require("yt-search");
const axios = require("axios");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pipeline } = require("stream/promises");
const APIs = require("../../utils/api");

function isYouTubeUrl(value) {
    try {
        const parsed = new URL(value);
        const host = parsed.hostname.toLowerCase()
            .replace(/^www\./, "")
            .replace(/^m\./, "");

        if (host === "youtu.be") {
            return Boolean(parsed.pathname.split("/").filter(Boolean)[0]);
        }

        if (host !== "youtube.com" && host !== "music.youtube.com") {
            return false;
        }

        return Boolean(
            parsed.searchParams.get("v") ||
            /^\/(shorts|embed|live)\/[^/]+/.test(parsed.pathname)
        );
    } catch {
        return false;
    }
}

function safeFileName(value) {
    const cleaned = String(value || "video")
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 100);

    return `${cleaned || "video"}.mp4`;
}

async function downloadToTempFile(downloadUrl) {
    const tempDir = await fs.promises.mkdtemp(
        path.join(os.tmpdir(), "primacy-video-")
    );

    const filePath = path.join(tempDir, "video.mp4");

    try {
        const response = await axios.get(downloadUrl, {
            responseType: "stream",
            timeout: 600000,
            maxRedirects: 5,
            maxContentLength: Infinity,
            maxBodyLength: Infinity
        });

        await pipeline(
            response.data,
            fs.createWriteStream(filePath)
        );

        const stat = await fs.promises.stat(filePath);

        if (!stat.isFile() || stat.size === 0) {
            throw new Error("The downloaded video file is empty.");
        }

        return { tempDir, filePath };
    } catch (error) {
        await fs.promises.rm(tempDir, {
            recursive: true,
            force: true
        }).catch(() => {});

        throw error;
    }
}

module.exports = {
    name: "ytvideo",
    aliases: ["ytv", "ytmp4", "ytvid", "video"],
    category: "media",
    description: "Download a YouTube video and send both playable video and MP4 document",
    usage: ".video <video name or YouTube URL>",

    async execute(sock, msg, args, extra = {}) {
        const chatId = extra.from || msg?.key?.remoteJid;

        if (!chatId) return;

        const searchQuery = Array.isArray(args)
            ? args.join(" ").trim()
            : "";

        if (!searchQuery) {
            return extra.reply
                ? extra.reply(
                    "🎬 Please provide a video name or YouTube URL.\nExample: .video Faozia Unethical"
                )
                : sock.sendMessage(
                    chatId,
                    { text: "🎬 Please provide a video name or YouTube URL." },
                    { quoted: msg }
                );
        }

        let tempDir;

        try {
            await sock.sendMessage(chatId, {
                react: {
                    text: "🎬",
                    key: msg.key
                }
            });

            let videoUrl = searchQuery;
            let videoTitle = searchQuery;

            if (/^https?:\/\//i.test(searchQuery)) {
                if (!isYouTubeUrl(searchQuery)) {
                    return await sock.sendMessage(chatId, {
                        text: "❌ Please provide a valid YouTube video URL."
                    }, { quoted: msg });
                }

                try {
                    const match = searchQuery.match(
                        /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([a-zA-Z0-9_-]{11})/
                    );

                    if (match?.[1]) {
                        const result = await yts({
                            videoId: match[1]
                        });

                        if (result?.title) {
                            videoTitle = result.title;
                        }
                    }
                } catch {
                    // The download API can still resolve the supplied URL.
                }
            } else {
                const result = await yts(searchQuery);

                if (!result?.videos?.length) {
                    return await sock.sendMessage(chatId, {
                        text: "❌ No videos found for that search."
                    }, { quoted: msg });
                }

                videoUrl = result.videos[0].url;
                videoTitle = result.videos[0].title || videoTitle;
            }

            if (!isYouTubeUrl(videoUrl)) {
                return await sock.sendMessage(chatId, {
                    text: "❌ This is not a valid YouTube video link."
                }, { quoted: msg });
            }

            const videoData =
                await APIs.getEliteProTechVideoByUrl(videoUrl);

            if (!videoData?.download) {
                throw new Error(
                    "The video service did not return a download link."
                );
            }

            const finalTitle =
                videoData.title || videoTitle || "YouTube Video";

            const fileName = safeFileName(finalTitle);

            const downloaded =
                await downloadToTempFile(videoData.download);

            tempDir = downloaded.tempDir;
            const filePath = downloaded.filePath;

            // 1. Send the playable video.
            await sock.sendMessage(chatId, {
                video: {
                    url: filePath
                },
                mimetype: "video/mp4",
                fileName,
                caption: `🎬 ${finalTitle}`
            }, {
                quoted: msg
            });

            // 2. Send the original MP4 as a downloadable document.
            await sock.sendMessage(chatId, {
                document: {
                    url: filePath
                },
                mimetype: "video/mp4",
                fileName,
                caption: `📁 ${fileName}`
            }, {
                quoted: msg
            });

            await sock.sendMessage(chatId, {
                react: {
                    text: "✅",
                    key: msg.key
                }
            });

        } catch (error) {
            console.error(
                "[VIDEO] Command Error:",
                error?.stack || error
            );

            await sock.sendMessage(chatId, {
                text: `❌ Video download/send failed: ${
                    error?.message || "Unknown error"
                }`
            }, {
                quoted: msg
            }).catch(() => {});

            await sock.sendMessage(chatId, {
                react: {
                    text: "❌",
                    key: msg.key
                }
            }).catch(() => {});

        } finally {
            if (tempDir) {
                await fs.promises.rm(tempDir, {
                    recursive: true,
                    force: true
                }).catch(error => {
                    console.error(
                        "[VIDEO] Temporary file cleanup failed:",
                        error.message
                    );
                });
            }
        }
    }
};
