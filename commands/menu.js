
"use strict";

const fs = require("fs");
const path = require("path");
const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const { formatUptime, getRAMUsage, getSpeed, readImage } = require("../utils/helpers");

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

const SECTION_ICON = Object.fromEntries(SECTIONS.map(x => [x[0], x[1]]));
const SECTION_TITLE = Object.fromEntries(SECTIONS.map(x => [x[0], x[2]]));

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
    vv: "OWNER",
    baileys: "TOOLS"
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

let sourceMap = null;

function readModule(file) {
    try {
        const value = require(file);
        return Array.isArray(value) ? value : [value];
    } catch {
        return [];
    }
}

function walk(dir) {
    if (!fs.existsSync(dir)) return [];

    let result = [];

    for (const item of fs.readdirSync(dir, {
        withFileTypes: true
    }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, item.name);

        if (item.isDirectory()) {
            result = result.concat(walk(full));
        } else if (
            item.isFile() &&
            item.name.endsWith(".js") &&
            !item.name.startsWith("_")
        ) {
            result.push(full);
        }
    }

    return result;
}

function buildSourceMap() {
    const map = new Map();
    const extraDir = path.join(__dirname, "..", "extra-commands");

    for (const file of walk(__dirname)) {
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

function sectionOf(command) {
    const name = String(command.name || "").toLowerCase();

    if (
        PROTECTION_NAMES.has(name) ||
        (name.startsWith("anti") && !NAME_SECTION[name])
    ) {
        return "PROTECTION";
    }

    if (NAME_SECTION[name]) return NAME_SECTION[name];

    if (!sourceMap) sourceMap = buildSourceMap();

    const source = sourceMap.get(name);

    if (source) {
        const table = source.type === "root"
            ? ROOT_FILE_SECTION
            : EXTRA_DIR_SECTION;

        if (table[source.place]) return table[source.place];
    }

    return "OTHER";
}

function groupCommands(registry) {
    const groups = new Map();
    const seen = new Set();

    const unique = registry?.values
        ? [...new Set(registry.values())]
        : [];

    for (const command of unique) {
        const name = String(command?.name || "").toLowerCase();

        if (
            !name ||
            command.hidden ||
            HIDDEN.has(name) ||
            seen.has(name)
        ) continue;

        seen.add(name);

        const section = sectionOf(command);

        if (!groups.has(section)) {
            groups.set(section, []);
        }

        groups.get(section).push(name);
    }

    for (const names of groups.values()) {
        names.sort();
    }

    return {
        groups,
        order: SECTIONS
            .map(x => x[0])
            .filter(key => groups.has(key))
    };
}

function sectionBlock(key, names, prefix) {
    return [
        `╭━━〔 ${SECTION_ICON[key] || "📦"} *${SECTION_TITLE[key] || key}* 〕━━ ${names.length}`,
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
        timestamp.toNumber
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

function sessionKey(extra, suffix) {
    const session = String(extra?.sessionOwner || "")
        .replace(/\D/g, "");

    return `${session}_${suffix}`;
}

function getStyle(extra) {
    const style = String(
        settingsStore.get(
            sessionKey(extra, "menuStyle"),
            DEFAULT_STYLE
        )
    );

    return VALID_STYLES.includes(style)
        ? style
        : DEFAULT_STYLE;
}

function styleHelp(prefix, current) {
    return [
        "╭━━〔 🎨 *MENU STYLE* 〕━━⬣",
        `┃ Current style: *${current}*`,
        "┃ 1 — Compact image menu with Read more command list",
        "┃ 2 — Classic menu with separate command sections",
        `┃ Use *${prefix}menustyle 1* or *${prefix}menustyle 2*`,
        "╰━━━━━━━━━━━━━━━━━━⬣"
    ].join("\n");
}

function shortBotName() {
    return String(config.BOT_NAME || "PRIMACY SPX")
        .replace(/[🔱⚜️]/gu, "")
        .replace(/_/g, " ")
        .replace(/\s+/g, " ")
        .trim() || "PRIMACY SPX";
}

module.exports = {
    name: "menu",
    aliases: [
        "help",
        "cmds",
        "commands",
        "allmenu",
        "menustyle"
    ],

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX;

        const { groups, order } = groupCommands(extra.commands);

        const total = [...groups.values()]
            .reduce((sum, names) => sum + names.length, 0);

        const first = String(args[0] || "")
            .trim()
            .toLowerCase();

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
                    text: `❌ Choose style 1 or 2.\n\n${styleHelp(prefix, getStyle(extra))}`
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

            settingsStore.set(
                sessionKey(extra, "menuStyle"),
                requested
            );

            return sock.sendMessage(from, {
                text: `✅ Menu style set to *${requested}*. Use *${prefix}menu* to preview it.`
            }, { quoted: msg });
        }

        if (
            !first &&
            String(
                msg?.message?.conversation ||
                msg?.message?.extendedTextMessage?.text ||
                ""
            ).trim().toLowerCase().endsWith("menustyle")
        ) {
            return sock.sendMessage(from, {
                text: styleHelp(prefix, getStyle(extra))
            }, { quoted: msg });
        }

        if (first === "list") {
            const lines = order.map(key =>
                `┃ ${SECTION_ICON[key]} ${prefix}menu ${key.toLowerCase()}  ➜ ${groups.get(key).length}`
            );

            return sock.sendMessage(from, {
                text: [
                    "╭━━〔 📚 *MENU SECTIONS* 〕━━⬣",
                    lines.join("\n"),
                    "╰━━━━━━━━━━━━━━⬣"
                ].join("\n")
            }, { quoted: msg });
        }

        if (first) {
            const key = findSection(first, order);

            if (!key) {
                return sock.sendMessage(from, {
                    text: `❌ No section called *${first}*.\nType *${prefix}menu list* to see sections.`
                }, { quoted: msg });
            }

            return sock.sendMessage(from, {
                text: sectionBlock(key, groups.get(key), prefix)
            }, { quoted: msg });
        }

        const mode = String(
            settingsStore.get(
                sessionKey(extra, "mode"),
                config.MODE || "PUBLIC"
            )
        ).toUpperCase();

        const ram = getRAMUsage();

        const filled = Math.min(
            10,
            Math.max(
                0,
                Math.round((Number(ram.percent) || 0) / 10)
            )
        );

        const bar =
            "█".repeat(filled) +
            "░".repeat(10 - filled);

        const who =
            extra.pushName ||
            msg?.pushName ||
            "there";

        const header = [
            `╭━━〔 *${shortBotName()}* 〕━━⬣`,
            `┃ 👋 Hello, *${who}*`,
            `┃ ✦ Prefix   : [ ${prefix} ]`,
            `┃ ✦ Owner    : ${config.OWNER_NAME}`,
            `┃ ✦ Mode     : ${mode}`,
            `┃ ✦ Platform : ${platformName()}`,
            `┃ ✦ Speed    : ${await speedMs(msg)} ms`,
            `┃ ✦ Uptime   : ${formatUptime()}`,
            `┃ ✦ Version  : v${config.VERSION}`,
            `┃ ✦ RAM      : [${bar}] ${ram.percent || 0}%`,
            `┃ ✦ Commands : ${total}`,
            "╰━━━━━━━━━━━━━━━━━━⬣"
        ].join("\n");

        const blocks = order.map(key =>
            sectionBlock(key, groups.get(key), prefix)
        );

        const selectedStyle = getStyle(extra);
        const image = readImage(config.MENU_IMAGE);

        if (selectedStyle === "1") {
            const caption = `${header}\n\n${blocks.join("\n\n")}`;

            if (image && Buffer.isBuffer(image)) {
                try {
                    return await sock.sendMessage(from, {
                        image,
                        caption
                    }, { quoted: msg });
                } catch (error) {
                    console.error(
                        "[PRIMACY] Menu image failed:",
                        error.message
                    );
                }
            }

            return sock.sendMessage(from, {
                text: caption
            }, { quoted: msg });
        }

        if (image && Buffer.isBuffer(image)) {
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
            if (
                chunk &&
                chunk.length + block.length + 2 > 9000
            ) {
                await sock.sendMessage(from, {
                    text: chunk
                });

                chunk = "";
            }

            chunk += (chunk ? "\n\n" : "") + block;
        }

        if (chunk) {
            await sock.sendMessage(from, {
                text: chunk
            });
        }
    }
};
