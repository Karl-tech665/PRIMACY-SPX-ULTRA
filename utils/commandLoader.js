"use strict";

const fs = require("fs");
const path = require("path");

const settingsStore = require("./settingsStore");
const { isOwner } = require("./auth");
const config = require("../config/config");

const commands = new Map();

const ROOT_COMMANDS = path.join(__dirname, "..", "commands");
const EXTRA_COMMANDS = path.join(__dirname, "..", "extra-commands");
const ROOT_DIR = path.join(__dirname, "..");

/* FILE DISCOVERY */

function walkFiles(directory) {
    if (!fs.existsSync(directory)) return [];

    let files = [];

    for (const item of fs.readdirSync(directory, {
        withFileTypes: true
    }).sort((a, b) => a.name.localeCompare(b.name))) {
        const fullPath = path.join(directory, item.name);

        if (item.isDirectory()) {
            files = files.concat(walkFiles(fullPath));
        } else if (
            item.isFile() &&
            item.name.endsWith(".js") &&
            !item.name.startsWith("_")
        ) {
            files.push(fullPath);
        }
    }

    return files;
}

/* COMMAND NAMES */

function normalizeCommandName(name) {
    return String(name || "")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9_-]/g, "");
}

function toNameArray(value) {
    if (Array.isArray(value)) {
        return value.flat(Infinity).filter(Boolean);
    }

    if (typeof value === "string" && value.trim()) {
        return [value];
    }

    return [];
}

function getCommandNames(command) {
    if (!command || typeof command !== "object") {
        return [];
    }

    return [
        ...toNameArray(command.name),
        ...toNameArray(command.command),
        ...toNameArray(command.aliases),
        ...toNameArray(command.commands)
    ]
        .map(normalizeCommandName)
        .filter(Boolean);
}

/* COMMAND REGISTRATION AND MODE ENFORCEMENT */

function applyModeGuard(command) {
    if (command.__primacyModeGuard) return command;

    const originalExecute = command.execute;

    command.execute = async function (sock, from, args, msg, extra = {}) {
        const sessionOwner = String(extra.sessionOwner || "").replace(/\D/g, "");
        const sender = extra.sender || msg?.key?.participant || msg?.key?.remoteJid || "";
        const fromMe = Boolean(extra.fromMe || msg?.key?.fromMe);

        const ownerStatus = Boolean(isOwner(sender, {
            ...extra,
            fromMe,
            sessionOwner
        }));

        let mode = String(
            sessionOwner
                ? settingsStore.get(`${sessionOwner}_mode`, config.MODE || "PUBLIC")
                : (config.MODE || "PUBLIC")
        ).toLowerCase().trim();

        if (mode === "pm") mode = "private";
        if (!["public", "private", "group"].includes(mode)) mode = "public";

        const isGroup = Boolean(
            extra.isGroup || String(from || "").endsWith("@g.us")
        );

        const allowed =
            ownerStatus ||
            mode === "public" ||
            (mode === "group" && isGroup);

        if (!allowed) return;

        return originalExecute.call(this, sock, from, args, msg, extra);
    };

    Object.defineProperty(command, "__primacyModeGuard", {
        value: true,
        configurable: true
    });

    return command;
}

function registerCommand(command, isExtra = false) {
    if (!command || typeof command.execute !== "function") {
        return false;
    }

    applyModeGuard(command);

    const names = getCommandNames(command);

    if (!names.length) return false;

    let registered = false;

    for (const name of names) {
        if (isExtra && commands.has(name)) continue;

        commands.set(name, command);
        registered = true;
    }

    return registered;
}

/* LOAD MAIN COMMANDS */

function loadRootCommands(directory = ROOT_COMMANDS) {
    let loaded = 0;

    for (const file of walkFiles(directory)) {
        try {
            delete require.cache[require.resolve(file)];

            const exported = require(file);
            const list = Array.isArray(exported)
                ? exported
                : [exported];

            for (const command of list) {
                if (registerCommand(command, false)) {
                    loaded++;
                }
            }
        } catch (error) {
            console.error(
                `[PRIMACY] Failed loading command ${file}:`,
                error.message
            );
        }
    }

    console.log(`[PRIMACY] Main commands loaded: ${loaded}`);

    return loaded;
}

/* EXTRA COMMAND GLOBALS */

function initializeExtraGlobals() {
    global.__ROOT__ = ROOT_DIR;
    global.__CORE__ = ROOT_DIR;

    global.mess = global.mess || {
        owner: "Owner only",
        admin: "Admins only",
        botAdmin: "Bot must be admin",
        group: "Groups only",
        private: "Private chat only",
        notgroup: "This command can only be used in groups.",
        wait: "Please wait...",
        success: "Done",
        error: "An error occurred",
        invalid: "Invalid input"
    };
}

/* LEGACY CONFIGURATION */

function loadExtraConfig() {
    let config = {};
    let database = {};

    const configPath = path.join(ROOT_DIR, "config", "index.js");
    const databasePath = path.join(ROOT_DIR, "database.js");

    try {
        if (fs.existsSync(configPath)) {
            delete require.cache[require.resolve(configPath)];
            config = require(configPath);
        } else {
            console.error("[PRIMACY] config/index.js is missing.");
        }
    } catch (error) {
        console.error("[PRIMACY] Extra command config error:", error.message);
    }

    try {
        if (fs.existsSync(databasePath)) {
            delete require.cache[require.resolve(databasePath)];
            database = require(databasePath);
        } else {
            console.error("[PRIMACY] Root database.js is missing.");
        }
    } catch (error) {
        console.error("[PRIMACY] Extra command database error:", error.message);
    }

    return { config, database };
}

/* PARTICIPANT MATCHING */

function cleanJid(value) {
    return String(value || "")
        .split("@")[0]
        .split(":")[0]
        .trim();
}

function sameParticipant(participant, target) {
    if (!participant || !target) return false;

    const targetId = cleanJid(target);

    return [
        participant.id,
        participant.jid,
        participant.lid,
        participant.phoneNumber
    ]
        .filter(Boolean)
        .some(value => cleanJid(value) === targetId);
}

function participantIsAdmin(participant) {
    return (
        participant?.admin === "admin" ||
        participant?.admin === "superadmin"
    );
}

/* GROUP CONTEXT */

async function getGroupContext(sock, from, sender, suppliedMetadata, fromMe = false) {
    const result = {
        groupMetadata: null,
        isAdmin: false,
        isBotAdmin: false
    };

    if (!String(from || "").endsWith("@g.us")) {
        return result;
    }

    try {
        const metadata =
            suppliedMetadata ||
            await sock.groupMetadata(from);

        if (!metadata) return result;

        result.groupMetadata = metadata;

        const participants = metadata.participants || [];

        const botIds = [
            sock.user?.id,
            sock.user?.lid,
            sock.user?.jid
        ].filter(Boolean);

        const botParticipant = participants.find(participant =>
            botIds.some(botId =>
                sameParticipant(participant, botId)
            )
        );

        result.isBotAdmin = participantIsAdmin(botParticipant);

        // A message with fromMe=true was sent from this same account the
        // bot is running as (the owner typing on their own phone). index.js
        // builds a single-string guess at that account's JID for "sender"
        // in this case, which under WhatsApp's @lid rollout can fail to
        // match anything in the member list - looking like the owner
        // isn't even in the group, let alone an admin. Since the bot IS
        // that account, reuse the already-robust bot-identity match
        // (checked against id/lid/jid) instead of trusting that string.
        if (fromMe) {
            result.isAdmin = result.isBotAdmin;
            return result;
        }

        const senderParticipant = participants.find(participant =>
            sameParticipant(participant, sender)
        );

        if (!senderParticipant) {
            console.error(
                `[admin-check] Sender ${sender} not found among ${participants.length} participants in ${from}. ` +
                `Sample participant shape: ${JSON.stringify(participants[0])}`
            );
        }

        result.isAdmin = participantIsAdmin(senderParticipant);

        return result;
    } catch (error) {
        console.error(
            `[admin-check] groupMetadata lookup failed for ${from}:`,
            error.message
        );
        return result;
    }
            }        );

        if (!senderParticipant) {
            console.error(
                `[admin-check] Sender ${sender} not found among ${participants.length} participants in ${from}. ` +
                `Sample participant shape: ${JSON.stringify(participants[0])}`
            );
        }

        result.isAdmin = participantIsAdmin(senderParticipant);

        return result;
    } catch (error) {
        console.error(
            `[admin-check] groupMetadata lookup failed for ${from}:`,
            error.message
        );
        return result;
    }
}

/* QUOTED MESSAGE */

function getQuotedMessage(msg) {
    const message = msg?.message || {};

    const messageTypes = [
        "extendedTextMessage",
        "imageMessage",
        "videoMessage",
        "audioMessage",
        "documentMessage",
        "stickerMessage",
        "buttonsResponseMessage",
        "templateButtonReplyMessage"
    ];

    for (const type of messageTypes) {
        const quoted = message[type]?.contextInfo?.quotedMessage;
        if (quoted) return quoted;
    }

    const wrappers = [
        "ephemeralMessage",
        "viewOnceMessage",
        "viewOnceMessageV2",
        "documentWithCaptionMessage"
    ];

    for (const wrapper of wrappers) {
        const nested = message[wrapper]?.message;
        if (!nested) continue;

        for (const type of messageTypes) {
            const quoted = nested[type]?.contextInfo?.quotedMessage;
            if (quoted) return quoted;
        }
    }

    return null;
}

/* ADAPT LEGACY COMMANDS */

function adaptExtraCommand(command, config, database) {
    if (command.__primacyAdapted) return command;

    const originalExecute = command.execute;

    command.execute = async function (
        sock,
        from,
        args,
        msg,
        extra = {}
    ) {
        if (
            from &&
            typeof from === "object" &&
            from.key &&
            (!msg || !msg.key)
        ) {
            const legacyMessage = from;
            const legacyExtra =
                msg && typeof msg === "object" ? msg : {};

            from =
                legacyExtra.from ||
                legacyMessage.key.remoteJid ||
                "";

            msg = legacyMessage;
            extra = legacyExtra;
        }

        if (!Array.isArray(args)) args = [];
        if (!extra || typeof extra !== "object") extra = {};

        const sender =
            extra.sender ||
            msg?.key?.participant ||
            msg?.key?.remoteJid;

        const isGroup = Boolean(
            extra.isGroup ||
            String(from || "").endsWith("@g.us")
        );

        const fromMe = Boolean(
            extra.fromMe ||
            msg?.key?.fromMe
        );

        const ownerStatus = Boolean(
            isOwner(sender, {
                ...extra,
                fromMe,
                sessionOwner: extra.sessionOwner
            })
        );

        const groupContext = await getGroupContext(
            sock,
            from,
            sender,
            extra.groupMetadata,
            fromMe
        );

        const reply = async (text, options = {}) => {
            if (typeof extra.reply === "function") {
                return extra.reply(text, options);
            }

            return sock.sendMessage(
                from,
                {
                    text: String(text ?? ""),
                    ...options
                },
                { quoted: msg }
            );
        };

        const react = extra.react || (async emoji => {
            try {
                if (!msg?.key) return;

                return await sock.sendMessage(from, {
                    react: {
                        text: String(emoji || ""),
                        key: msg.key
                    }
                });
            } catch {
                return undefined;
            }
        });

        const vendorExtra = {
            ...extra,
            sock,
            from,
            sender,
            msg,
            args,
            quoted: getQuotedMessage(msg),
            prefix: extra.prefix || config.prefix || ".",
            command: extra.command || command.name || command.command || "",
            config,
            database,
            commands,
            isGroup,
            isPrivate: !isGroup,
            isOwner: ownerStatus,
            isAdmin: groupContext.isAdmin,
            isBotAdmin: groupContext.isBotAdmin,
            groupMetadata: groupContext.groupMetadata,
            reply,
            react,
            getCommandCount: () => commands.size
        };

        if (command.groupOnly && !isGroup) {
            return reply("This command can only be used in groups.");
        }

        if (command.adminOnly && !groupContext.isAdmin) {
            return reply("This command requires group admin privileges.");
        }

        if (command.botAdminNeeded && !groupContext.isBotAdmin) {
            return reply("The bot must be a group admin to use this command.");
        }

        if (command.ownerOnly && !ownerStatus) {
            return reply("This command is restricted to the owner.");
        }

        const sessionOwner = extra.sessionOwner;

        const mode = sessionOwner
            ? settingsStore.get(`${sessionOwner}_mode`, "public")
            : "public";

        const normalizedMode = String(mode || "public").toLowerCase();

        if (
            !ownerStatus &&
            (
                normalizedMode === "private" ||
                (normalizedMode === "group" && !isGroup)
            )
        ) {
            return;
        }

        try {
            return await originalExecute.call(
                command,
                sock,
                msg,
                args,
                vendorExtra
            );
        } catch (error) {
            console.error(
                `[PRIMACY] Extra command ${
                    command.name || command.command || "unknown"
                } failed:`,
                error
            );

            return reply("Command failed. Check the bot logs.");
        }
    };

    Object.defineProperty(command, "__primacyAdapted", {
        value: true,
        configurable: true
    });

    return command;
}

/* LOAD EXTRA COMMANDS */

function loadExtraCommands() {
    if (!fs.existsSync(EXTRA_COMMANDS)) {
        console.warn("[PRIMACY] extra-commands directory not found.");
        return 0;
    }

    initializeExtraGlobals();

    const { config, database } = loadExtraConfig();

    let loaded = 0;
    let failed = 0;

    for (const file of walkFiles(EXTRA_COMMANDS)) {
        try {
            delete require.cache[require.resolve(file)];

            const exported = require(file);
            const list = Array.isArray(exported)
                ? exported
                : [exported];

            for (const command of list) {
                if (!command || typeof command.execute !== "function") {
                    continue;
                }

                adaptExtraCommand(command, config, database);

                if (registerCommand(command, true)) {
                    loaded++;
                }
            }
        } catch (error) {
            failed++;

            console.error(
                `[PRIMACY] Failed loading extra command ${file}:`,
                error.message
            );
        }
    }

    console.log(`[PRIMACY] Extra commands registered: ${loaded}`);

    if (failed) {
        console.log(
            `[PRIMACY] Extra command files with loading errors: ${failed}`
        );
    }

    return loaded;
}

/* MAIN LOADER */

function loadCommands(rootDirectory = ROOT_COMMANDS) {
    commands.clear();

    console.log("[PRIMACY] Loading commands...");

    loadRootCommands(rootDirectory);
    loadExtraCommands();

    console.log(
        `[PRIMACY] Total registered command names: ${commands.size}`
    );

    return commands;
}

module.exports = {
    loadCommands,
    commands
};
