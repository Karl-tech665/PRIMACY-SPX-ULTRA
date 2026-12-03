"use strict";

const config = require("../config/config");
const settingsStore = require("../utils/settingsStore");
const { isOwner } = require("../utils/auth");
const {
    formatUptime,
    getRAMUsage,
    getSpeed,
    readImage
} = require("../utils/helpers");

const ORDER = [
    "BASIC",
    "GENERAL",
    "AI",
    "FUN",
    "ANIME",
    "TOOLS",
    "DOWNLOADER",
    "CONVERTER",
    "GROUP",
    "ADMIN",
    "REPO",
    "MENU"
];

const TITLES = {
    BASIC: "BASIC-CMD",
    GENERAL: "GEN-CMD",
    AI: "AI-CMD",
    FUN: "FUN-CMD",
    ANIME: "ANIME-CMD",
    TOOLS: "TOOLS-CMD",
    DOWNLOADER: "DOWNLOAD-CMD",
    CONVERTER: "CONVERT-CMD",
    GROUP: "GROUP-CMD",
    ADMIN: "ADMIN-CMD",
    REPO: "REPO-CMD",
    MENU: "MENU-CMD"
};

const OWNER_DISPLAY = "༒♔𝕻𝖗𝖎𝖒𝖊♔༒";
const MENU_FOOTER = "> Powered by ⚜️PRIME⚜️";
const DEFAULT_STYLE = "1";

const CHANNEL_URL =
    "https://whatsapp.com/channel/0029Vb84TR9IXnltkyhYEC3R";

const titleOf = category =>
    TITLES[category] || `${category}-CMD`;

function groupCommands(registry) {
    const groups = new Map();

    const unique = registry && registry.values
        ? [...new Set(registry.values())]
        : [];

    for (const command of unique) {
        if (!command || command.hidden || !command.name) continue;

        const category = String(
            command.category || "GENERAL"
        ).toUpperCase();

        if (!groups.has(category)) {
            groups.set(category, []);
        }

        groups.get(category).push(command.name);
    }

    for (const names of groups.values()) {
        names.sort();
    }

    const known = ORDER.filter(category =>
        groups.has(category)
    );

    const extra = [...groups.keys()]
        .filter(category => !ORDER.includes(category))
        .sort();

    return {
        groups,
        order: [...known, ...extra]
    };
}

function section(category, names, prefix) {
    return (
        `┌❏ *${titleOf(category)}* ◈\n` +
        names.map(name => `│ ◈ ${prefix}${name}`).join("\n") +
        "\n└❏"
    );
}

function platformName() {
    if (process.env.RENDER) return "Heroku";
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

    if (
        Number.isFinite(elapsed) &&
        elapsed >= 0 &&
        elapsed < 60000
    ) {
        return Math.round(elapsed);
    }

    return parseInt(await getSpeed(), 10) || 0;
}

function sessionKey(extra) {
    const owner = String(extra?.sessionOwner || "")
        .replace(/\D/g, "");

    return `${owner}_menuStyle`;
}

function getStyle(extra) {
    const style = String(
        settingsStore.get(sessionKey(extra), DEFAULT_STYLE)
    );

    return ["1", "2"].includes(style) ? style : DEFAULT_STYLE;
}

function styleHelp(prefix, current) {
    return [
        "┌❏ *MENU STYLE* ◈",
        `│ Current style: ${current}`,
        "│ 1 — Main menu with image",
        "│ 2 — Same menu without image",
        `│ ${prefix}menustyle 1`,
        `│ ${prefix}menustyle 2`,
        "└❏"
    ].join("\n");
}

function getButtons(prefix) {
    const repo =
        `https://github.com/${config.GITHUB_USER || "Karl-tech665"}/${config.GITHUB_REPO || "PRIMACY-SPX-ULTRA"}`;

    return [
        {
            index: 1,
            urlButton: {
                displayText: "↗ OPEN REPO",
                url: repo
            }
        },
        {
            index: 2,
            quickReplyButton: {
                displayText: "📍 PING",
                id: `${prefix}ping`
            }
        }
    ];
}

function getHeader({
    prefix,
    mode,
    speed,
    ram,
    total
}) {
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

    return [
        "┏━━〔 PRIMACY SPX ULTRA 〕",
        `┃ PREFIX: [ ${prefix} ]`,
        `┃ OWNER: ${OWNER_DISPLAY}`,
        `┃ MODE: ${mode.charAt(0).toUpperCase()}${mode.slice(1).toLowerCase()}`,
        `┃ PLATFORM: ${platformName()}`,
        `┃ SPEED: ${speed} ms`,
        `┃ UPTIME: ${formatUptime()}`,
        `┃ VERSION: v${config.VERSION}`,
        `┃ USAGE: ${ram.used} MB of ${ram.total} MB`,
        `┃ RAM: [${bar}] ${ram.percent}%`,
        `┃ COMMANDS: ${total}`,
        "┗━━━━━━━━━━━━"
    ].join("\n");
}

module.exports = {
    name: "menu",
    aliases: ["help", "cmds", "commands", "menustyle"],

    async execute(sock, from, args, msg, extra = {}) {
        const prefix = extra.prefix || config.PREFIX;

        const { groups, order } = groupCommands(
            extra.commands
        );

        const total = [...groups.values()]
            .reduce((count, names) => count + names.length, 0);

        const ask = String(args[0] || "")
            .trim()
            .toUpperCase();

        // Menu style selection
        if (
            ask === "STYLE" ||
            ask === "1" ||
            ask === "2"
        ) {
            const requested = ask === "STYLE"
                ? String(args[1] || "").trim()
                : ask;

            if (!requested) {
                return sock.sendMessage(from, {
                    text: styleHelp(prefix, getStyle(extra))
                }, { quoted: msg });
            }

            if (!["1", "2"].includes(requested)) {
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

            settingsStore.set(sessionKey(extra), requested);

            return sock.sendMessage(from, {
                text: `✅ Menu style ${requested} selected.`
            }, { quoted: msg });
        }

        // Show all menu sections
        if (ask === "LIST") {
            const text = [
                "┌❏ *MENU SECTIONS* ◈",
                ...order.map(category =>
                    `│ ◈ ${prefix}menu ${category.toLowerCase()} (${groups.get(category).length})`
                ),
                "└❏",
                "",
                MENU_FOOTER
            ].join("\n");

            return sock.sendMessage(from, {
                text
            }, { quoted: msg });
        }

        // Show one section
        if (ask) {
            if (!groups.has(ask)) {
                return sock.sendMessage(from, {
                    text: `No section called *${args[0]}*.\nType *${prefix}menu list* to see them all.`
                }, { quoted: msg });
            }

            return sock.sendMessage(from, {
                text: `${section(ask, groups.get(ask), prefix)}\n\n${MENU_FOOTER}`
            }, { quoted: msg });
        }

        const mode = String(
            settingsStore.get(
                `${String(extra.sessionOwner || "").replace(/\D/g, "")}_mode`,
                config.MODE || "PUBLIC"
            )
        );

        const ram = getRAMUsage();

        const header = getHeader({
            prefix,
            mode,
            speed: await speedMs(msg),
            ram,
            total
        });

        const body = order
            .map(category =>
                section(category, groups.get(category), prefix)
            )
            .join("\n\n");

        /*
         * This is the original menu's Read more spacing.
         * The zero-width characters are invisible, but push
         * the command catalogue below WhatsApp's preview.
         */
        const previewPad = "\u200B".repeat(1400);

        const fullText =
            `${header}\n${previewPad}${body}\n\n${MENU_FOOTER}`;

        const selectedStyle = getStyle(extra);
        const buttons = getButtons(prefix);

        // STYLE 1: Original menu with image.
        if (selectedStyle === "1") {
            const image = readImage(config.MENU_IMAGE);

            if (
                image &&
                Buffer.isBuffer(image)
            ) {
                try {
                    return await sock.sendMessage(from, {
                        image,
                        caption: fullText,
                        templateButtons: buttons
                    }, { quoted: msg });
                } catch (error) {
                    console.error(
                        "[PRIMACY] Image menu failed:",
                        error.message
                    );
                }
            }

            return sock.sendMessage(from, {
                text: fullText,
                templateButtons: buttons
            }, { quoted: msg });
        }

        // STYLE 2: Exactly the same layout, but text only.
        return sock.sendMessage(from, {
            text: fullText,
            templateButtons: buttons
        }, { quoted: msg });
    }
};
