"use strict";

/*
 * Menu buttons.
 *
 *  - sendMenuWithButtons(): the style-1 menu card (picture, text, and the
 *    OPEN REPO / PING buttons), sent with gifted-btns.
 *  - attachMenuButtons(): makes the PING button work when someone taps it.
 *    (The main message handler only reads typed text, so taps need this.)
 *  - verifiedQuote(): the "WhatsApp Business ✓ / Contact: <name>" bubble
 *    shown above the menu.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const PING_ID = "primacy_menu_ping";

const attached = new WeakSet();

// The "WhatsApp Business ✓ / Contact: <name>" bubble shown above the menu.
function verifiedQuote(name, phone) {
    const number = String(phone || "0").replace(/\D/g, "") || "0";

    const vcard = [
        "BEGIN:VCARD",
        "VERSION:3.0",
        `N:;${name};;;`,
        `FN:${name}`,
        `ORG:${name};`,
        `TEL;type=CELL;type=VOICE;waid=${number}:+${number}`,
        `X-WA-BIZ-NAME:${name}`,
        `X-WA-BIZ-DESCRIPTION:${name}`,
        "END:VCARD"
    ].join("\n");

    return {
        key: {
            remoteJid: "status@broadcast",
            fromMe: false,
            participant: "13135550002@s.whatsapp.net",
            id: "PRIMACY-MENU-QUOTE"
        },
        message: {
            contactMessage: {
                displayName: name,
                vcard
            }
        }
    };
}

function isGroupJid(jid) {
    return String(jid || "").endsWith("@g.us");
}

// gifted-btns wants a file path or URL for the picture, so a Buffer is saved first.
function imageSource(image) {
    if (image && typeof image === "object" && image.url) return { url: image.url };

    const file = path.join(os.tmpdir(), "primacy-menu-image.jpg");
    fs.writeFileSync(file, image);

    return { url: file };
}

async function sendMenuWithButtons(sock, from, quoted, { image, body, footer, repoUrl }) {
    // Same button library the rest of the bot already uses.
    const { sendButtons } = require("gifted-btns");

    await sendButtons(sock, from, {
        title: "",
        text: body,
        footer,
        image: imageSource(image),
        buttons: [
            {
                name: "cta_url",
                buttonParamsJson: JSON.stringify({
                    display_text: "🔗 OPEN REPO",
                    url: repoUrl
                })
            },
            {
                id: PING_ID,
                text: "📍 PING"
            }
        ]
    }, { quoted });

    console.log("[PRIMACY] Style 1 menu sent with buttons");
}

function getTapId(message) {
    const m = message?.message;
    if (!m) return null;

    const raw =
        m.buttonsResponseMessage?.selectedButtonId ||
        m.templateButtonReplyMessage?.selectedId ||
        m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson ||
        null;

    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw);
        return parsed?.id || null;
    } catch {
        return String(raw);
    }
}

function attachMenuButtons(sock) {
    if (!sock?.ev || attached.has(sock)) return false;
    attached.add(sock);

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
        if (type && type !== "notify") return;

        for (const message of messages || []) {
            try {
                if (getTapId(message) !== PING_ID) continue;

                const { commands } = require("./commandLoader");
                const ping = commands.get("ping");
                if (!ping) continue;

                const from = message.key.remoteJid;
                const isGroup = isGroupJid(from);
                const fromMe = Boolean(message.key.fromMe);
                const phone = String(sock.user?.id || "").split(":")[0].split("@")[0];

                const sender = fromMe
                    ? `${phone}@s.whatsapp.net`
                    : (isGroup ? (message.key.participant || from) : from);

                // Goes through the normal mode guard, so private mode still applies.
                await ping.execute(sock, from, [], message, {
                    commands,
                    sender,
                    isGroup,
                    fromMe,
                    sessionOwner: phone,
                    pushName: message.pushName || ""
                });
            } catch (error) {
                console.error("[PRIMACY] Menu button error:", error.message);
            }
        }
    });

    return true;
}

module.exports = { sendMenuWithButtons, attachMenuButtons, verifiedQuote, PING_ID };
