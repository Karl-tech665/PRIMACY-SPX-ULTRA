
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

function withModeCheck(cmd) {
    if (cmd.__modeChecked) return;

    cmd.__modeChecked = true;
    const original = cmd.execute;

    cmd.execute = async function (sock, from, args, msg, extra = {}) {
        const mode = settingsStore.get(
            `${extra.sessionOwner}_mode`,
            "public"
        );

        if (mode === "private" && !isOwner(extra.sender, extra)) {
            return;
        }

        return original.call(this, sock, from, args, msg, extra);
    };
}

function normalizeNames(cmd) {
    return [
        cmd.name,
        ...(Array.isArray(cmd.aliases) ? cmd.aliases : [])
    ]
        .map(name => String(name).toLowerCase().trim())
        .filter(Boolean);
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
        return 0;
    }

    // Cyntron modules use these global paths when loading their own utilities.
    global.__ROOT__ = vendorRoot;
    global.__CORE__ = vendorRoot;

    // Keep vendor configuration aligned with PRIMACY's active prefix.
    try {
        const rootConfig = require("../config/config");
        const vendorConfig = require(path.join(vendorRoot, "config.js"));
        vendorConfig.prefix = rootConfig.PREFIX || vendorConfig.prefix || ".";
    } catch (error) {
        console.warn("⚠️ Vendor config initialization:", error.message);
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

            if (!entry.isFile() || !entry.name.endsWith(".js")) continue;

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
                    const availableNames = names.filter(name => !commands.has(name));

                    // PRIMACY commands always win name/alias collisions.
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
                        ownerOnly: !!cmd.ownerOnly,
                        execute: async (sock, from, args, msg, extra = {}) => {
                            const sender = extra.sender || "";
                            const group = String(from || "").endsWith("@g.us");

                            const reply = async (text, options = {}) => {
                                return sock.sendMessage(
                                    from,
                                    { text: String(text), ...options },
                                    { quoted: msg }
                                );
                            };

                            const vendorExtra = {
                                ...extra,
                                commands,
                                sender,
                                from,
                                isGroup: group,
                                isOwner: isOwner(sender, extra),
                                isAdmin: group ? await isAdmin(sock, from, sender) : false,
                                isBotAdmin: group ? await isBotAdmin(sock, from) : false,
                                prefix: require("../config/config").PREFIX || ".",
                                reply,
                                config: require(path.join(vendorRoot, "config.js"))
                            };

                            if (cmd.ownerOnly && !vendorExtra.isOwner) {
                                return reply("⛔ This command is restricted to the bot owner.");
                            }

                            return vendorExecute.call(cmd, sock, msg, args, vendorExtra);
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
        `🧩 Vendor integration: ${loaded} loaded, ${skipped} skipped, ${failed} files failed.`
    );

    return loaded;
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
        `✅ Total loaded: ${uniqueCommands.size} commands (${commands.size} names including aliases).`
    );

    return commands;
}

module.exports = { loadCommands };
