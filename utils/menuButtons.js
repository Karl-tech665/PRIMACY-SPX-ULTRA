"use strict";

/*
 * Menu buttons.
 *
 *  - sendMenuWithButtons(): the style-1 menu card (picture, text, and the
 *    OPEN REPO / PING buttons) built straight from Baileys.
 *  - attachMenuButtons(): makes the PING button work when someone taps it.
 *    (The main message handler only reads typed text, so taps need this.)
 */

const PING_ID = "primacy_menu_ping";

const attached = new WeakSet();

function isGroupJid(jid) {
    return String(jid || "").endsWith("@g.us");
}

async function sendMenuWithButtons(sock, from, quoted, { image, body, footer, repoUrl }) {
    const {
        generateWAMessageFromContent,
        prepareWAMessageMedia,
        proto
    } = require("@whiskeysockets/baileys");

    const media = await prepareWAMessageMedia(
        { image },
        { upload: sock.waUploadToServer }
    );

    const buttons = [
        {
            name: "cta_url",
            buttonParamsJson: JSON.stringify({
                display_text: "🔗 OPEN REPO",
                url: repoUrl,
                merchant_url: repoUrl
            })
        },
        {
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({
                display_text: "📍 PING",
                id: PING_ID
            })
        }
    ];

    const content = {
        viewOnceMessage: {
            message: {
                messageContextInfo: {
                    deviceListMetadata: {},
                    deviceListMetadataVersion: 2
                },
                interactiveMessage: proto.Message.InteractiveMessage.create({
                    body: proto.Message.InteractiveMessage.Body.create({ text: body }),
                    footer: proto.Message.InteractiveMessage.Footer.create({ text: footer }),
                    header: proto.Message.InteractiveMessage.Header.create({
                        ...media,
                        hasMediaAttachment: true
                    }),
                    nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                        buttons
                    })
                })
            }
        }
    };

    const waMessage = generateWAMessageFromContent(from, content, {
        quoted,
        userJid: sock.user.id
    });

    const additionalNodes = [
        {
            tag: "biz",
            attrs: {},
            content: [
                {
                    tag: "interactive",
                    attrs: { type: "native_flow", v: "1" },
                    content: [
                        { tag: "native_flow", attrs: { v: "9", name: "mixed" } }
                    ]
                }
            ]
        }
    ];

    if (!isGroupJid(from)) {
        additionalNodes.push({ tag: "bot", attrs: { biz_bot: "1" } });
    }

    await sock.relayMessage(from, waMessage.message, {
        messageId: waMessage.key.id,
        additionalNodes
    });

    return waMessage;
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

module.exports = { sendMenuWithButtons, attachMenuButtons, PING_ID };
