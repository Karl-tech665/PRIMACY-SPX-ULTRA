
"use strict";

const axios = require("axios");

const USER_AGENT =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";

const api = axios.create({
    timeout: 30000,
    headers: {
        "User-Agent": USER_AGENT
    }
});

const DOWNLOAD_HEADERS = {
    timeout: 60000,
    headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json, text/plain, */*"
    }
};

async function tryRequest(getter, attempts = 3) {
    let lastError;

    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            return await getter();
        } catch (error) {
            lastError = error;

            if (attempt < attempts) {
                await new Promise(resolve =>
                    setTimeout(resolve, 1000 * attempt)
                );
            }
        }
    }

    throw lastError;
}

const CYpherX_BASE = String(process.env.DAVE_API_URL || "https://media.cypherx.site").trim().replace(/\\/+$/, "");

async function cypherxDownload(url, type) {
    if (!/^https?:\\/\\//i.test(String(url || ""))) {
        throw new Error("A valid media URL is required");
    }

    const response = await axios.get(`${CYpherX_BASE}/download`, {
        params: type ? { url, type } : { url },
        timeout: 180000,
        headers: {
            "User-Agent": USER_AGENT,
            Accept: "application/json"
        }
    });

    const data = response.data;
    if (!data || typeof data !== "object" || data.success === false) {
        throw new Error(data?.message || "CypherX download failed");
    }

    const result = data.result || data.data || data;
    const downloadUrl = result.download_url || result.downloadUrl || result.url;

    if (!downloadUrl || !/^https?:\\/\\//i.test(downloadUrl)) {
        throw new Error("CypherX did not return a download URL");
    }

    return { response: data, result, downloadUrl };
}

async function resolveYoutubeUrl(query) {
    if (/^https?:\\/\\//i.test(String(query || ""))) return query;

    const yts = require("yt-search");
    const result = await yts(String(query || ""));
    const video = result?.videos?.[0];

    if (!video?.url) throw new Error("No matching YouTube video was found");
    return video.url;
}

const APIs = {
    generateImage: async prompt => {
        try {
            const response = await api.get(
                "https://api.siputzx.my.id/api/ai/stablediffusion",
                { params: { prompt } }
            );
            return response.data;
        } catch {
            throw new Error("Failed to generate image");
        }
    },

    chatAI: async text => {
        try {
            const response = await api.get(
                `https://api.shizo.top/ai/gpt?apikey=shizo&query=${encodeURIComponent(text)}`
            );

            if (response.data?.msg) {
                return { msg: response.data.msg };
            }

            return response.data;
        } catch {
            throw new Error("Failed to get AI response");
        }
    },

    translate: async (text, to = "en") => {
        try {
            const response = await api.get(
                "https://api.siputzx.my.id/api/tools/translate",
                { params: { text, to } }
            );

            const data = response.data;
            const translated =
                data?.data?.translatedText ||
                data?.translatedText ||
                data?.result ||
                data?.translation;

            if (!translated) {
                throw new Error("No translation returned");
            }

            return { translation: translated };
        } catch {
            throw new Error("Translation failed");
        }
    },

    wikiSearch: async query => {
        try {
            const response = await api.get(
                `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(query)}`
            );
            return response.data;
        } catch {
            throw new Error("Wikipedia search failed");
        }
    },

    shortenUrl: async url => {
        try {
            const response = await api.get(
                "https://tinyurl.com/api-create.php",
                { params: { url } }
            );
            return response.data;
        } catch {
            throw new Error("Failed to shorten URL");
        }
    },

    screenshotWebsite: async url => {
        try {
            const response = await axios.get(
                `https://eliteprotech-apis.zone.id/ssweb?url=${encodeURIComponent(url)}`,
                {
                    timeout: 30000,
                    responseType: "arraybuffer",
                    headers: { "User-Agent": USER_AGENT }
                }
            );

            if (response.headers["content-type"]?.includes("image")) {
                return Buffer.from(response.data);
            }

            try {
                const data = JSON.parse(
                    Buffer.from(response.data).toString()
                );

                return data.url || data.data?.url || data.image;
            } catch {
                return Buffer.from(response.data);
            }
        } catch {
            throw new Error("Failed to take screenshot");
        }
    },

    textToSpeech: async text => {
        try {
            const response = await axios.get(
                `https://www.laurine.site/api/tts/tts-nova?text=${encodeURIComponent(text)}`,
                {
                    timeout: 30000,
                    headers: { "User-Agent": USER_AGENT }
                }
            );

            const data = response.data;

            if (!data) {
                throw new Error("Empty response");
            }

            if (typeof data === "string" && data.startsWith("http")) {
                return data;
            }

            const source = data.data || data;

            if (source.URL) return source.URL;
            if (source.url) return source.url;

            if (source.MP3) {
                return `https://ttsmp3.com/created_mp3_ai/${source.MP3}`;
            }

            if (source.mp3) {
                return `https://ttsmp3.com/created_mp3_ai/${source.mp3}`;
            }

            throw new Error("Invalid API response structure");
        } catch (error) {
            throw new Error(`Failed to generate speech: ${error.message}`);
        }
    },

    getMeme: async () => {
        try {
            const response = await api.get("https://meme-api.com/gimme");
            return response.data;
        } catch {
            throw new Error("Failed to fetch meme");
        }
    },

    getQuote: async () => {
        try {
            const response = await api.get("https://zenquotes.io/api/random");
            const item = Array.isArray(response.data)
                ? response.data[0]
                : response.data;

            return {
                content: item.q,
                author: item.a
            };
        } catch {
            throw new Error("Failed to fetch quote");
        }
    },

    getJoke: async () => {
        try {
            const response = await api.get(
                "https://official-joke-api.appspot.com/random_joke"
            );
            return response.data;
        } catch {
            throw new Error("Failed to fetch joke");
        }
    },

    getWeather: async city => {
        try {
            const response = await api.get(
                "https://api.siputzx.my.id/api/tools/weather",
                { params: { city } }
            );
            return response.data;
        } catch {
            throw new Error("Failed to fetch weather");
        }
    },

    getIzumiDownloadByUrl: async youtubeUrl => {
        const media = await cypherxDownload(youtubeUrl, "audio");
        return {
            download: media.downloadUrl,
            thumbnail: media.result.thumbnail || media.result.metadata?.thumbnail,
            title: media.result.title || media.result.metadata?.title
        };
    },

    getIzumiDownloadByQuery: async query => {
        const youtubeUrl = await resolveYoutubeUrl(query);
        const media = await cypherxDownload(youtubeUrl, "audio");
        return {
            download: media.downloadUrl,
            title: media.result.title || media.result.metadata?.title || "YouTube audio",
            thumbnail: media.result.thumbnail || media.result.metadata?.thumbnail
        };
    },

    getEliteProTechDownloadByUrl: async youtubeUrl => {
        const media = await cypherxDownload(youtubeUrl, "audio");
        return {
            download: media.downloadUrl,
            title: media.result.title || media.result.metadata?.title || "YouTube audio"
        };
    },

    getEliteProTechVideoByUrl: async youtubeUrl => {
        const media = await cypherxDownload(youtubeUrl, "video");
        return {
            download: media.downloadUrl,
            title: media.result.title || media.result.metadata?.title || "YouTube video"
        };
    },

    igDownload: async url => {
        try {
            const media = await cypherxDownload(url);
            return {
                success: true,
                result: media.result,
                download_url: media.downloadUrl
            };
        } catch (error) {
            throw new Error(`Failed to download Instagram content: ${error.message}`);
        }
    },

    getTikTokDownload: async url => {
        try {
            const media = await cypherxDownload(url, "video");
            return {
                videoUrl: media.downloadUrl,
                title: media.result.title || media.result.metadata?.title || "TikTok Video"
            };
        } catch (error) {
            throw new Error(`TikTok download failed: ${error.message}`);
        }
    }
};

module.exports = APIs;
