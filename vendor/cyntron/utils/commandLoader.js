"use strict";

const path = require("path");

// Connect Cyntron to PRIMACY's central command registry.
const mainLoader = require(
    path.resolve(__dirname, "../../../utils/commandLoader")
);

if (!(mainLoader.commands instanceof Map)) {
    throw new Error(
        "[PRIMACY] Main command registry is not available."
    );
}

const commands = mainLoader.commands;

function loadCommands() {
    // Always return the live registry, including PRIMACY
    // commands, vendor commands and their aliases.
    return commands;
}

module.exports = {
    loadCommands,
    commands
};
