const fs = require("fs");
const path = require("path");
const settingsStore = require("./settingsStore");
const { isOwner } = require("./auth");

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

    cmd.execute = function (sock, from, args, msg, extra = {}) {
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

function loadCommands(commandsPath) {
    const commands = new Map();

    if (!fs.existsSync(commandsPath)) {
        console.log("⚠️ Commands directory not found.");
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

                if (!cmd.category) {
                    cmd.category = category;
                }

                withModeCheck(cmd);

                const names = [
                    cmd.name,
                    ...(Array.isArray(cmd.aliases) ? cmd.aliases : [])
                ]
                    .map(name => String(name).toLowerCase().trim())
                    .filter(Boolean);

                for (const name of names) {
                    commands.set(name, cmd);
                }
            }
        } catch (error) {
            console.error(
                `❌ Failed to load command file "${file}":`,
                error.message
            );
        }
    }

    const uniqueCommands = new Set(commands.values());

    console.log(
        `✅ Loaded ${uniqueCommands.size} commands (${commands.size} names including aliases).`
    );

    return commands;
}

module.exports = { loadCommands };
