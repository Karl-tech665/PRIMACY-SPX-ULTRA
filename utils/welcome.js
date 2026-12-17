"use strict";

const {
    BufferJSON,
    jidNormalizedUser
} = require("@whiskeysockets/baileys");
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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// A brand-new link can answer "bad-request" for the first moments while
// WhatsApp finishes setting up the new device, so delivery is tried again a
// few times (about 50 seconds in total) before giving up.
const RETRY_WAITS_MS = [0, 5000, 15000, 30000];

// Every address the account can be reached on. WhatsApp's newer "LID" address
// is included because some accounts only accept that one. Device numbers
// (":14") are stripped, because a send to an address that has one is refused.
function getRecipients(sock, phone) {
    const recipients = [];

    const add = value => {
        try {
            const jid = value ? jidNormalizedUser(value) : null;

            if (jid) recipients.push(jid);
        } catch (error) {
            // Ignore addresses that cannot be read.
        }
    };

    const ownNumber = cleanPhone(sock?.user?.id);

    if (ownNumber) add(`${ownNumber}@s.whatsapp.net`);

    const number = cleanPhone(phone);

    if (number) add(`${number}@s.whatsapp.net`);

    if (sock?.user?.lid) add(sock.user.lid);

    return [...new Set(recipients)];
}

function connectionClosed(sock) {
    return Boolean(sock?.ws) && sock.ws.isOpen === false;
}

// Sends one message. Each round tries every address (and every content
// variant, for example picture first, then plain text); the first success wins.
async function sendToAccount(sock, phone, contents, waits = RETRY_WAITS_MS) {
    const variants = Array.isArray(contents) ? contents : [contents];
    const recipients = getRecipients(sock, phone);

    if (!recipients.length) {
        throw new Error("No valid WhatsApp recipient was found.");
    }

    // Lets WhatsApp look the account up first (this also teaches Baileys the
    // account's other address). Not required, so failures are ignored.
    try {
        await sock.onWhatsApp(...recipients.filter(jid => jid.endsWith("@s.whatsapp.net")));
    } catch (error) {
        // Ignore lookup problems.
    }

    let lastError = null;

    for (let round = 0; round < waits.length; round++) {
        if (waits[round]) await sleep(waits[round]);

        if (connectionClosed(sock)) {
            throw new Error("The WhatsApp connection closed before the message could be delivered.");
        }

        for (const content of variants) {
            for (const jid of recipients) {
                try {
                    return await sock.sendMessage(jid, content);
                } catch (error) {
                    lastError = error;
                }
            }
        }

        console.error(
            `⚠️ Delivery attempt ${round + 1}/${waits.length} failed: ${lastError?.message || lastError}` +
            (round + 1 < waits.length ? ` - trying again in ${waits[round + 1] / 1000}s` : "")
        );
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
        `⏱️ *Uptime:* ${formatUptime(phone)}`,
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

async function sendWelcome(sock, phone, commands, options = {}) {
    const caption = buildWelcomeMessage(phone, commands);
    const image = readImage(config.MENU_IMAGE);

    if (!image) {
        console.error(
            `⚠️ Welcome image not found: ${config.MENU_IMAGE}`
        );
    }

    const variants = image
        ? [{ image, caption }, { text: caption }]
        : [{ text: caption }];

    try {
        await sendToAccount(sock, phone, variants, options.waits);

        console.log(
            `✅ Welcome message sent to ${cleanPhone(phone)}`
        );

        return true;
    } catch (error) {
        console.error(
            `❌ Welcome message could not be delivered to ${cleanPhone(phone)}: ${error?.message || error}`
        );

        return false;
    }
}

async function sendSessionId(sock, phone, creds, options = {}) {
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
            }, options.waits);
        } else {
            await sendToAccount(sock, phone, {
                document: Buffer.from(sessionId, "utf8"),
                mimetype: "text/plain",
                fileName: "PRIMACY-SPX-SESSION.txt",
                caption: warning
            }, options.waits);
        }

        console.log(
            `✅ Session ID sent to ${cleanPhone(phone)}`
        );

        return true;
    } catch (error) {
        console.error(
            `❌ Session ID could not be delivered: ${error?.message || error}`
        );

        return false;
    }
}

module.exports = {
    sendWelcome,
    sendSessionId
};
