
"use strict";

const config = require("../config/config");
const { getBuffer } = require("../utils/net");
const { box, jidNum, textFrom } = require("../utils/helpers");

const say = (sock, from, msg, text, extra = {}) =>
    sock.sendMessage(from, { text, ...extra }, { quoted: msg });

function splitForSpeech(text, size = 180) {
    const parts = [];
    let current = "";

    for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
        if (word.length > size) {
            if (current) {
                parts.push(current);
                current = "";
            }

            for (let i = 0; i < word.length; i += size) {
                parts.push(word.slice(i, i + size));
            }
        } else if ((current + " " + word).trim().length > size) {
            if (current) parts.push(current);
            current = word;
        } else {
            current = (current + " " + word).trim();
        }
    }

    if (current) parts.push(current);
    return parts;
}

module.exports = [
    {
        name: "say",
        aliases: ["voice"],

        async execute(sock, from, args, msg) {
            const words = [...args];
            let lang = "en";

            if (
                words.length > 1 &&
                /^[a-z]{2}(-[a-z]{2})?$/i.test(words[0])
            ) {
                lang = words.shift().toLowerCase();
            }

            const text = words.join(" ") || textFrom([], msg);

            if (!text) {
                return say(
                    sock,
                    from,
                    msg,
                    `🗣️ *Text to speech*\n\n${config.PREFIX}say hello everyone\n${config.PREFIX}say sw habari za asubuhi\n${config.PREFIX}say fr bonjour\n\nYou can also reply to a message with ${config.PREFIX}say.\n_Language codes: en, sw, fr, es, de, pt, ar, hi, it, ja, ko, zh..._`
                );
            }

            try {
                try {
                    await sock.sendPresenceUpdate("recording", from);
                } catch (_) {
                    // Presence updates are optional.
                }

                const pieces = splitForSpeech(text).slice(0, 5);
                const buffers = [];

                for (const piece of pieces) {
                    const url =
                        "https://translate.google.com/translate_tts" +
                        `?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}` +
                        `&q=${encodeURIComponent(piece)}`;

                    buffers.push(await getBuffer(url));
                }

                const audio = Buffer.concat(buffers);

                if (audio.length < 500) {
                    throw new Error("The speech service returned empty audio.");
                }

                await sock.sendMessage(
                    from,
                    { audio, mimetype: "audio/mpeg", ptt: false },
                    { quoted: msg }
                );
            } catch (error) {
                console.error("[SAY] Failed:", error.message);

                await say(
                    sock,
                    from,
                    msg,
                    "❌ I couldn't create the voice message right now. Check the language code (en, sw, fr...) or try again in a moment."
                );
            }
        }
    },
    {
        name: "id",
        aliases: ["jid"],

        async execute(sock, from, args, msg, extra = {}) {
            return say(
                sock,
                from,
                msg,
                box("IDS", [
                    `💬 *Chat:* ${from}`,
                    `👤 *You:* ${jidNum(extra.sender)}`,
                    extra.isGroup ? "👥 This is a group" : "👤 Private chat"
                ])
            );
        }
    }
];
