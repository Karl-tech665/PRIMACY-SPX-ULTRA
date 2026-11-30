'use strict';

const { BufferJSON } = require('@whiskeysockets/baileys');
const config = require('../config/config');
const { formatUptime, getRAMUsage, readImage, box } = require('./helpers');

// Send the welcome message after successful pairing
async function sendWelcome(sock, phone, commands) {
    const jid = phone + '@s.whatsapp.net';
    const total = new Set(commands.values()).size;
    const ram = getRAMUsage();

    const caption = box(config.BOT_NAME, [
        '❄️  *CONNECTION SUCCESSFUL*  ❄️',
        '',
        '🎄 *PRIMACY SPX ULTRA IS ONLINE*',
        '',
        `📱 *Connected Number:* ${phone}`,
        `🔑 *Command Prefix:* ${config.PREFIX}`,
        `📦 *Available Commands:* ${total}`,
        `🧠 *RAM Usage:* ${ram.used}MB / ${ram.total}MB`,
        `⏱️ *Uptime:* ${formatUptime()}`,
        '',
        '╭─────〔 ❄️ QUICK START ❄️ 〕',
        `│`,
        `│  Type *${config.PREFIX}menu*`,
        `│  to explore all available commands.`,
        `│`,
        '╰────────────────────',
        '',
        '🎅 Your WhatsApp assistant is connected and ready!',
        '✨ Enjoy the PRIMACY experience.',
        '',
        `❄️ *Powered by ${config.FOOTER_BRAND}* ❄️`
    ]) + '\n\n🎄 Merry Christmas & Happy Holidays!';

    // Use the configured menu logo as the welcome image
    const img = readImage(config.MENU_IMAGE);

    if (img) {
        try {
            await sock.sendMessage(jid, {
                image: img,
                caption
            });
            return;
        } catch (error) {
            console.log('⚠️ Welcome image failed:', error.message);
        }
    }

    // Text fallback if the image is unavailable
    await sock.sendMessage(jid, { text: caption });
}

// Send the session ID separately after connection
async function sendSessionId(sock, phone, creds) {
    const jid = phone + '@s.whatsapp.net';

    const sessionId =
        'PRIMACY-SPX:~' +
        Buffer.from(
            JSON.stringify(creds, BufferJSON.replacer)
        ).toString('base64');

    await sock.sendMessage(jid, {
        text: sessionId
    });
}

module.exports = {
    sendWelcome,
    sendSessionId
};
