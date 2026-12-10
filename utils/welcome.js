"use strict";

const { BufferJSON } = require("@whiskeysockets/baileys");
const config = require("../config/config");

const {
    formatUptime,
    getRAMUsage,
    readImage,
    box
} = require("./helpers");

function cleanPhone(value) {
    return String(value || "")
        .split("@")[0]
        .split(":")[0]
        .replace(/\D/g, "");
}

function getRecipients(sock, phone) {
    const recipients = [];

    // sock.user.id looks like "27656400215:14@s.whatsapp.net". The ":14" is a
    // device number, and WhatsApp rejects a send to an address that has it
    // ("bad-request"), so only the plain number is used.
    const ownNumber = cleanPhone(sock?.user?.id);

    if (ownNumber) {
        recipients.push(`${ownNumber}@s.whatsapp.net`);
    }

    const number = cleanPhone(phone);

    if (number) {
        recipients.push(`${number}@s.whatsapp.net`);
    }

    return [...new Set(recipients)];
}

async function sendToAccount(sock, phone, content) {
    const recipients = getRecipients(sock, phone);

    if (!recipients.length) {
        throw new Error("No valid WhatsApp recipient was found.");
    }

    let lastError = null;

    for (const jid of recipients) {
        try {
            return await sock.sendMessage(jid, content);
        } catch (error) {
            lastError = error;

            console.error(
                `❌ Message failed for ${jid}:`,
                error?.stack || error
            );
        }
    }

    throw lastError || new Error("WhatsApp message delivery failed.");
}

function buildWelcomeMessage(phone, commands) {
    const totalCommands = commands instanceof Map
        ? new Set(commands.values()).size
        : 0;

    const ram = getRAMUsage();

    return box(config.BOT_NAME, [
        "❄️  *CONNECTION SUCCESSFUL*  ❄️",
        "",
        "🎄 *PRIMACY SPX ULTRA IS ONLINE*",
        "",
        `📱 *Connected Number:* ${cleanPhone(phone)}`,
        `🔑 *Command Prefix:* ${config.PREFIX}`,
        `📦 *Available Commands:* ${totalCommands}`,
        `🧠 *RAM Usage:* ${ram.used} MB / ${ram.total} MB`,
        `⏱️ *Uptime:* ${formatUptime()}`,
        "",
        "╭─────〔 ❄️ QUICK START ❄️ 〕",
        "│",
        `│ Type *${config.PREFIX}menu*`,
        "│ to explore all available commands.",
        "│",
        "╰────────────────────",
        "",
        "🎅 Your WhatsApp assistant is connected and ready!",
        "✨ Enjoy the PRIMACY experience.",
        "",
        `❄️ *Powered by ${config.FOOTER_BRAND}* ❄️`
    ]) + "\n\n🎄 Merry Christmas & Happy Holidays!";
}

async function sendWelcome(sock, phone, commands) {
    const caption = buildWelcomeMessage(phone, commands);
    const image = readImage(config.MENU_IMAGE);

    if (image) {
        try {
            await sendToAccount(sock, phone, {
                image,
                caption
            });

            console.log(
                `✅ Welcome image sent to ${cleanPhone(phone)}`
            );

            return true;
        } catch (error) {
            console.error(
                "⚠️ Welcome image delivery failed:",
                error?.stack || error
            );
        }
    } else {
        console.error(
            `⚠️ Welcome image not found: ${config.MENU_IMAGE}`
        );
    }

    try {
        await sendToAccount(sock, phone, {
            text: caption
        });

        console.log(
            `✅ Welcome text sent to ${cleanPhone(phone)}`
        );

        return true;
    } catch (error) {
        console.error(
            "❌ Welcome text delivery failed:",
            error?.stack || error
        );

        return false;
    }
}

async function sendSessionId(sock, phone, creds) {
    if (!creds || typeof creds !== "object") {
        throw new Error("WhatsApp credentials are missing.");
    }

    const sessionId =
        "PRIMACY-SPX:~" +
        Buffer.from(
            JSON.stringify(creds, BufferJSON.replacer),
            "utf8"
        ).toString("base64");

    const warning =
        "🔐 *PRIMACY SPX ULTRA SESSION ID*\n\n" +
        "Keep this session ID private. Anyone who obtains it may be able " +
        "to access the linked WhatsApp account.";

    try {
        if (sessionId.length <= 50000) {
            await sendToAccount(sock, phone, {
                text: `${sessionId}\n\n${warning}`
            });
        } else {
            await sendToAccount(sock, phone, {
                document: Buffer.from(sessionId, "utf8"),
                mimetype: "text/plain",
                fileName: "PRIMACY-SPX-SESSION.txt",
                caption: warning
            });
        }

        console.log(
            `✅ Session ID sent to ${cleanPhone(phone)}`
        );

        return true;
    } catch (error) {
        console.error(
            "❌ Session ID delivery failed:",
            error?.stack || error
        );

        return false;
    }
}

module.exports = {
    sendWelcome,
    sendSessionId
};
