"use strict";

const config = require("../../config/config");
const database = require("../../database");
const settingsStore = require("../../utils/settingsStore");
const brain = require("../../utils/primeBrain");

const RATE_MS = 3000; // one auto-reply per person every 3 seconds
const lastRequest = new Map();

const P = () => config.PREFIX || ".";
const idNumber = (id) => String(id || "").split(":")[0].split("@")[0];
const memKey = (from, sender, isGroup) => isGroup ? `${from}:${sender || ""}` : from;

// ─── Settings (saved in the bot's own database) ───
const getPrivate = () => Boolean(database.getBotSetting("privateChatbot"));
const setPrivate = (v) => database.setBotSetting("privateChatbot", Boolean(v));
const getGroupChatbot = (jid) => Boolean(database.getBotSetting(`groupChatbot:${jid}`));
const setGroupChatbot = (jid, v) => database.setBotSetting(`groupChatbot:${jid}`, Boolean(v));
const getGroupMention = (jid) => Boolean(database.getBotSetting(`groupMentionOnly:${jid}`));
const setGroupMention = (jid, v) => database.setBotSetting(`groupMentionOnly:${jid}`, Boolean(v));

const onOff = (v) => v ? "ON ✅" : "OFF ❌";

// ─── Reading the message ───
function unwrap(message) {
    if (!message) return {};
    return message.ephemeralMessage?.message ||
        message.viewOnceMessageV2?.message ||
        message.viewOnceMessage?.message ||
        message.documentWithCaptionMessage?.message ||
        message;
}

function extractText(msg) {
    const m = unwrap(msg?.message);
    return String(
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        m.documentMessage?.caption ||
        m.buttonsResponseMessage?.selectedDisplayText ||
        ""
    ).trim();
}

function botIds(sock) {
    return [idNumber(sock?.user?.id), idNumber(sock?.user?.lid)].filter(Boolean);
}

// True when the bot is @tagged, or when the message replies to one of the bot's messages.
function mentionsBot(sock, msg, text) {
    const ids = botIds(sock);
    if (!ids.length) return false;
    const m = unwrap(msg?.message);
    const holder = Object.values(m).find(v => v && typeof v === "object" && v.contextInfo);
    const ctx = holder?.contextInfo;
    if ((ctx?.mentionedJid || []).some(j => ids.includes(idNumber(j)))) return true;
    if (ctx?.participant && ids.includes(idNumber(ctx.participant))) return true;
    return ids.some(id => text.includes("@" + id));
}

// The bot's mode (public / private / group) is respected: nothing is answered in private mode,
// and group mode only answers inside groups.
function modeBlocks(sock, isGroup) {
    try {
        const phone = idNumber(sock?.user?.id);
        const mode = String(phone ? settingsStore.get(`${phone}_mode`, "public") : "public").toLowerCase();
        if (mode === "private" || mode === "pm") return true;
        if (mode === "group" && !isGroup) return true;
    } catch (e) {}
    return false;
}

// ─── Auto-reply (called by utils/vendorEvents.js for every normal message) ───
async function handleAutoReply(sock, msg, info = {}) {
    try {
        if (msg?.key?.fromMe) return;
        const from = info.from || msg?.key?.remoteJid || "";
        const isGroup = Boolean(info.isGroup);
        const sender = info.sender || msg?.key?.participant || from;
        if (!from) return;

        if (isGroup) {
            if (!getGroupChatbot(from) && !getGroupMention(from)) return;
        } else if (!getPrivate()) return;
        if (modeBlocks(sock, isGroup)) return;

        let text = extractText(msg);
        if (!text) return;
        if (isGroup && getGroupMention(from)) {
            if (!mentionsBot(sock, msg, text)) return;
        }
        for (const id of botIds(sock)) text = text.split("@" + id).join("");
        text = text.trim();
        if (!text) return;

        const now = Date.now();
        const rateKey = isGroup ? `${from}:${sender}` : from;
        if (now - (lastRequest.get(rateKey) || 0) < RATE_MS) return;
        lastRequest.set(rateKey, now);
        if (lastRequest.size > 1000) lastRequest.delete(lastRequest.keys().next().value);

        try { await sock.sendPresenceUpdate("composing", from); } catch (e) {}
        const answer = await brain.reply(memKey(from, sender, isGroup), text, { casual: true });
        if (answer) await sock.sendMessage(from, { text: answer }, { quoted: msg });
    } catch (e) {
        console.error("[CHATBOT] auto-reply error:", e.message);
    }
}

// ─── The .chatbot command ───
function buildStatus(from, isGroup) {
    const p = P();
    const lines = ["🤖 *CHATBOT STATUS*", "━━━━━━━━━━━━━━━━━━"];
    if (isGroup) {
        const full = getGroupChatbot(from);
        const mention = getGroupMention(from);
        lines.push("*Current Chat (Group)*");
        lines.push(`• Group Chat   : *${onOff(full)}*`);
        lines.push(`• Mention Mode : *${onOff(mention)}*\n`);
        lines.push("*Active Mode*", "• " + (mention ? "Mention Only" : full ? "Full Auto-Reply" : "None"));
    } else {
        lines.push("*Current Chat (Private)*");
        lines.push(`• Private Chat : *${onOff(getPrivate())}*\n`);
        lines.push("*Active Mode*", "• " + (getPrivate() ? "Private Chat" : "None"));
    }
    lines.push("━━━━━━━━━━━━━━━━━━", `Type ${p}chatbot help for the commands.`);
    return lines.join("\n");
}

function buildHelp() {
    const p = P();
    return [
        "🤖 *Chatbot Commands*",
        "━━━━━━━━━━━━━━━━━━",
        "*Available Commands*",
        `• ${p}chatbot gc on/off       — auto-reply in this group only`,
        `• ${p}chatbot pm on/off       — enable/disable private chat replies`,
        `• ${p}chatbot mention on/off  — reply only when @mentioned/replied to (this group)`,
        `• ${p}chatbot status          — view current settings`,
        `• ${p}chatbot clear           — clear the AI conversation history for this chat`,
        `• ${p}chatbot factoryreset    — ⚠️ reset ALL chatbot settings`
    ].join("\n");
}

module.exports = {
    name: "chatbot",
    aliases: ["cb", "bot"],
    category: "admin",
    description: "AI chatbot powered by Prime. Auto-replies in groups and private chats",
    usage: ".chatbot help | status | gc on/off | pm on/off | mention on/off | clear | factoryreset",

    async execute(sock, msg, args, extra) {
        const { from, isGroup, isOwner, reply, react } = extra;
        const p = P();
        const sub = String(args[0] || "").toLowerCase();
        const val = String(args[1] || "").toLowerCase();
        const valid = val === "on" || val === "off";
        const enabled = val === "on";

        if (!sub || sub === "help") return reply(buildHelp());
        if (sub === "status") return reply(buildStatus(from, isGroup));

        if (sub === "clear" || sub === "reset") {
            brain.forget(memKey(from, extra.sender, isGroup));
            await react("🗑️");
            return reply("🗑️ *Conversation history cleared.*\nThe bot will start fresh in this chat.");
        }

        if (!isOwner) return reply("❌ Only the bot owner can change chatbot settings.");

        if (sub === "gc") {
            if (!isGroup) return reply("❌ This command only works inside a group.");
            if (!valid) return reply(`❓ *Usage:*\n  ${p}chatbot gc on  — enable auto-reply in this group\n  ${p}chatbot gc off — disable auto-reply in this group`);
            setGroupChatbot(from, enabled);
            if (enabled) setGroupMention(from, false);
            await react(enabled ? "✅" : "❌");
            return reply(`👥 *Group Chat ${enabled ? "ON ✅" : "OFF ❌"}* (this group)\n\n${buildStatus(from, isGroup)}`);
        }

        if (sub === "pm" || sub === "chat" || sub === "dm") {
            if (!valid) return reply(`❓ *Usage:*\n  ${p}chatbot pm on  — enable in private chats\n  ${p}chatbot pm off — disable in private chats`);
            setPrivate(enabled);
            await react(enabled ? "✅" : "❌");
            return reply(`💬 *Private Chat ${enabled ? "ON ✅" : "OFF ❌"}*\n\n${buildStatus(from, isGroup)}`);
        }

        if (sub === "mention") {
            if (!isGroup) return reply("❌ Mention mode only applies inside a group.");
            if (!valid) return reply(`❓ *Usage:*\n  ${p}chatbot mention on  — reply only when @tagged or replied to\n  ${p}chatbot mention off — disable mention-only mode`);
            setGroupMention(from, enabled);
            if (enabled) setGroupChatbot(from, false);
            await react(enabled ? "✅" : "❌");
            return reply(`🏷️ *Mention Mode ${enabled ? "ON ✅" : "OFF ❌"}* (this group)\n` +
                (enabled ? "Bot will only reply when @mentioned or replied to. Group Chat Mode has been disabled." : `Mention mode disabled. Use *${p}chatbot gc on* to re-enable full auto-replies.`) +
                `\n\n${buildStatus(from, isGroup)}`);
        }

        if (sub === "factoryreset") {
            const patch = { privateChatbot: false };
            for (const key of Object.keys(database.getAllBotSettings())) {
                if (key.startsWith("groupChatbot:") || key.startsWith("groupMentionOnly:")) patch[key] = false;
            }
            database.updateBotSettings(patch);
            await react("⚠️");
            return reply("⚠️ *Factory Reset Complete*\n━━━━━━━━━━━━━━━━━━\n• All group configurations cleared\n• Private chat disabled\n• Mention modes cleared");
        }

        return reply(`❓ Unknown option: *${sub}*\n\nType *${p}chatbot help* to see available commands.`);
    },

    handleAutoReply
};
