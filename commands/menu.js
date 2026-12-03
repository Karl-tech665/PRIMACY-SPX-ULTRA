"use strict";

const fs = require("fs");
const path = require("path");

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { formatUptime, getRAMUsage, getSpeed, readImage } = require("../utils/helpers");

const FOOTER = "> Powered by ⚜️PRIME⚜️";

// Commands that are left out of the public menu (they still work if typed).
const HIDDEN = new Set(["hneko", "hwaifu", "milf", "loli", "shota"]);

/* SECTIONS (in the order they appear in the menu) */

const SECTIONS = [
    ["MAIN", "🏠", "MAIN"],
    ["DOWNLOADER", "📥", "DOWNLOADER"],
    ["AI", "🤖", "AI"],
    ["GROUP", "👥", "GROUP"],
    ["PROTECTION", "🛡️", "PROTECTION"],
    ["OWNER", "👑", "OWNER"],
    ["TOOLS", "🛠️", "TOOLS"],
    ["CONVERT", "🔄", "CONVERTER"],
    ["TEXTMAKER", "🎨", "LOGO & TEXT"],
    ["ANIME", "🌸", "ANIME"],
    ["REACTIONS", "💞", "REACTIONS"],
    ["FUN", "🎭", "FUN"],
    ["MOVIES", "🎬", "MOVIES"],
    ["SPORTS", "⚽", "SPORTS"],
    ["RELIGION", "📖", "RELIGION"],
    ["OTHER", "📦", "OTHER"]
];

const SECTION_ICON = Object.fromEntries(SECTIONS.map(s => [s[0], s[1]]));
const SECTION_TITLE = Object.fromEntries(SECTIONS.map(s => [s[0], s[2]]));

/* WHICH SECTION EACH COMMAND BELONGS TO */

// Files inside the "commands" folder.
const ROOT_FILE_SECTION = {
    admin: "OWNER",
    ai: "AI",
    anime: "REACTIONS",
    converter: "CONVERT",
    core: "MAIN",
    fun: "FUN",
    general: "TOOLS",
    group: "GROUP",
    media: "DOWNLOADER",
    menu: "MAIN",
    repo: "MAIN",
    tools: "TOOLS",
    vv: "OWNER"
};

// Folders inside the "extra-commands" folder.
const EXTRA_DIR_SECTION = {
    admin: "GROUP",
    ai: "AI",
    anime: "ANIME",
    convert: "CONVERT",
    ephoto360: "TEXTMAKER",
    fun: "FUN",
    general: "TOOLS",
    media: "DOWNLOADER",
    movies: "MOVIES",
    owner: "OWNER",
    reaction: "REACTIONS",
    religeon: "RELIGION",
    religion: "RELIGION",
    sports: "SPORTS",
    textmaker: "TEXTMAKER",
    tools: "TOOLS",
    utility: "TOOLS"
};

// Individual commands that belong somewhere other than their folder default.
const NAME_SECTION = {
    // main
    owner: "MAIN", alive: "MAIN", ping: "MAIN", uptime: "MAIN", time: "MAIN",
    botinfo: "MAIN", botstatus: "MAIN", list: "MAIN", pair: "MAIN", proxy: "MAIN",
    // group
    groupstats: "GROUP", myactivity: "GROUP", groupinfo: "GROUP",
    // owner
    getsettings: "OWNER", delpp: "OWNER", setprofile: "OWNER", antibug: "OWNER",
    // downloader
    lyrics: "DOWNLOADER", mediafire: "DOWNLOADER", gitclone: "DOWNLOADER",
    // ai
    chatbot: "AI", llama: "AI",
    // anime (the picture commands in commands/anime.js)
    waifu: "ANIME", neko: "ANIME", shinobu: "ANIME", megumin: "ANIME", awoo: "ANIME",
    // protection that lives in commands/admin.js
    promote: "GROUP", demote: "GROUP", kick: "GROUP", getpp: "TOOLS"
};

const PROTECTION_NAMES = new Set([
    "antilink", "antispam", "antitag", "antiviewonce", "antisticker", "antigif",
    "antiimage", "antiaudio", "anticontact", "antibadword"
]);

let sourceMap = null;

function readModule(file) {
    try {
        const exported = require(file);
        return Array.isArray(exported) ? exported : [exported];
    } catch (error) {
        return [];
    }
}

function walk(dir) {
    let files = [];
    if (!fs.existsSync(dir)) return files;

    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) files = files.concat(walk(full));
        else if (item.isFile() && item.name.endsWith(".js") && !item.name.startsWith("_")) files.push(full);
    }

    return files;
}

// Works out which file or folder every command came from (built once).
function buildSourceMap() {
    const map = new Map();
    const rootDir = path.join(__dirname);
    const extraDir = path.join(__dirname, "..", "extra-commands");

    for (const file of walk(rootDir)) {
        const base = path.basename(file, ".js");
        for (const cmd of readModule(file)) {
            const name = String(cmd?.name || "").toLowerCase();
            if (name && !map.has(name)) map.set(name, { type: "root", place: base });
        }
    }

    for (const file of walk(extraDir)) {
        const folder = path.relative(extraDir, file).split(path.sep)[0];
        for (const cmd of readModule(file)) {
            const name = String(cmd?.name || "").toLowerCase();
            if (name && !map.has(name)) map.set(name, { type: "extra", place: folder });
        }
    }

    return map;
}

function sectionOf(cmd) {
    const name = String(cmd.name || "").toLowerCase();

    if (PROTECTION_NAMES.has(name)) return "PROTECTION";
    if (name.startsWith("anti") && !NAME_SECTION[name]) return "PROTECTION";
    if (NAME_SECTION[name]) return NAME_SECTION[name];

    if (!sourceMap) sourceMap = buildSourceMap();

    const source = sourceMap.get(name);

    if (source) {
        const table = source.type === "root" ? ROOT_FILE_SECTION : EXTRA_DIR_SECTION;
        if (table[source.place]) return table[source.place];
    }

    return "OTHER";
}

function groupCommands(registry) {
    const groups = new Map();
    const seen = new Set();
    const unique = registry && registry.values ? [...new Set(registry.values())] : [];

    for (const cmd of unique) {
        const name = String(cmd?.name || "").toLowerCase();

        if (!name || cmd.hidden || HIDDEN.has(name) || seen.has(name)) continue;
        seen.add(name);

        const section = sectionOf(cmd);
        if (!groups.has(section)) groups.set(section, []);
        groups.get(section).push(name);
    }

    for (const names of groups.values()) names.sort();

    const order = SECTIONS.map(s => s[0]).filter(key => groups.has(key));

    return { groups, order };
}

function sectionBlock(key, names, prefix) {
    const icon = SECTION_ICON[key] || "📦";
    const title = SECTION_TITLE[key] || key;

    return [
        `╭━━〔 ${icon} *${title}* 〕━━ ${names.length}`,
        ...names.map(name => `┃ ✦ ${prefix}${name}`),
        "╰━━━━━━━━━━━━━━⬣"
    ].join("\n");
}

function platformName() {
    if (process.env.RENDER) return "Render";
    if (process.env.DYNO) return "Heroku";
    if (process.env.RAILWAY_ENVIRONMENT) return "Railway";
    if (process.env.KOYEB_APP_NAME) return "Koyeb";
    return process.platform === "linux" ? "Linux" : process.platform;
}

async function speedMs(msg) {
    const t = msg?.messageTimestamp;
    const seconds = t && typeof t === "object" && t.toNumber ? t.toNumber() : Number(t);
    const ms = Date.now() - seconds * 1000;
    if (ms >= 0 && ms < 60000) return Math.round(ms);
    return parseInt(await getSpeed(), 10) || 0;
}

// Splits a long menu into WhatsApp-friendly messages without cutting a section in half.
function chunkBlocks(blocks, limit = 9000) {
    const chunks = [];
    let current = "";

    for (const block of blocks) {
        if (current && current.length + block.length + 2 > limit) {
            chunks.push(current);
            current = "";
        }
        current += (current ? "\n\n" : "") + block;
    }

    if (current) chunks.push(current);

    return chunks;
}

function findSection(ask, order) {
    const wanted = ask.toUpperCase();

    return (
        order.find(key => key === wanted) ||
        order.find(key => (SECTION_TITLE[key] || "").toUpperCase().replace(/[^A-Z]/g, "") === wanted.replace(/[^A-Z]/g, "")) ||
        order.find(key => key.startsWith(wanted)) ||
        null
    );
}

module.exports = {
    name: "menu",
    aliases: ["help", "cmds", "commands", "allmenu"],

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX;
        const { groups, order } = groupCommands(extra.commands);
        const total = [...groups.values()].reduce((n, names) => n + names.length, 0);

        const ask = (args[0] || "").trim();

        // .menu list  -> just the section names
        if (ask.toLowerCase() === "list") {
            const lines = order.map(key => `┃ ${SECTION_ICON[key]} ${prefix}menu ${key.toLowerCase()}  ➜ ${groups.get(key).length}`);

            return sock.sendMessage(from, {
                text: `╭━━〔 📚 *MENU SECTIONS* 〕━━⬣\n${lines.join("\n")}\n╰━━━━━━━━━━━━━━⬣\n\n${FOOTER}`
            }, { quoted: msg });
        }

        // .menu ai  -> one section only
        if (ask) {
            const key = findSection(ask, order);

            if (!key) {
                return sock.sendMessage(from, {
                    text: `❌ No section called *${ask}*.\nType *${prefix}menu list* to see them all.\n\n${FOOTER}`
                }, { quoted: msg });
            }

            return sock.sendMessage(from, {
                text: `${sectionBlock(key, groups.get(key), prefix)}\n\n${FOOTER}`
            }, { quoted: msg });
        }

        /* FULL MENU */

        const mode = String(settingsStore.get(`${extra.sessionOwner}_mode`, config.MODE));
        const ram = getRAMUsage();
        const filled = Math.min(10, Math.round(ram.percent / 10));
        const bar = "█".repeat(filled) + "░".repeat(10 - filled);
        const who = extra.pushName || msg?.pushName || "there";

        const header = [
            `╭━━━〔 ⚜️ ${config.BOT_NAME} ⚜️ 〕━━━⬣`,
            `┃ 👋 Hello, *${who}*`,
            `┃`,
            `┃ ✦ Prefix   : [ ${prefix} ]`,
            `┃ ✦ Owner    : ${config.OWNER_NAME}`,
            `┃ ✦ Mode     : ${mode.charAt(0).toUpperCase() + mode.slice(1).toLowerCase()}`,
            `┃ ✦ Platform : ${platformName()}`,
            `┃ ✦ Speed    : ${await speedMs(msg)} ms`,
            `┃ ✦ Uptime   : ${formatUptime()}`,
            `┃ ✦ Version  : v${config.VERSION}`,
            `┃ ✦ RAM      : [${bar}] ${ram.percent}%`,
            `┃ ✦ Commands : ${total}`,
            `╰━━━━━━━━━━━━━━━━━━━⬣`,
            ``,
            `_Tip: ${prefix}menu <section> shows one section, ${prefix}menu list shows them all._`,
            ``,
            FOOTER
        ].join("\n");

        const blocks = order.map(key => sectionBlock(key, groups.get(key), prefix));
        const chunks = chunkBlocks(blocks);

        // 1) The info card (with the menu picture if there is one)
        const img = readImage(config.MENU_IMAGE);
        let sentCard = false;

        if (img && Buffer.isBuffer(img) && (process.env.MENU_STYLE || "image").toLowerCase() !== "text") {
            try {
                await sock.sendMessage(from, { image: img, caption: header }, { quoted: msg });
                sentCard = true;
            } catch (error) {
                console.log("Menu image failed:", error.message);
            }
        }

        if (!sentCard) {
            await sock.sendMessage(from, { text: header }, { quoted: msg });
        }

        // 2) The full command list
        for (let i = 0; i < chunks.length; i++) {
            const last = i === chunks.length - 1;
            await sock.sendMessage(from, {
                text: chunks[i] + (last ? `\n\n${FOOTER}` : "")
            });
        }
    }
};
