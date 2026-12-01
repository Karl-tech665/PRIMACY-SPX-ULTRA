const fs = require("fs");
const path = require("path");

const settingsStore = require("./settingsStore");
const { isOwner } = require("./auth");

const commands = new Map();

const ROOT_COMMANDS = path.join(__dirname, "..", "commands");
const VENDOR_ROOT = path.join(__dirname, "..", "vendor", "cyntron");
const VENDOR_COMMANDS = path.join(VENDOR_ROOT, "commands");

/* ─────────────────────────────────────────────
   FILE LOADER
───────────────────────────────────────────── */

function walkFiles(directory) {
    if (!fs.existsSync(directory)) return [];

    let files = [];

    for (const item of fs.readdirSync(directory, {
        withFileTypes: true
    })) {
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

/* ─────────────────────────────────────────────
   COMMAND NAME HANDLING
───────────────────────────────────────────── */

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

/* ─────────────────────────────────────────────
   COMMAND REGISTRATION
───────────────────────────────────────────── */

function registerCommand(command, isVendor = false) {
    if (!command || typeof command.execute !== "function") {
        return false;
    }

    const names = getCommandNames(command);

    if (!names.length) {
        return false;
    }

    let registered = false;

    for (const name of names) {
        // PRIMACY commands always have priority.
        if (isVendor && commands.has(name)) {
            continue;
        }

        commands.set(name, command);
        registered = true;
    }

    return registered;
}

/* ─────────────────────────────────────────────
   LOAD PRIMACY COMMANDS
───────────────────────────────────────────── */

function loadRootCommands(directory = ROOT_COMMANDS) {
    let loaded = 0;

    for (const file of walkFiles(directory)) {
        try {
            delete require.cache[require.resolve(file)];

            const exported = require(file);

            // Supports both single-command and array exports.
            const commandList = Array.isArray(exported)
                ? exported
                : [exported];

            for (const command of commandList) {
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

    console.log(`[PRIMACY] Root command modules loaded: ${loaded}`);

    return loaded;
}

/* ─────────────────────────────────────────────
   VENDOR GLOBALS
───────────────────────────────────────────── */

function initializeVendorGlobals() {
    global.__ROOT__ = VENDOR_ROOT;
    global.__CORE__ = VENDOR_ROOT;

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

/* ─────────────────────────────────────────────
   VENDOR CONFIGURATION AND DATABASE
───────────────────────────────────────────── */

function loadVendorConfig() {
    const configPath = path.join(VENDOR_ROOT, "config.js");
    const databasePath = path.join(VENDOR_ROOT, "database.js");

    let config = {};
    let database = {};

    try {
        if (fs.existsSync(configPath)) {
            delete require.cache[require.resolve(configPath)];
            config = require(configPath);
        }
    } catch (error) {
        console.error(
            "[PRIMACY] Vendor config error:",
            error.message
        );
    }

    try {
        if (fs.existsSync(databasePath)) {
            delete require.cache[require.resolve(databasePath)];
            database = require(databasePath);
        }
    } catch (error) {
        console.error(
            "[PRIMACY] Vendor database error:",
            error.message
        );
    }

    return {
        config,
        database
    };
}

/* ─────────────────────────────────────────────
   GROUP ADMIN DETECTION
───────────────────────────────────────────── */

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

async function getGroupContext(sock, from, sender, suppliedMetadata) {
    const result = {
        groupMetadata: null,
        isAdmin: false,
        isBotAdmin: false
    };

    if (!String(from || "").endsWith("@g.us")) {
        return result;
    }

    try {
        const metadata = suppliedMetadata ||
            await sock.groupMetadata(from);

        if (!metadata) return result;

        result.groupMetadata = metadata;

        const participants = metadata.participants || [];

        const senderParticipant = participants.find(participant =>
            sameParticipant(participant, sender)
        );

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

        result.isAdmin = participantIsAdmin(senderParticipant);
        result.isBotAdmin = participantIsAdmin(botParticipant);

        return result;
    } catch (error) {
        return result;
    }
}

/* ─────────────────────────────────────────────
   QUOTED MESSAGE EXTRACTION
───────────────────────────────────────────── */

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

    // Handle common WhatsApp message wrappers.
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

/* ─────────────────────────────────────────────
   ADAPT CYNTRON COMMANDS TO PRIMACY
───────────────────────────────────────────── */

function adaptVendorCommand(command, vendorConfig, vendorDatabase) {
    if (command.__primacyAdapted) return command;

    const originalExecute = command.execute;

    command.execute = async function (
        sock,
        from,
        args,
        msg,
        extra = {}
    ) {
        const sender =
            extra.sender ||
            msg?.key?.participant ||
            msg?.key?.remoteJid;

        const isGroup = Boolean(
            extra.isGroup ||
            String(from || "").endsWith("@g.us")
        );

        const ownerStatus = Boolean(
            isOwner(sender, {
                ...extra,
                fromMe: Boolean(extra.fromMe),
                sessionOwner: extra.sessionOwner
            })
        );

        const groupContext = await getGroupContext(
            sock,
            from,
            sender,
            extra.groupMetadata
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
                {
                    quoted: msg
                }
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
            } catch (error) {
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

            prefix:
                extra.prefix ||
                vendorConfig.prefix ||
                ".",

            command:
                extra.command ||
                command.name ||
                command.command ||
                "",

            config: vendorConfig,
            database: vendorDatabase,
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

        /* Vendor command permissions */

        if (command.groupOnly && !isGroup) {
            return reply(
                "This command can only be used in groups."
            );
        }

        if (command.adminOnly && !groupContext.isAdmin) {
            return reply(
                "This command requires group admin privileges."
            );
        }

        if (
            command.botAdminNeeded &&
            !groupContext.isBotAdmin
        ) {
            return reply(
                "The bot must be a group admin to use this command."
            );
        }

        if (command.ownerOnly && !ownerStatus) {
            return reply(
                "This command is restricted to the owner."
            );
        }

        /* PRIMACY private/public mode */

        const sessionOwner = extra.sessionOwner;

        const mode = sessionOwner
            ? settingsStore.get(`${sessionOwner}_mode`, "public")
            : "public";

        if (
            mode === "private" &&
            !extra.fromMe &&
            !ownerStatus
        ) {
            return;
        }

        /* Execute original Cyntron command */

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
                `[PRIMACY] Vendor command ${
                    command.name ||
                    command.command ||
                    "unknown"
                } failed:`,
                error
            );

            return reply(
                "Command failed. Check the bot logs."
            );
        }
    };

    Object.defineProperty(command, "__primacyAdapted", {
        value: true,
        configurable: true
    });

    return command;
}

/* ─────────────────────────────────────────────
   LOAD VENDOR COMMANDS
───────────────────────────────────────────── */

function loadVendorCommands() {
    if (!fs.existsSync(VENDOR_COMMANDS)) {
        console.warn(
            "[PRIMACY] Vendor command directory not found."
        );

        return 0;
    }

    initializeVendorGlobals();

    const {
        config,
        database
    } = loadVendorConfig();

    let loaded = 0;
    let failed = 0;

    for (const file of walkFiles(VENDOR_COMMANDS)) {
        try {
            delete require.cache[require.resolve(file)];

            const exported = require(file);

            /*
             * IMPORTANT:
             * Some Cyntron files export one command.
             * Others export arrays containing many commands.
             * Both formats are supported here.
             */

            const commandList = Array.isArray(exported)
                ? exported
                : [exported];

            for (const command of commandList) {
                if (
                    !command ||
                    typeof command.execute !== "function"
                ) {
                    continue;
                }

                adaptVendorCommand(
                    command,
                    config,
                    database
                );

                if (registerCommand(command, true)) {
                    loaded++;
                }
            }
        } catch (error) {
            failed++;

            console.error(
                `[PRIMACY] Failed loading vendor command ${file}:`,
                error.message
            );
        }
    }

    console.log(
        `[PRIMACY] Vendor commands registered: ${loaded}`
    );

    if (failed) {
        console.log(
            `[PRIMACY] Vendor command files with loading errors: ${failed}`
        );
    }

    return loaded;
}

/* ─────────────────────────────────────────────
   MAIN COMMAND LOADER
───────────────────────────────────────────── */

function loadCommands(rootDirectory = ROOT_COMMANDS) {
    commands.clear();

    console.log("[PRIMACY] Loading commands...");

    loadRootCommands(rootDirectory);
    loadVendorCommands();

    console.log(
        `[PRIMACY] Total registered command names: ${commands.size}`
    );

    return commands;
}

/* ─────────────────────────────────────────────
   EXPORTS
───────────────────────────────────────────── */

module.exports = {
    loadCommands,
    commands
};
