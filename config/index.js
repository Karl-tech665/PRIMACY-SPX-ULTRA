
"use strict";

const baseConfig = require("./config");

const config = {
    ...baseConfig,

    // Cyntron compatibility aliases
    botName: process.env.BOT_NAME || baseConfig.BOT_NAME,
    prefix: process.env.PREFIX || baseConfig.PREFIX || ".",
    ownerName: process.env.OWNER_NAME || baseConfig.OWNER_NAME,
    // Always the parsed array from config.js - never re-derived from the
    // raw env var here, so there is exactly one place that understands the
    // comma-separated OWNER_NUMBER format.
    ownerNumber: baseConfig.OWNER_NUMBER,
    version: baseConfig.VERSION || "2.1.1",

    timezone: process.env.TIMEZONE || "UTC",
    sessionName: process.env.SESSION_NAME || "PRIMACY-SPX-ULTRA",
    newsletterJid: process.env.NEWSLETTER_JID || "",

    maxWarnings: Number(process.env.MAX_WARNINGS || 3),

    social: {},

    autoRead: false,
    autoTyping: false,
    autoSticker: false,
    autoReact: false,
    autoReactMode: "all",
    autoDownload: false,

    AI_BOT_ID: process.env.AI_BOT_ID || "",
    AI_API_URL: process.env.AI_API_URL || "",
    AI_API_KEY: process.env.AI_API_KEY || "",

    defaultGroupSettings: {
        antilink: false,
        antiSpam: false,
        antiimage: false,
        antiaudio: false,
        antisticker: false,
        antitag: false,
        antigroupmention: false,
        antiviewonce: false,
        welcome: false,
        goodbye: false
    }
};

module.exports = config;
