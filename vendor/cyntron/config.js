
const primacyConfig = require("../../config/config");

module.exports = {
    ownerNumber: [
        String(primacyConfig.OWNER_NUMBER || "").replace(/\D/g, "")
    ].filter(Boolean),

    ownerName: [primacyConfig.OWNER_NAME || "PRIME"],
    botName: primacyConfig.BOT_NAME || "PRIMACY SPX ULTRA",

    prefix: primacyConfig.PREFIX || ".",
    version: "2.1.0",

    sessionName: "",
    sessionID: process.env.SESSION_ID || "",

    newsletterJid: "",

    AI_API_URL: process.env.AI_API_URL || "",
    AI_BOT_ID: process.env.AI_BOT_ID || "primacy-spx-ultra",
    AI_API_KEY: process.env.AI_API_KEY || "",

    updateZipUrl: "https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA/archive/refs/heads/main.zip",

    packname: "",
    telegramToken: process.env.TELEGRAM_TOKEN || "",

    selfMode: false,
    autoRead: false,
    autoTyping: false,
    autoBio: false,
    autoSticker: false,
    autoReact: false,
    autoReactMode: "bot",
    autoDownload: false,
    autoRecording: false,
    autoRecordType: false,

    defaultGroupSettings: {
        antilink: false,
        antilinkAction: "delete",
        antitag: false,
        antitagAction: "delete",
        antiall: false,
        antiviewonce: false,
        antibot: false,
        anticall: false,
        anticallAction: "decline",
        antigroupmention: false,
        antigroupmentionAction: "delete",
        antigroupstatus: false,
        antigroupstatusAction: "delete",
        welcome: false,
        welcomeMessage: "Welcome @user to @group!",
        welcomeNoPP: false,
        goodbye: false,
        goodbyeMessage: "Goodbye @user 👋",
        antiSpam: false,
        antiSpamLimit: 5,
        antiSpamWindow: 5,
        antiSpamAction: "delete",
        antidelete: false,
        nsfw: false,
        detect: false,
        chatbot: false,
        autosticker: false,
        antiimage: false,
        antiimageAction: "delete",
        antisticker: false,
        antistickerAction: "delete",
        antiaudio: false,
        antiaudioAction: "delete",
        antibadword: false,
        antibadwordAction: "warn",
        badwords: [],
        anticontact: false,
        anticontactAction: "delete",
        antigif: false,
        antigifAction: "delete"
    },

    apiKeys: {
        openai: process.env.OPENAI_API_KEY || "",
        deepai: process.env.DEEPAI_API_KEY || "",
        remove_bg: process.env.REMOVE_BG_API_KEY || ""
    },

    messages: {
        wait: "⏳ Please wait...",
        success: "✅ Success!",
        error: "❌ An error occurred!",
        ownerOnly: "👑 This command is only for the bot owner!",
        adminOnly: "🛡️ This command is only for group admins!",
        groupOnly: "👥 This command can only be used in groups!",
        privateOnly: "💬 This command can only be used in private chats!",
        botAdminNeeded: "🚫 The bot needs to be an admin to execute this command!",
        invalidCommand: "❓ Invalid command! Type .menu for help"
    },

    timezone: "Africa/Nairobi",
    maxWarnings: 3,

    social: {
        github: "https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA",
        instagram: "",
        youtube: ""
    }
};
