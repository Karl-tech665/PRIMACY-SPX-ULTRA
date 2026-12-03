
"use strict";

const fs = require("fs");
const path = require("path");
const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const {
    formatUptime,
    getRAMUsage,
    getSpeed,
    readImage
} = require("../utils/helpers");

const DEFAULT_STYLE = "1";
const VALID_STYLES = ["1", "2"];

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

const ICONS = Object.fromEntries(SECTIONS.map(x => [x[0], x[1]]));
const TITLES = Object.fromEntries(SECTIONS.map(x => [x[0], x[2]]));

const ROOT_SECTIONS = {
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
    mode: "OWNER",
    repo: "MAIN",
    tools: "TOOLS",
    vv: "OWNER",
    baileys: "TOOLS"
};

const EXTRA_SECTIONS = {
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

const NAME_SECTIONS = {
    owner: "MAIN",
    alive: "MAIN",
    ping: "MAIN",
    uptime: "MAIN",
    time: "MAIN",
    botinfo: "MAIN",
    botstatus: "MAIN",
    list: "MAIN",
    pair: "MAIN",
    proxy: "MAIN",
    groupstats: "GROUP",
    myactivity: "GROUP",
    groupinfo: "GROUP",
    getsettings: "OWNER",
    delpp: "OWNER",
    setprofile: "OWNER",
    antibug: "OWNER",
    lyrics: "DOWNLOADER",
    mediafire: "DOWNLOADER",
    gitclone: "DOWNLOADER",
    chatbot: "AI",
    llama: "AI",
    waifu: "ANIME",
    neko: "ANIME",
    shinobu: "ANIME",
    megumin: "ANIME",
    awoo: "ANIME",
    promote: "GROUP",
    demote: "GROUP",
    kick: "GROUP",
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

const HIDDEN = new Set([
    "hneko",
    "hwaifu",
    "milf",
    "loli",
    "shota"
]);

let sourceMap;

function walk(dir) {
    if (!fs.existsSync(dir)) return [];

    let files = [];

    for (const item of fs.readdirSync(dir, {
        withFileTypes: true
    }).sort((a, b) => a.name.localeCompare(b.name))) {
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

function readCommands(file) {
    try {
        const exported = require(file);
        return Array.isArray(exported) ? exported : [exported];
    } catch {
        return [];
    }
}

function buildSourceMap() {
    const map = new Map();
    const extraDir = path.join(__dirname, "..", "extra-commands");

    for (const file of walk(__dirname)) {
        const base = path.basename(file, ".js");

        for (const command of readCommands(file)) {
            const name = String(command?.name || "").toLowerCase();
            if (name && !map.has(name)) {
                map.set(name, { type: "root", place: base });
            }
        }
    }

    for (const file of walk(extraDir)) {
        const folder = path.relative(extraDir, file).split(path.sep)[0];

        for (const command of readCommands(file)) {
            const name = String(command?.name || "").toLowerCase();
            if (name && !map.has(name)) {
                map.set(name, { type: "extra", place: folder });
            }
        }
    }

    return map;
}

function getSection(command) {
    const name = String(command.name || "").toLowerCase();

    if (
        PROTECTION_NAMES.has(name) ||
        (name.startsWith("anti") && !NAME_SECTIONS[name])
    ) {
        return "PROTECTION";
    }

    if (NAME_SECTIONS[name]) return NAME_SECTIONS[name];

    if (!sourceMap) sourceMap = buildSourceMap();

    const source = sourceMap.get(name);

    if (source) {
        const table = source.type === "root"
            ? ROOT_SECTIONS
            : EXTRA_SECTIONS;

        if (table[source.place]) return table[source.place];
    }

    return "OTHER";
}

function groupCommands(registry) {
    const groups = new Map();
    const seen = new Set();

    const commands = registry?.values
        ? [...new Set(registry.values())]
        : [];

    for (const command of commands) {
        const name = String(command?.name || "").toLowerCase();

        if (
            !name ||
            command.hidden ||
            HIDDEN.has(name) ||
            seen.has(name)
        ) continue;

        seen.add(name);

        const section = getSection(command);

        if (!groups.has(section)) groups.set(section, []);
        groups.get(section).push(name);
    }

    for (const names of groups.values()) names.sort();

    return {
        groups,
        order: SECTIONS.map(x => x[0]).filter(x => groups.has(x))
    };
}

function sectionBlock(section, names, prefix) {
    return [
        `╭━━〔 ${ICONS[section] || "📦"} *${TITLES[section] || section}* 〕━━ ${names.length}`,
        ...names.map(name => `┃ ✦ ${prefix}${name}`),
        "╰━━━━━━━━━━━━━━⬣"
    ].join("\n");
}

function getPlatform() {
    if (process.env.RENDER) return "Render";
    if (process.env.DYNO) return "Heroku";
    if (process.env.RAILWAY_ENVIRONMENT) return "Railway";
    if (process.env.KOYEB_APP_NAME) return "Koyeb";
    return process.platform === "linux" ? "Linux" : process.platform;
}

async function getMessageSpeed(msg) {
    const timestamp = msg?.messageTimestamp;
    const seconds = timestamp && typeof timestamp === "object" &&
        typeof timestamp.toNumber === "function"
        ? timestamp.toNumber()
        : Number(timestamp);

    const elapsed = Date.now() - seconds * 1000;

    if (
        Number.isFinite(elapsed) &&
        elapsed >= 0 &&
        elapsed < 60000
    ) {
        return Math.round(elapsed);
    }

    return parseInt(await getSpeed(), 10) || 0;
}

function getSessionKey(extra) {
    const owner = String(extra?.sessionOwner || "").replace(/\D/g, "");
    return `${owner}_menuStyle`;
}

function getStyle(extra) {
    const saved = String(
        settingsStore.get(getSessionKey(extra), DEFAULT_STYLE)
    );

    return VALID_STYLES.includes(saved) ? saved : DEFAULT_STYLE;
}

function findSection(value, order) {
    const wanted = value.toUpperCase();

    return (
        order.find(x => x === wanted) ||
        order.find(x =>
            (TITLES[x] || "").toUpperCase().replace(/[^A-Z]/g, "") ===
            wanted.replace(/[^A-Z]/g, "")
        ) ||
        order.find(x => x.startsWith(wanted)) ||
        null
    );
}

function cleanBotName() {
    return String(config.BOT_NAME || "PRIMACY SPX")
        .replace(/[🔱⚜️]/gu, "")
        .replace(/_/g, " ")
        .replace(/\s+/g, " ")
        .trim() || "PRIMACY SPX";
}

function styleHelp(prefix, current) {
    return [
        "╭━━〔 🎨 *MENU STYLE* 〕━━⬣",
        `┃ Current style: *${current}*`,
        "┃ 1 — Image menu with Read more command list",
        "┃ 2 — Classic menu with separate sections",
        `┃ Use *${prefix}menustyle 1* or *${prefix}menustyle 2*`,
        "╰━━━━━━━━━━━━━━━━━━⬣"
    ].join("\n");
}

module.exports = {
    name: "menu",
    aliases: ["help", "cmds", "commands", "allmenu", "menustyle"],

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX;
        const { groups, order } = groupCommands(extra.commands);
        const total = [...groups.values()]
            .reduce((sum, names) => sum + names.length, 0);

        const first = String(args[0] || "").trim().toLowerCase();

        if (["style", "1", "2"].includes(first)) {
            const requested = first === "style"
                ? String(args[1] || "").trim()
                : first;

            if (!requested) {
                return sock.sendMessage(from, {
                    text: styleHelp(prefix, getStyle(extra))
                }, { quoted: msg });
            }

            if (!VALID_STYLES.includes(requested)) {
                return sock.sendMessage(from, {
                    text: "❌ Choose menu style 1 or 2."
                }, { quoted: msg });
            }

            const sender =
                extra.sender ||
                msg?.key?.participant ||
                msg?.key?.remoteJid;

            if (!isOwner(sender, extra)) {
                return sock.sendMessage(from, {
                    text: "❌ Owner only."
                }, { quoted: msg });
            }

            settingsStore.set(getSessionKey(extra), requested);

            return sock.sendMessage(from, {
                text: `✅ Menu style set to *${requested}*. Use *${prefix}menu* to preview it.`
            }, { quoted: msg });
        }

        if (first === "list") {
            const lines = order.map(section =>
                `┃ ${ICONS[section]} ${prefix}menu ${section.toLowerCase()} ➜ ${groups.get(section).length}`
            );

            return sock.sendMessage(from, {
                text: [
                    "╭━━〔 📚 *MENU SECTIONS* 〕━━⬣",
                    ...lines,
                    "╰━━━━━━━━━━━━━━⬣"
                ].join("\n")
            }, { quoted: msg });
        }

        if (first) {
            const section = findSection(first, order);

            if (!section) {
                return sock.sendMessage(from, {
                    text: `❌ Section not found.\nUse *${prefix}menu list* to see available sections.`
                }, { quoted: msg });
            }

            return sock.sendMessage(from, {
                text: sectionBlock(section, groups.get(section), prefix)
            }, { quoted: msg });
        }

        const sessionOwner = String(extra.sessionOwner || "")
            .replace(/\D/g, "");

        const mode = String(
            settingsStore.get(
                `${sessionOwner}_mode`,
                config.MODE || "PUBLIC"
            )
        ).toUpperCase();

        const ram = getRAMUsage();
        const filled = Math.min(
            10,
            Math.max(0, Math.round((Number(ram.percent) || 0) / 10))
        );

        const bar = "█".repeat(filled) + "░".repeat(10 - filled);
        const greeting = extra.pushName || msg?.pushName || "there";

        const header = [
            `╭━━〔 *${cleanBotName()}* 〕━━⬣`,
            `┃ 👋 Hello, *${greeting}*`,
            `┃ ✦ Prefix   : [ ${prefix} ]`,
            `┃ ✦ Owner    : ${config.OWNER_NAME}`,
            `┃ ✦ Mode     : ${mode}`,
            `┃ ✦ Platform : ${getPlatform()}`,
            `┃ ✦ Speed    : ${await getMessageSpeed(msg)} ms`,
            `┃ ✦ Uptime   : ${formatUptime()}`,
            `┃ ✦ Version  : v${config.VERSION}`,
            `┃ ✦ RAM      : [${bar}] ${ram.percent || 0}%`,
            `┃ ✦ Commands : ${total}`,
            "╰━━━━━━━━━━━━━━━━━━⬣"
        ].join("\n");

        const blocks = order.map(section =>
            sectionBlock(section, groups.get(section), prefix)
        );

        const style = getStyle(extra);
        const image = readImage(config.MENU_IMAGE);

        if (style === "1") {
            const caption = `${header}\n\n${blocks.join("\n\n")}`;

            if (image) {
                try {
                    return await sock.sendMessage(from, {
                        image,
                        caption
                    }, { quoted: msg });
                } catch (error) {
                    console.error(
                        "[PRIMACY] Menu image send failed:",
                        error.message
                    );
                }
            }

            return sock.sendMessage(from, {
                text: caption
            }, { quoted: msg });
        }

        if (image) {
            try {
                await sock.sendMessage(from, {
                    image,
                    caption: header
                }, { quoted: msg });
            } catch {
                await sock.sendMessage(from, {
                    text: header
                }, { quoted: msg });
            }
        } else {
            await sock.sendMessage(from, {
                text: header
            }, { quoted: msg });
        }

        let chunk = "";

        for (const block of blocks) {
            if (chunk && chunk.length + block.length + 2 > 9000) {
                await sock.sendMessage(from, { text: chunk });
                chunk = "";
            }

            chunk += (chunk ? "\n\n" : "") + block;
        }

        if (chunk) {
            await sock.sendMessage(from, { text: chunk });
        }
    }
};
