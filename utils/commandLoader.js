
const fs = require("fs");
const path = require("path");

const settingsStore = require("./settingsStore");
const { isOwner } = require("./auth");

const commands = new Map();

const ROOT_COMMANDS = path.join(__dirname, "..", "commands");
const VENDOR_ROOT = path.join(__dirname, "..", "vendor", "cyntron");
const VENDOR_COMMANDS = path.join(VENDOR_ROOT, "commands");

function walkFiles(directory) {
    if (!fs.existsSync(directory)) return [];

    let files = [];

    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, item.name);

        if (item.isDirectory()) {
            files.push(...walkFiles(fullPath));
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

function normalizeCommandName(name) {
    return String(name || "")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9_-]/g, "");
}

function registerCommand(command, isVendor = false) {
    if (!command || typeof command.execute !== "function") return;

    const names = [
        command.name,
        command.command,
        ...(Array.isArray(command.aliases) ? command.aliases : []),
        ...(Array.isArray(command.commands) ? command.commands : [])
    ];

    for (const rawName of names) {
        // FIX: Normalize the actual name, not the command object.
        const name = normalizeCommandName(rawName);
        if (!name) continue;

        // PRIMACY commands have priority over vendor commands.
        if (isVendor && commands.has(name)) continue;

        commands.set(name, command);
    }
}

function loadRootCommands() {
    for (const file of walkFiles(ROOT_COMMANDS)) {
        try {
            delete require.cache[require.resolve(file)];

            const command = require(file);
            registerCommand(command, false);
        } catch (error) {
            console.error(
                `[PRIMACY] Root command load failed (${path.basename(file)}):`,
                error.message
            );
        }
    }
}

function initializeVendorGlobals() {
    global.__ROOT__ = VENDOR_ROOT;
    global.__CORE__ = VENDOR_ROOT;

    global.mess = global.mess || {
        owner: "Owner only",
        admin: "Admins only",
        botAdmin: "Bot must be an admin",
        group: "Groups only",
        private: "Private chat only",
        wait: "Please wait...",
        success: "Done",
        error: "An error occurred",
        invalid: "Invalid input"
    };
}

function loadVendorConfig() {
    let config = {};
    let database = {};

    try {
        const configPath = path.join(VENDOR_ROOT, "config.js");

        if (fs.existsSync(configPath)) {
            config = require(configPath);
        }
    } catch (error) {
        console.error("[PRIMACY] Vendor config failed:", error.message);
    }

    try {
        const databasePath = path.join(VENDOR_ROOT, "database.js");

        if (fs.existsSync(databasePath)) {
            database = require(databasePath);
        }
    } catch (error) {
        console.error("[PRIMACY] Vendor database failed:", error.message);
    }

    return { config, database };
}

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

async function getGroupContext(sock, from, sender) {
    try {
        const metadata = await sock.groupMetadata(from);
        const participants = metadata?.participants || [];

        const senderParticipant = participants.find(p =>
            sameParticipant(p, sender)
        );

        const botIds = [
            sock.user?.id,
            sock.user?.lid
        ].filter(Boolean);

        const botParticipant = participants.find(p =>
            botIds.some(id => sameParticipant(p, id))
        );

        return {
            metadata,
            isAdmin: participantIsAdmin(senderParticipant),
            isBotAdmin: participantIsAdmin(botParticipant)
        };
    } catch {
        return {
            metadata: null,
            isAdmin: false,
            isBotAdmin: false
        };
    }
}

function adaptVendorCommand(command, vendorConfig, vendorDatabase) {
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

        const ownerStatus = Boolean(isOwner(sender, extra));

        let groupContext = {
            metadata: null,
            isAdmin: false,
            isBotAdmin: false
        };

        if (extra.isGroup) {
            groupContext = await getGroupContext(sock, from, sender);
        }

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
                await sock.sendMessage(from, {
                    react: {
                        text: emoji,
                        key: msg.key
                    }
                });
            } catch {}
        });

        const vendorExtra = {
            ...extra,
            sock,
            from,
            sender,
            msg,
            args,

            prefix: extra.prefix || vendorConfig.prefix || ".",
            config: vendorConfig,
            database: vendorDatabase,
            commands,

            isGroup: Boolean(extra.isGroup),
            isOwner: ownerStatus,
            isAdmin: groupContext.isAdmin,
            isBotAdmin: groupContext.isBotAdmin,
            groupMetadata: groupContext.metadata,

            reply,
            react,

            getCommandCount: () => commands.size
        };

        if (command.groupOnly && !extra.isGroup) {
            return reply("This command can only be used in groups.");
        }

        if (command.adminOnly && !groupContext.isAdmin && !ownerStatus) {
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

        if (mode === "private" && !extra.fromMe && !ownerStatus) {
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
                `[PRIMACY] Vendor command ${command.name || command.command || "unknown"} failed:`,
                error
            );

            return reply("Command failed. Check the bot logs.");
        }
    };

    return command;
}

function loadVendorCommands() {
    if (!fs.existsSync(VENDOR_COMMANDS)) {
        console.warn("[PRIMACY] Vendor commands directory not found.");
        return;
    }

    initializeVendorGlobals();

    const { config, database } = loadVendorConfig();

    for (const file of walkFiles(VENDOR_COMMANDS)) {
        try {
            delete require.cache[require.resolve(file)];

            const command = require(file);

            if (!command || typeof command.execute !== "function") {
                continue;
            }

            adaptVendorCommand(command, config, database);
            registerCommand(command, true);
        } catch (error) {
            console.error(
                `[PRIMACY] Vendor command failed to load (${path.basename(file)}):`,
                error.message
            );
        }
    }
}

function loadCommands() {
    commands.clear();

    loadRootCommands();
    loadVendorCommands();

    console.log(`[PRIMACY] Loaded ${commands.size} commands.`);

    return commands;
}

module.exports = {
    loadCommands,
    commands
};
