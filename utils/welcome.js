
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

function getRecipientJids(sock, phone) {
    const recipients = [];

    // Prefer the exact identity returned by the connected Baileys socket.
    const ownId = sock?.user?.id;

    if (ownId && ownId.includes("@")) {
        recipients.push(ownId);
    }

    // Fallback to the paired phone number.
    const number = cleanPhone(phone);

    if (number) {
        recipients.push(`${number}@s.whatsapp.net`);
    }

    return [...new Set(recipients)];
}

async function sendToOwnAccount(sock, phone, content) {
    const recipients = getRecipientJids(sock, phone);

    if (!recipients.length) {
        throw new Error("Could not determine the paired WhatsApp recipient.");
    }

    let lastError;

    for (const jid of recipients) {
        try {
            return await sock.sendMessage(jid, content);
        } catch (error) {
            lastError = error;
            console.error(`Message delivery failed for ${jid}: ${error.message}`);
        }
    }

    throw lastError || new Error("Message could not be delivered.");
}

async function sendWelcome(sock, phone, commands) {
    const total = new Set(commands.values()).size;
    const ram = getRAMUsage();

    const caption = box(config.BOT_NAME, [
        "❄️  *CONNECTION SUCCESSFUL*  ❄️",
        "",
        "🎄 *PRIMACY SPX ULTRA IS ONLINE*",
        "",
        `📱 *Connected Number:* ${cleanPhone(phone)}`,
        `🔑 *Command Prefix:* ${config.PREFIX}`,
        `📦 *Available Commands:* ${total}`,
        `🧠 *RAM Usage:* ${ram.used} MB / ${ram.total} MB`,
        `⏱️ *Uptime:* ${formatUptime()}`,
        "",
        "╭─────〔 ❄️ QUICK START ❄️ 〕",
        "│",
        `│  Type *${config.PREFIX}menu*`,
        "│  to explore all available commands.",
        "│",
        "╰────────────────────",
        "",
        "🎅 Your WhatsApp assistant is connected and ready!",
        "✨ Enjoy the PRIMACY experience.",
        "",
        `❄️ *Powered by ${config.FOOTER_BRAND}* ❄️"
    ]) + "\n\n🎄 Merry Christmas & Happy Holidays!";

    const image = readImage(config.MENU_IMAGE);

    if (image) {
        try {
            await sendToOwnAccount(sock, phone, {
                image,
                caption
            });
            console.log(`✅ Welcome image sent to ${cleanPhone(phone)}`);
            return;
        } catch (error) {
            console.error("⚠️ Welcome image failed:", error.message);
        }
    }

    await sendToOwnAccount(sock, phone, {
        text: caption
    });

    console.log(`✅ Welcome text sent to ${cleanPhone(phone)}`);
}

async function sendSessionId(sock, phone, creds) {
    const sessionId =
        "PRIMACY-SPX:~" +
        Buffer.from(
            JSON.stringify(creds, BufferJSON.replacer)
        ).toString("base64");

    // Avoid WhatsApp text-size limits for unusually large credentials.
    if (sessionId.length > 50000) {
        const document = Buffer.from(sessionId, "utf8");

        await sendToOwnAccount(sock, phone, {
            document,
            mimetype: "text/plain",
            fileName: "PRIMACY-SPX-SESSION.txt",
            caption: "🔐 *PRIMACY SPX ULTRA SESSION ID*\n\nKeep this file private. Anyone with this session can access the linked WhatsApp account."
        });

        console.log(`✅ Session ID document sent to ${cleanPhone(phone)}`);
        return;
    }

    try {
        await sendToOwnAccount(sock, phone, {
            text: sessionId
        });

        console.log(`✅ Session ID sent to ${cleanPhone(phone)}`);
    } catch (error) {
        console.error("⚠️ Session ID text failed:", error.message);

        await sendToOwnAccount(sock, phone, {
            document: Buffer.from(sessionId, "utf8"),
            mimetype: "text/plain",
            fileName: "PRIMACY-SPX-SESSION.txt",
            caption: "🔐 *PRIMACY SPX ULTRA SESSION ID*\n\nKeep this file private. Anyone with this session can access the linked WhatsApp account."
        });

        console.log(`✅ Session ID document sent to ${cleanPhone(phone)}`);
    }
}

module.exports = {
    sendWelcome,
    sendSessionId
};
                       
