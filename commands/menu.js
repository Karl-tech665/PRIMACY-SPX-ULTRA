
"use strict";

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const { formatUptime, getRAMUsage, getSpeed, readImage } = require("../utils/helpers");

const FOOTER = "> Powered by ⚜️PRIME⚜️";
const DEFAULT_STYLE = "1";
const VALID_STYLES = ["1", "2"];

const HIDDEN = new Set(["hneko", "hwaifu", "milf", "loli", "shota"]);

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

const SECTION_ICON = Object.fromEntries(SECTIONS.map(section => [section[0], section[1]]));
const SECTION_TITLE = Object.fromEntries(SECTIONS.map(section => [section[0], section[2]]));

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
    mode: "OWNER",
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
    owner: "MAIN", alive: "MAIN", ping: "MAIN", uptime: "MAIN", time: "MAIN",
    botinfo: "MAIN", botstatus: "MAIN", list: "MAIN", pair: "MAIN", proxy: "MAIN",
    groupstats: "GROUP", myactivity: "GROUP", groupinfo: "GROUP",
    getsettings: "OWNER", delpp: "OWNER", setprofile: "OWNER", antibug: "OWNER",
    lyrics: "DOWNLOADER", mediafire: "DOWNLOADER", gitclone: "DOWNLOADER",
    chatbot: "AI", llama: "AI",
    waifu: "ANIME", neko: "ANIME", shinobu: "ANIME", megumin: "ANIME", awoo: "ANIME",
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
    } catch {
        return [];
    }
}

function walk(dir) {
    let files = [];
    if (!require("fs").existsSync(dir)) return files;

    for (const item of require("fs").readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = require("path").join(dir, item.name);
        if (item.isDirectory()) files = files.concat(walk(full));
        else if (item.isFile() && item.name.endsWith(".js") && !item.name.startsWith("_")) files.push(full);
    }

    return files;
}

function buildSourceMap() {
    const map = new Map();
    const rootDir = __dirname;
    const extraDir = require("path").join(__dirname, "..", "extra-commands");

    for (const file of walk(rootDir)) {
        const base = require("path").basename(file, ".js");
        for (const cmd of readModule(file)) {
            const name = String(cmd?.name || "").toLowerCase();
            if (name && !map.has(name)) map.set(name, { type: "root", place: base });
        }
    }

    for (const file of walk(extraDir)) {
        const folder = require("path").relative(extraDir, file).split(require("path").sep)[0];
        for (const cmd of readModule(file)) {
            const name = String(cmd?.name || "").toLowerCase();
            if (name && !map.has(name)) map.set(name, { type: "extra", place: folder });
        }
    }

    return map;
}

function sectionOf(command) {
    const name = String(command.name || "").toLowerCase();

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

    for (const command of unique) {
        const name = String(command?.name || "").toLowerCase();
        if (!name || command.hidden || HIDDEN.has(name) || seen.has(name)) continue;

        seen.add(name);
        const section = sectionOf(command);
        if (!groups.has(section)) groups.set(section, []);
        groups.get(section).push(name);
    }

    for (const names of groups.values()) names.sort();

    const order = SECTIONS.map(section => section[0]).filter(key => groups.has(key));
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
    const timestamp = msg?.messageTimestamp;
    const seconds = timestamp && typeof timestamp === "object" && timestamp.toNumber
        ? timestamp.toNumber()
        : Number(timestamp);
    const ms = Date.now() - seconds * 1000;

    if (Number.isFinite(ms) && ms >= 0 && ms < 60000) return Math.round(ms);
    return parseInt(await getSpeed(), 10) || 0;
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

function getSessionKey(extra, suffix) {
    const session = String(extra?.sessionOwner || "").replace(/\D/g, "");
    return `${session}_${suffix}`;
}

function getStyle(extra) {
    const saved = String(settingsStore.get(getSessionKey(extra, "menuStyle"), DEFAULT_STYLE));
    return VALID_STYLES.includes(saved) ? saved : DEFAULT_STYLE;
}

function styleHelp(prefix, current) {
    return [
        "╭━━〔 🎨 *MENU STYLE* 〕━━⬣",
        `┃ Current style: *${current}*`,
        `┃`,
        `┃ *1* — Image menu with all commands`,
        `┃ *2* — Classic menu with separate sections`,
        `┃`,
        `┃ Use *${prefix}menustyle 1* or *${prefix}menustyle 2*`,
        "╰━━━━━━━━━━━━━━━━━━⬣",
        "",
        FOOTER
    ].join("\n");
}

module.exports = {
    name: "menu",
    aliases: ["help", "cmds", "commands", "allmenu", "menustyle"],

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX;
        const { groups, order } = groupCommands(extra.commands);
        const total = [...groups.values()].reduce((count, names) => count + names.length, 0);
        const first = String(args[0] || "").trim().toLowerCase();

        if (first === "style" || first === "1" || first === "2") {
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
                    text: `❌ Invalid menu style. Choose *1* or *2*.\n\n${styleHelp(prefix, getStyle(extra))}`
                }, { quoted: msg });
            }

            const sender = extra.sender || msg?.key?.participant || msg?.key?.remoteJid;
            if (!isOwner(sender, extra)) {
                return sock.sendMessage(from, {
                    text: "❌ Owner only."
                }, { quoted: msg });
            }

            settingsStore.set(getSessionKey(extra, "menuStyle"), requested);
            return sock.sendMessage(from, {
                text: `✅ Menu style changed to *${requested}*.\nUse *${prefix}menu* to preview it.`
            }, { quoted: msg });
        }

        if (!first && String(msg?.message?.conversation || msg?.message?.extendedTextMessage?.text || "").trim().toLowerCase().endsWith("menustyle")) {
            return sock.sendMessage(from, {
                text: styleHelp(prefix, getStyle(extra))
            }, { quoted: msg });
        }

        if (first === "list") {
            const lines = order.map(key => `┃ ${SECTION_ICON[key]} ${prefix}menu ${key.toLowerCase()}  ➜ ${groups.get(key).length}`);
            return sock.sendMessage(from, {
                text: `╭━━〔 📚 *MENU SECTIONS* 〕━━⬣\n${lines.join("\n")}\n╰━━━━━━━━━━━━━━⬣\n\n${FOOTER}`
            }, { quoted: msg });
        }

        if (first) {
            const key = findSection(first, order);
            if (!key) {
                return sock.sendMessage(from, {
                    text: `❌ No section called *${first}*.\nType *${prefix}menu list* to see them all.\n\n${FOOTER}`
                }, { quoted: msg });
            }

            return sock.sendMessage(from, {
                text: `${sectionBlock(key, groups.get(key), prefix)}\n\n${FOOTER}`
            }, { quoted: msg });
        }

        const mode = String(settingsStore.get(
            getSessionKey(extra, "mode"),
            config.MODE || "PUBLIC"
        )).toUpperCase();

        const ram = getRAMUsage();
        const filled = Math.min(10, Math.max(0, Math.round((Number(ram.percent) || 0) / 10)));
        const bar = "█".repeat(filled) + "░".repeat(10 - filled);
        const who = extra.pushName || msg?.pushName || "there";

        const header = [
            `╭━━━〔 ⚜️ ${config.BOT_NAME} ⚜️ 〕━━━⬣`,
            `┃ 👋 Hello, *${who}*`,
            "┃",
            `┃ ✦ Prefix   : [ ${prefix} ]`,
            `┃ ✦ Owner    : ${config.OWNER_NAME}`,
            `┃ ✦ Mode     : ${mode}`,
            `┃ ✦ Platform : ${platformName()}`,
            `┃ ✦ Speed    : ${await speedMs(msg)} ms`,
            `┃ ✦ Uptime   : ${formatUptime()}`,
            `┃ ✦ Version  : v${config.VERSION}`,
            `┃ ✦ RAM      : [${bar}] ${ram.percent || 0}%`,
            `┃ ✦ Commands : ${total}`,
            "╰━━━━━━━━━━━━━━━━━━━⬣",
            "",
            `_Tip: ${prefix}menu <section> opens a section; ${prefix}menu list shows all sections._`,
            "",
            FOOTER
        ].join("\n");

        const blocks = order.map(key => sectionBlock(key, groups.get(key), prefix));
        const allCommands = blocks.join("\n\n");
        const selectedStyle = getStyle(extra);

        if (selectedStyle === "1") {
            const fullCaption = `${header}\n\n${allCommands}`;
            const image = readImage(config.MENU_IMAGE);

            if (image && Buffer.isBuffer(image)) {
                try {
                    return await sock.sendMessage(from, {
                        image,
                        caption: fullCaption
                    }, { quoted: msg });
                } catch (error) {
                    console.log("[PRIMACY] Image menu send failed; using text menu:", error.message);
                }
            }

            return sock.sendMessage(from, {
                text: fullCaption
            }, { quoted: msg });
        }

        const image = readImage(config.MENU_IMAGE);
        if (image && Buffer.isBuffer(image)) {
            try {
                await sock.sendMessage(from, {
                    image,
                    caption: header
                }, { quoted: msg });
            } catch {
                await sock.sendMessage(from, { text: header }, { quoted: msg });
            }
        } else {
            await sock.sendMessage(from, { text: header }, { quoted: msg });
        }

        const limit = 9000;
        let current = "";

        for (const block of blocks) {
            if (current && current.length + block.length + 2 > limit) {
                await sock.sendMessage(from, { text: current });
                current = "";
            }
            current += (current ? "\n\n" : "") + block;
        }

        if (current) {
            await sock.sendMessage(from, { text: `${current}\n\n${FOOTER}` });
        }
    }
};
