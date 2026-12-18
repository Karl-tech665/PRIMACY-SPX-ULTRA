const config = require("../config/config");
const { ask, generateImage } = require("../utils/ai");
const { textFrom, clip } = require("../utils/helpers");
const brain = require("../utils/primeBrain");

async function think(sock, from) { try { await sock.sendPresenceUpdate("composing", from); } catch (e) {} }

function simple(name, aliases, icon, instruction, usage) {
    return {
        name, aliases,
        async execute(sock, from, args, msg) {
            const text = textFrom(args, msg);
            if (!text) return sock.sendMessage(from, { text: `❌ Usage: ${config.PREFIX}${name} ${usage}\n(or reply to a message with ${config.PREFIX}${name})` }, { quoted: msg });
            await think(sock, from);
            try {
                const r = await ask(`${instruction}\n\n${text}`, { system: "You are a helpful assistant replying inside WhatsApp. Be concise." });
                await sock.sendMessage(from, { text: `${icon} ${clip(r.text)}` }, { quoted: msg });
            } catch (e) { await sock.sendMessage(from, { text: `❌ ${e.message}` }, { quoted: msg }); }
        }
    };
}

// Same key the chatbot uses, so .prime and the auto-reply share one memory per person.
const memKey = (from, extra = {}) => String(from).endsWith("@g.us") ? `${from}:${extra.sender || ""}` : from;

module.exports = [
    {
        name: "ai", aliases: ["gpt", "gemini", "chatgpt", "ask"],
        async execute(sock, from, args, msg) {
            const q = textFrom(args, msg);
            if (!q) return sock.sendMessage(from, { text: `❌ Usage: ${config.PREFIX}ai <question>\nExample: ${config.PREFIX}ai explain how rainbows form` }, { quoted: msg });
            await think(sock, from);
            try {
                const r = await ask(q, { system: "You are a helpful assistant replying inside WhatsApp. Keep answers clear and reasonably short. Use *bold* for emphasis, not markdown headings." });
                await sock.sendMessage(from, { text: `🤖 ${clip(r.text)}` }, { quoted: msg });
            } catch (e) { await sock.sendMessage(from, { text: `❌ ${e.message}` }, { quoted: msg }); }
        }
    },

    {
        name: "prime", aliases: ["void"],
        category: "ai",
        description: "Prime, the built-in AI. Knows every command of this bot and can also chat, write, code and answer anything",
        async execute(sock, from, args, msg, extra = {}) {
            const q = textFrom(args, msg);
            if (!q) return sock.sendMessage(from, { text: `🔱 *Prime* here! I'm the AI built into this bot. I know its commands and I can also chat, write, code and answer anything.\nTry:\n${config.PREFIX}prime what can you do?\n${config.PREFIX}prime how do I change the bot mode?\n${config.PREFIX}prime write a short poem about Nairobi\n\nUse ${config.PREFIX}clearchat to make me forget.` }, { quoted: msg });
            await think(sock, from);
            try {
                const text = await brain.reply(memKey(from, extra), q);
                await sock.sendMessage(from, { text: `🔱 ${clip(text)}` }, { quoted: msg });
            } catch (e) { await sock.sendMessage(from, { text: `❌ ${e.message}` }, { quoted: msg }); }
        }
    },

    {
        name: "clearchat", aliases: ["resetai", "forget"],
        category: "ai",
        description: "Make Prime forget the conversation in this chat",
        async execute(sock, from, args, msg, extra = {}) {
            brain.forget(memKey(from, extra));
            await sock.sendMessage(from, { text: "🧹 Done. Prime has forgotten this conversation." }, { quoted: msg });
        }
    },

    {
        name: "imagine", aliases: ["draw", "aiimg"],
        async execute(sock, from, args, msg) {
            const prompt = textFrom(args, msg);
            if (!prompt) return sock.sendMessage(from, { text: `❌ Usage: ${config.PREFIX}imagine <describe the picture>\nExample: ${config.PREFIX}imagine a lion wearing a crown, cartoon style` }, { quoted: msg });
            await sock.sendMessage(from, { text: "🎨 Creating your image, this can take up to a minute..." }, { quoted: msg });
            try {
                const buf = await generateImage(prompt);
                await sock.sendMessage(from, { image: buf, caption: `🎨 *${clip(prompt, 200)}*` }, { quoted: msg });
            } catch (e) { await sock.sendMessage(from, { text: "❌ The free image service is very busy right now. Please try again in a minute or two." }, { quoted: msg }); }
        }
    },

    simple("summarize", ["tldr"], "📝", "Summarize the following text in a few short bullet points:", "<text>"),
    simple("grammar", ["fix", "correct"], "✍️", "Correct the grammar and spelling of the following text. Reply with only the corrected text:", "<text>"),
    simple("rephrase", ["paraphrase"], "🔁", "Rephrase the following text so it sounds natural and clear. Reply with only the new text:", "<text>"),
    simple("explain", ["eli5"], "💡", "Explain the following in simple words anyone can understand:", "<topic>"),
    simple("code", ["coder", "program"], "💻", "Write clean, working code for the following request, then explain it briefly:", "<what to build>")
];
