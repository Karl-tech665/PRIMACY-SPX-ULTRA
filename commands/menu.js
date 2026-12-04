
"use strict";

const fs = require("fs");
const path = require("path");

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const {
    formatUptime,
    getRAMUsage,
    getSpeed,
    readImage
} = require("../utils/helpers");

const FOOTER = "> Powered by ⚜️PRIME⚜️";

const HIDDEN = new Set([
    "hneko",
    "hwaifu",
    "milf",
    "loli",
    "shota"
]);

// Menu categories, in display order.
const SECTIONS = [
    ["PROXY", "🌐", "PROXY"],
    ["BAILEYS", "📦", "BAILEYS"],
    ["BANCHECK", "🔎", "BANCHECK"],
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

const SECTION_ICON = Object.fromEntries(
    SECTIONS.map(section => [section[0], section[1]])
);

const SECTION_TITLE = Object.fromEntries(
    SECTIONS.map(section => [section[0], section[2]])
);

const ROOT_FILE_SECTION = {
    admin: "OWNER",
    ai: "AI",
    anime: "REACTIONS",
    baileys: "BAILEYS",
    bancheck: "BANCHECK",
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

const NAME_SECTION = {
    // Dedicated categories
    proxy: "PROXY",
    baileys: "BAILEYS",
    baileysinfo: "BAILEYS",
    libraryinfo: "BAILEYS",
    bancheck: "BANCHECK",
    checkban: "BANCHECK",
    whatsappban: "BANCHECK",

    // Main
    owner: "MAIN",
    alive: "MAIN",
    ping: "MAIN",
    uptime: "MAIN",
    time: "MAIN",
    botinfo: "MAIN",
    botstatus: "MAIN",
    list: "MAIN",
    pair: "MAIN",

    // Group
    groupstats: "GROUP",
    myactivity: "GROUP",
    groupinfo: "GROUP",

    // Owner
    getsettings: "OWNER",
    delpp: "OWNER",
    setprofile: "OWNER",
    antibug: "OWNER",

    // Downloader
    lyrics: "DOWNLOADER",
    mediafire: "DOWNLOADER",
    gitclone: "DOWNLOADER",

    // AI
    chatbot: "AI",
    llama: "AI",

    // Anime
    waifu: "ANIME",
    neko: "ANIME",
    shinobu: "ANIME",
    megumin: "ANIME",
    awoo: "ANIME",

    // Group administration
    promote: "GROUP",
    demote: "GROUP",
    kick: "GROUP",

    // Tools
    getpp: "TOOLS"
};

const PROTECTION_NAMES = new Set([
    "antilink",
    "antispam",
    "antitag",
    "antiviewonce",
    "antisticker",
    "antigif",
    "antiimage",
    "antiaudio",
    "anticontact",
    "antibadword"
]);

let sourceMap = null;

function readModule(file) {
    try {
        const exported = require(file);
        return Array.isArray(exported) ? exported : [exported];
    } catch {
        return [];
    }
}

function walk(dir) {
    let files = [];

    if (!fs.existsSync(dir)) return files;

    for (const item of fs.readdirSync(dir, {
        withFileTypes: true
    })) {
        const full = path.join(dir, item.name);

        if (item.isDirectory()) {
            files = files.concat(walk(full));
        } else if (
            item.isFile() &&
            item.name.endsWith(".js") &&
            !item.name.startsWith("_")
        ) {
            files.push(full);
        }
    }

    return files;
}

function buildSourceMap() {
    const map = new Map();

    const rootDir = __dirname;
    const extraDir = path.join(__dirname, "..", "extra-commands");

    for (const file of walk(rootDir)) {
        const base = path.basename(file, ".js");

        for (const cmd of readModule(file)) {
            const name = String(cmd?.name || "").toLowerCase();

            if (name && !map.has(name)) {
                map.set(name, {
                    type: "root",
                    place: base
                });
            }
        }
    }

    for (const file of walk(extraDir)) {
        const folder = path.relative(extraDir, file).split(path.sep)[0];

        for (const cmd of readModule(file)) {
            const name = String(cmd?.name || "").toLowerCase();

            if (name && !map.has(name)) {
                map.set(name, {
                    type: "extra",
                    place: folder
                });
            }
        }
    }

    return map;
}

function sectionOf(cmd) {
    const name = String(cmd.name || "").toLowerCase();

    if (PROTECTION_NAMES.has(name)) return "PROTECTION";

    if (name.startsWith("anti") && !NAME_SECTION[name]) {
        return "PROTECTION";
    }

    if (NAME_SECTION[name]) return NAME_SECTION[name];

    if (!sourceMap) {
        sourceMap = buildSourceMap();
    }

    const source = sourceMap.get(name);

    if (source) {
        const table = source.type === "root"
            ? ROOT_FILE_SECTION
            : EXTRA_DIR_SECTION;

        if (table[source.place]) {
            return table[source.place];
        }
    }

    return "OTHER";
}

function groupCommands(registry) {
    const groups = new Map();
    const seen = new Set();

    const unique = registry && registry.values
        ? [...new Set(registry.values())]
        : [];

    for (const cmd of unique) {
        const name = String(cmd?.name || "").toLowerCase();

        if (
            !name ||
            cmd.hidden ||
            HIDDEN.has(name) ||
            seen.has(name)
        ) {
            continue;
        }

        seen.add(name);

        const section = sectionOf(cmd);

        if (!groups.has(section)) {
            groups.set(section, []);
        }

        groups.get(section).push(name);
    }

    for (const names of groups.values()) {
        names.sort();
    }

    const order = SECTIONS
        .map(section => section[0])
        .filter(key => groups.has(key));

    return {
        groups,
        order
    };
}

function sectionBlock(key, names, prefix) {
    const icon = SECTION_ICON[key] || "📦";
    const title = SECTION_TITLE[key] || key;

    return [
        `╭━━〔 ${icon} *${title}-CMD* 〕━━⬣`,
        ...names.map(name => `┃ ✦ ${prefix}${name}`),
        "╰━━━━━━━━━━━━━━⬣"
    ].join("\n");
}

function platformName() {
    if (process.env.RENDER) return "Render";
    if (process.env.DYNO) return "Heroku";
    if (process.env.RAILWAY_ENVIRONMENT) return "Railway";
    if (process.env.KOYEB_APP_NAME) return "Koyeb";

    return process.platform === "linux"
        ? "Linux"
        : process.platform;
}

async function speedMs(msg) {
    const timestamp = msg?.messageTimestamp;

    const seconds =
        timestamp &&
        typeof timestamp === "object" &&
        typeof timestamp.toNumber === "function"
            ? timestamp.toNumber()
            : Number(timestamp);

    const elapsed = Date.now() - seconds * 1000;

    if (elapsed >= 0 && elapsed < 60000) {
        return Math.round(elapsed);
    }

    return parseInt(await getSpeed(), 10) || 0;
}

function findSection(ask, order) {
    const wanted = ask.toUpperCase();

    return (
        order.find(key => key === wanted) ||
        order.find(key =>
            (SECTION_TITLE[key] || "")
                .toUpperCase()
                .replace(/[^A-Z]/g, "") ===
            wanted.replace(/[^A-Z]/g, "")
        ) ||
        order.find(key => key.startsWith(wanted)) ||
        null
    );
}

function getMode(sessionOwner) {
    const mode = settingsStore.get(
        `${sessionOwner || ""}_mode`,
        config.MODE || "PUBLIC"
    );

    return String(mode || "PUBLIC");
}

function makeHeader(prefix, mode, ram, total, who, speed) {
    const filled = Math.max(
        0,
        Math.min(10, Math.round((Number(ram.percent) || 0) / 10))
    );

    const bar =
        "█".repeat(filled) +
        "░".repeat(10 - filled);

    return [
        `┏━━〔 ${config.BOT_NAME || "PRIMACY SPX ULTRA"} 〕`,
        `┃ 👋 Hello, *${who}*`,
        `┃ PREFIX: [ ${prefix} ]`,
        `┃ OWNER: ${config.OWNER_NAME || "Prime"}`,
        `┃ MODE: ${mode.charAt(0).toUpperCase() + mode.slice(1).toLowerCase()}`,
        `┃ PLATFORM: ${platformName()}`,
        `┃ SPEED: ${speed} ms`,
        `┃ UPTIME: ${formatUptime()}`,
        `┃ VERSION: v${config.VERSION || "2.1.0"}`,
        `┃ USAGE: ${ram.used} MB of ${ram.total} MB`,
        `┃ RAM: [${bar}] ${ram.percent}%`,
        `┃ COMMANDS: ${total}`,
        "┗━━━━━━━━━━━━",
        "",
        `_Tip: ${prefix}menu <section> shows one section. ${prefix}menu list shows all sections._`
    ].join("\n");
}

module.exports = {
    name: "menu",
    aliases: ["help", "cmds", "commands", "allmenu"],

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX || ".";
        const { groups, order } = groupCommands(extra.commands);

        const total = [...groups.values()].reduce(
            (count, names) => count + names.length,
            0
        );

        const ask = String(args[0] || "").trim();

        // .menu list
        if (ask.toLowerCase() === "list") {
            const lines = order.map(key =>
                `┃ ${SECTION_ICON[key]} ${prefix}menu ${key.toLowerCase()} ➜ ${groups.get(key).length}`
            );

            return sock.sendMessage(from, {
                text: [
                    "╭━━〔 📚 *MENU SECTIONS* 〕━━⬣",
                    ...lines,
                    "╰━━━━━━━━━━━━━━⬣",
                    "",
                    FOOTER
                ].join("\n")
            }, { quoted: msg });
        }

        // .menu ai
        if (ask) {
            const key = findSection(ask, order);

            if (!key) {
                return sock.sendMessage(from, {
                    text: [
                        `❌ No section called *${ask}*.`,
                        `Type *${prefix}menu list* to see the available sections.`,
                        "",
                        FOOTER
                    ].join("\n")
                }, { quoted: msg });
            }

            return sock.sendMessage(from, {
                text: [
                    sectionBlock(key, groups.get(key), prefix),
                    "",
                    FOOTER
                ].join("\n")
            }, { quoted: msg });
        }

        // Full menu
        const mode = getMode(extra.sessionOwner);
        const ram = getRAMUsage();
        const who = extra.pushName || msg?.pushName || "there";
        const speed = await speedMs(msg);

        const header = makeHeader(
            prefix,
            mode,
            ram,
            total,
            who,
            speed
        );

        const blocks = order.map(key =>
            sectionBlock(key, groups.get(key), prefix)
        );

        // All command categories are combined into ONE text message.
        const fullMenu = [
            header,
            "",
            ...blocks,
            "",
            FOOTER
        ].join("\n\n");

        // Keep the image card, but do not split the command list.
        const img = readImage(config.MENU_IMAGE);
        const menuStyle = String(
            process.env.MENU_STYLE || "image"
        ).toLowerCase();

        if (
            img &&
            Buffer.isBuffer(img) &&
            menuStyle !== "text"
        ) {
            try {
                await sock.sendMessage(from, {
                    image: img,
                    caption: header
                }, { quoted: msg });

                // One complete message containing every category.
                return sock.sendMessage(from, {
                    text: [
                        ...blocks,
                        "",
                        FOOTER
                    ].join("\n\n")
                });
            } catch (error) {
                console.log(
                    "[PRIMACY MENU] Image send failed:",
                    error.message
                );
            }
        }

        // Text-only mode or image fallback: one complete menu message.
        return sock.sendMessage(from, {
            text: fullMenu
        }, { quoted: msg });
    }
};
