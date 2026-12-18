"use strict";

const config = require("../config/config");
const dave = require("./dave");
const { ask } = require("./ai");
const { clip } = require("./helpers");

// Teach Prime anything about your bot here (deploy steps, links, rules, owner contact...).
// {p} becomes your command prefix. Keep it short: everything travels inside the Dave API link.
const BOT_GUIDE = [
    "Modes: public = everyone can use the bot, private = only the owner, group = everyone but only inside groups. The owner switches it with {p}mode.",
    "Chatbot (owner only): {p}chatbot gc on/off = auto-reply in this group, {p}chatbot pm on/off = auto-reply in private chats, {p}chatbot mention on/off = in a group, reply only when the bot is tagged or replied to.",
    "{p}clearchat or {p}chatbot clear makes Prime forget the conversation."
];

const STOP = new Set(["the", "and", "for", "how", "what", "can", "you", "your", "this", "that", "with", "does", "bot", "use", "command", "commands", "have", "are", "will", "from", "about", "please", "tell", "show"]);

const memory = new Map(); // chat key -> recent conversation

function allCommands() {
    try {
        const { commands } = require("./commandLoader");
        return [...new Set(commands.values())];
    } catch (e) { return []; }
}

const nameOf = (c) => {
    const n = Array.isArray(c.name) ? c.name[0] : (c.name || (Array.isArray(c.command) ? c.command[0] : c.command));
    return typeof n === "string" && n ? n : "";
};

function describe(c) {
    const name = nameOf(c);
    if (!name) return "";
    const tags = [];
    if (c.ownerOnly) tags.push("owner only");
    if (c.adminOnly) tags.push("group admins only");
    if (c.groupOnly) tags.push("groups only");
    if (c.botAdminNeeded) tags.push("bot must be admin");
    const aliases = (Array.isArray(c.aliases) ? c.aliases : []).filter(a => typeof a === "string" && a !== name).slice(0, 3);
    const info = String(c.description || c.desc || c.usage || "").replace(/\s+/g, " ").trim().slice(0, 80);
    return `${config.PREFIX}${name}` +
        (aliases.length ? ` (also ${aliases.join("/")})` : "") +
        (info ? `: ${info}` : "") +
        (tags.length ? ` [${tags.join(", ")}]` : "");
}

// The Dave API takes everything in the link, so the text is kept small:
// all command names (grouped by category) + full details only for the commands that match the question.
function buildSystem(question, casual) {
    const list = allCommands();
    const byCat = {};
    for (const c of list) {
        const n = nameOf(c);
        if (!n) continue;
        const cat = String(c.category || "general").toLowerCase();
        if (!byCat[cat]) byCat[cat] = [];
        byCat[cat].push(n);
    }
    const catLine = Object.keys(byCat).sort().map(k => `${k}: ${byCat[k].sort().join(", ")}`).join(" | ").slice(0, 1300);

    const words = [...new Set(String(question).toLowerCase().match(/[a-z0-9]{3,}/g) || [])].filter(w => !STOP.has(w));
    const matches = list.map(c => {
        const name = nameOf(c).toLowerCase();
        if (!name) return null;
        const aliases = (Array.isArray(c.aliases) ? c.aliases : []).map(a => String(a).toLowerCase());
        const desc = String(c.description || c.desc || c.usage || "").toLowerCase();
        let s = 0;
        for (const w of words) {
            if (name === w || aliases.includes(w)) s += 5;
            else if (name.includes(w) || aliases.some(a => a.includes(w))) s += 2;
            if (desc.includes(w)) s += 1;
        }
        return s > 0 ? { c, s } : null;
    }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 6);

    const guide = BOT_GUIDE.map(g => "- " + g.split("{p}").join(config.PREFIX)).join("\n").slice(0, 900);

    return (
        `You are Prime, the built-in AI of the WhatsApp bot "${config.BOT_NAME}" (version ${config.VERSION}). ` +
        `Owner: ${config.OWNER_NAME}. Command prefix: "${config.PREFIX}". ${config.PREFIX}menu shows the full menu.\n` +
        `BOT FACTS:\n${guide}\n` +
        `The bot has ${list.length} commands. By category - ${catLine}\n` +
        (matches.length ? `Details of the commands related to the question:\n${matches.map(m => describe(m.c)).join("\n")}\n` : "") +
        `RULES: For questions about this bot, use only the information above and never invent commands or features; if unsure, say so and point to ${config.PREFIX}menu. ` +
        `For anything else, act as a full, smart general AI: answer any question, write, code, translate, explain and chat naturally. ` +
        `Reply in the user's language. Keep it WhatsApp-friendly: *bold* sparingly, no markdown headings.` +
        (casual ? ` You are replying automatically inside a WhatsApp chat: answer like a friendly person, in 1-4 short sentences, no lists unless asked.` : ` Keep it short unless more detail is needed.`)
    );
}

// Dave routes first (no key needed), then the bot's own free AI.
const DAVE_ROUTES = [
    { path: "/ai/gpt", key: "prompt" },
    { path: "/ai/groq", key: "q" },
    { path: "/ai/openai", key: "prompt", extra: { model: "openai" } },
    { path: "/ai/llama", key: "prompt" }
];

async function generate(question, system, history) {
    const past = history.slice(-4).map(h => `${h.role === "user" ? "User" : "Prime"}: ${clip(h.text, 200)}`).join("\n");
    const prompt = (past ? `Conversation so far:\n${past}\n\n` : "") + `User: ${question}\nPrime:`;

    for (const r of DAVE_ROUTES) {
        try {
            const data = await dave.getJson(r.path, { [r.key]: prompt, system, ...(r.extra || {}) }, 45000);
            const text = String(dave.toText(dave.unwrap(data)) || "").replace(/^\s*(Prime|Assistant)\s*:\s*/i, "").trim();
            if (text) return text;
        } catch (e) { console.error(`[prime] Dave ${r.path} failed:`, e.message); }
    }
    const r = await ask(question, { system, history });
    return r.text;
}

// key = chat id (private) or "chat:sender" (groups). Returns Prime's answer.
async function reply(key, question, { casual = false } = {}) {
    const q = clip(String(question).trim(), 1500);
    const history = memory.get(key) || [];
    const text = await generate(q, buildSystem(q, casual), history);
    history.push({ role: "user", text: q }, { role: "model", text });
    memory.set(key, history.slice(-20));
    if (memory.size > 300) memory.delete(memory.keys().next().value);
    return text;
}

function forget(key) { memory.delete(key); }

module.exports = { reply, forget };
