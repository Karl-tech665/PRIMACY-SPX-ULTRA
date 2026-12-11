/**
 * Pair Command - Generate a pairing code for a WhatsApp number
 *
 * Calls the bot's OWN web pairing endpoint (the same one the pairing website
 * uses), so nothing leaves the machine.
 *
 * What this version fixes:
 *  - The code is now ALWAYS delivered as a plain text message first. The
 *    "Copy Code" button card is sent afterwards as a bonus, so a button
 *    problem can no longer swallow the code.
 *  - Every person gets their own pairing limit. Before, all .pair requests
 *    came from the same local address and shared one small limit.
 *  - A number that is already linked is refused. The pairing endpoint wipes
 *    an existing session for the number it is asked about, so .pair on a
 *    working number would have logged it out.
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const config = require('../../config');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The web server and this command run in the same process, so this never
// leaves the machine - it is a loopback call, not a real network request.
const LOCAL_PAIR_URL = `http://127.0.0.1:${process.env.PORT || 3000}/pair`;

const SESSION_ROOT =
  process.env.SESSION_DIR ||
  path.join(__dirname, '..', '..', 'session');

const MAX_NUMBERS_PER_COMMAND = 3;

function isAlreadyLinked(number) {
  try {
    const file = path.join(SESSION_ROOT, `user_${number}`, 'creds.json');
    if (!fs.existsSync(file)) return false;

    const creds = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Boolean(creds?.registered || creds?.me?.id);
  } catch {
    return false;
  }
}

function describeError(error) {
  const fromServer = error?.response?.data?.error;
  if (fromServer) return fromServer;
  if (error?.code === 'ECONNABORTED') return 'WhatsApp took too long to answer.';
  return error?.message || 'Service unavailable';
}

module.exports = {
  name: 'pair',
  aliases: ['paircode', 'linkdevice'],
  category: 'general',
  description: 'Generate a pairing code to link a WhatsApp number',
  usage: '.pair <number>  e.g. .pair 254712345678',

  async execute(sock, msg, args, extra) {
    const chatId = extra.from || msg.key.remoteJid;
    const react = emoji =>
      sock.sendMessage(chatId, { react: { text: emoji, key: msg.key } }).catch(() => {});
    const reply = text => sock.sendMessage(chatId, { text }, { quoted: msg });

    try {
      const q = args.join(' ').trim();

      if (!q) {
        await reply('⚠️ *Oops!* You forgot the number 😅\n\n👉 Example:\n.pair 25478467XXXX');
        return react('⚠️');
      }

      // Support comma-separated numbers, keep digits only
      const numbers = q
        .split(',')
        .map(v => v.replace(/[^0-9]/g, ''))
        .filter(v => v.length >= 6 && v.length <= 20)
        .slice(0, MAX_NUMBERS_PER_COMMAND);

      if (numbers.length === 0) {
        await reply('❌ *Invalid number format!* 🚫\n\n👉 Please use digits only (6–20 digits).');
        return react('❌');
      }

      // Each person gets their own limit (the server counts requests by this value).
      const requester = String(extra.sender || msg.key.participant || chatId)
        .split('@')[0]
        .split(':')[0]
        .replace(/\D/g, '') || 'unknown';

      for (const number of numbers) {
        const result = await sock.onWhatsApp(`${number}@s.whatsapp.net`);

        if (!result?.[0]?.exists) {
          await reply(`🚫 Number *${number}* is not registered on WhatsApp ❌`);
          await react('🚫');
          continue;
        }

        if (isAlreadyLinked(number)) {
          await reply(
            `ℹ️ *${number}* is already linked to this bot.\n\n` +
            `If you lost your session ID, send *${config.PREFIX || '.'}session* from that number.\n` +
            'To link it again, remove this bot from Linked Devices on that phone first.'
          );
          await react('ℹ️');
          continue;
        }

        await reply(`⏳ Generating code for: *${number}* 🔐`);
        await react('⏳');

        try {
          const response = await axios.post(
            LOCAL_PAIR_URL,
            { phone: number },
            {
              timeout: 60000,
              headers: {
                'Content-Type': 'application/json',
                'X-Forwarded-For': `pair-cmd-${requester}`
              }
            }
          );

          const code = response.data?.code;

          if (!code) {
            throw new Error(response.data?.error || 'Service unavailable');
          }

          // 1) The code itself, as plain text. This always arrives.
          await reply(
            `🔐 *Pairing Code for ${number}*\n\n` +
            `\`\`\`${code}\`\`\`\n\n` +
            '📲 *How to link your device:*\n' +
            '1️⃣ Open WhatsApp on your phone\n' +
            '2️⃣ Tap *Menu* (⋮) or *Settings*\n' +
            '3️⃣ Go to *Linked Devices*\n' +
            '4️⃣ Tap *Link a Device*\n' +
            '5️⃣ Tap *Link with phone number instead*\n' +
            '6️⃣ Enter the code above 👆\n\n' +
            '⏱️ _Code expires in a few minutes. Act fast!_'
          );

          await react('✅');

          // 2) A "Copy Code" button as a bonus. If it fails, nothing is lost.
          try {
            await sleep(800);
            const { sendButtons } = require('gifted-btns');

            await sendButtons(sock, chatId, {
              text: `📋 Tap to copy the code for *${number}*`,
              footer: `Powered by ${config.botName || config.BOT_NAME}`,
              buttons: [{
                name: 'cta_copy',
                buttonParamsJson: JSON.stringify({
                  display_text: '📋 Copy Code',
                  copy_code: code
                })
              }]
            }, { quoted: msg });
          } catch (buttonError) {
            console.log('Copy-code button skipped:', buttonError.message);
          }
        } catch (apiError) {
          const reason = describeError(apiError);
          console.error('Pair API Error:', reason);

          await reply(`❌ Failed to generate pairing code 😔\n\n*Reason:* ${reason}\n\nPlease try again in a moment.`);
          await react('⚠️');
        }
      }
    } catch (error) {
      console.error('Pair command error:', error.message);
      await reply('💥 Unexpected error occurred 😵\n\nPlease try again later 🙏').catch(() => {});
      await react('💥');
    }
  }
};
