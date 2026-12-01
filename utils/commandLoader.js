
const fs = require("fs");
const path = require("path");
const settingsStore = require("./settingsStore");
const { isOwner, isAdmin, isBotAdmin } = require("./auth");

const CATEGORY_LABELS = {
    core: "BASIC",
    general: "GENERAL",
    ai: "AI",
    fun: "FUN",
    anime: "ANIME",
    tools: "TOOLS",
    media: "DOWNLOADER",
    converter: "CONVERTER",
    group: "GROUP",
    admin: "ADMIN",
    repo: "REPO",
    menu: "MENU"
};

function normalizeNames(cmd) {
    return [
        cmd.name,
        ...(Array.isArray(cmd.aliases) ? cmd.aliases : [])
    ]
        .map(name => String(name).toLowerCase().trim())
        .filter(Boolean);
}

function withModeCheck(cmd) {
    if (cmd.__modeChecked) return;

    cmd.__modeChecked = true;
    const original = cmd.execute;

    cmd.execute = async function (sock, from, args, msg, extra = {}) {
        const mode = settingsStore.get(
            `${extra.sessionOwner}_mode`,
            "public"
        );

        if (
            mode === "private" &&
            !isOwner(extra.sender, extra)
        ) {
            return;
        }

        return original.call(this, sock, from, args, msg, extra);
    };
}

function loadRootCommands(commandsPath) {
    const commands = new Map();

    if (!fs.existsSync(commandsPath)) {
        console.log("⚠️ PRIMACY commands directory not found.");
        return commands;
    }

    const files = fs.readdirSync(commandsPath)
        .filter(file => file.endsWith(".js"))
        .sort();

    for (const file of files) {
        const fullPath = path.join(commandsPath, file);

        try {
            delete require.cache[require.resolve(fullPath)];

            const exported = require(fullPath);
            const list = Array.isArray(exported) ? exported : [exported];

            const base = path.basename(file, ".js");
            const category = CATEGORY_LABELS[base] || base.toUpperCase();

            for (const cmd of list) {
                if (!cmd || !cmd.name || typeof cmd.execute !== "function") {
                    continue;
                }

                if (!cmd.category) cmd.category = category;

                withModeCheck(cmd);

                for (const name of normalizeNames(cmd)) {
                    commands.set(name, cmd);
                }
            }
        } catch (error) {
            console.error(
                `❌ PRIMACY command load failed (${file}):`,
                error.message
            );
        }
    }

    return commands;
}

function loadVendorCommands(commands, vendorRoot) {
    const vendorCommandsPath = path.join(vendorRoot, "commands");

    if (!fs.existsSync(vendorCommandsPath)) {
        console.log("⚠️ Vendor commands directory not found.");
        return;
    }

    const vendorConfigPath = path.join(vendorRoot, "config.js");
    const vendorDatabasePath = path.join(vendorRoot, "database.js");

    let vendorConfig;
    let vendorDatabase;

    try {
        vendorConfig = require(vendorConfigPath);
        vendorConfig.prefix = require("../config/config").PREFIX || ".";
    } catch (error) {
        console.error("❌ Vendor config failed:", error.message);
        return;
    }

    try {
        vendorDatabase = require(vendorDatabasePath);
    } catch (error) {
        console.error("⚠️ Vendor database unavailable:", error.message);
        vendorDatabase = {};
    }

    let loaded = 0;
    let skipped = 0;
    let failed = 0;

    function walk(dir) {
        const entries = fs.readdirSync(dir, { withFileTypes: true })
            .sort((a, b) => a.name.localeCompare(b.name));

        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);

            if (entry.isDirectory()) {
                walk(fullPath);
                continue;
            }

            if (!entry.isFile() || !entry.name.endsWith(".js")) {
                continue;
            }

            try {
                delete require.cache[require.resolve(fullPath)];

                const exported = require(fullPath);
                const list = Array.isArray(exported) ? exported : [exported];

                for (const cmd of list) {
                    if (!cmd || !cmd.name || typeof cmd.execute !== "function") {
                        skipped++;
                        continue;
                    }

                    const names = normalizeNames(cmd);
                    const availableNames = names.filter(
                        name => !commands.has(name)
                    );

                    // Existing PRIMACY commands take priority.
                    if (!availableNames.length) {
                        skipped++;
                        continue;
                    }

                    const vendorExecute = cmd.execute;

                    const adapted = {
                        name: cmd.name,
                        aliases: cmd.aliases || [],
                        category: cmd.category || path.basename(path.dirname(fullPath)),
                        description: cmd.description || "",
                        usage: cmd.usage || "",
                        execute: async (sock, from, args, msg, extra = {}) => {
                            const sender = extra.sender || "";
                            const isGroup = String(from || "").endsWith("@g.us");

                            const reply = async (content, options = {}) => {
                                return sock.sendMessage(
                                    from,
                                    {
                                        text: String(content),
                                        ...options
                                    },
                                    { quoted: msg }
                                );
                            };

                            const react = async (emoji) => {
                                try {
                                    await sock.sendMessage(from, {
                                        react: {
                                            text: emoji,
                                            key: msg.key
                                        }
                                    });
                                } catch (error) {}
                            };

                            let groupMetadata = null;
                            let senderIsAdmin = false;
                            let botIsAdmin = false;

                            if (isGroup) {
                                try {
                                    groupMetadata = await sock.groupMetadata(from);
                                    senderIsAdmin = await isAdmin(sock, from, sender);
                                    botIsAdmin = await isBotAdmin(sock, from);
                                } catch (error) {}
                            }

                            const vendorExtra = {
                                ...extra,
                                sock,
                                from,
                                sender,
                                isGroup,
                                isOwner: isOwner(sender, extra),
                                isAdmin: senderIsAdmin,
                                isBotAdmin: botIsAdmin,
                                groupMetadata,
                                prefix: vendorConfig.prefix,
                                config: vendorConfig,
                                database: vendorDatabase,
                                reply,
                                react,
                                commands,
                                getCommandCount: () => new Set(commands.values()).size
                            };

                            if (cmd.groupOnly && !isGroup) {
                                return reply("❌ This command can only be used in groups.");
                            }

                            if (cmd.adminOnly && !senderIsAdmin) {
                                return reply("❌ This command is only for group admins.");
                            }

                            if (cmd.botAdminNeeded && !botIsAdmin) {
                                return reply("❌ I need to be a group admin to do that.");
                            }

                            if (cmd.ownerOnly && !vendorExtra.isOwner) {
                                return reply("❌ This command is restricted to the bot owner.");
                            }

                            return vendorExecute.call(
                                cmd,
                                sock,
                                msg,
                                args,
                                vendorExtra
                            );
                        }
                    };

                    withModeCheck(adapted);

                    for (const name of availableNames) {
                        commands.set(name, adapted);
                    }

                    loaded++;
                }
            } catch (error) {
                failed++;
                console.error(
                    `❌ Vendor command failed (${path.relative(vendorCommandsPath, fullPath)}):`,
                    error.message
                );
            }
        }
    }

    walk(vendorCommandsPath);

    console.log(
        `🧩 Vendor commands: ${loaded} loaded, ${skipped} skipped, ${failed} failed.`
    );
}

function loadCommands(commandsPath) {
    const commands = loadRootCommands(commandsPath);

    const vendorRoot = path.join(
        path.dirname(commandsPath),
        "vendor",
        "cyntron"
    );

    loadVendorCommands(commands, vendorRoot);

    const uniqueCommands = new Set(commands.values());

    console.log(
        `✅ Total commands: ${uniqueCommands.size} loaded (${commands.size} names including aliases).`
    );

    return commands;
}

module.exports = { loadCommands };
