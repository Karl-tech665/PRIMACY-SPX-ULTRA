"use strict";

const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const viewOnceCache = require("./viewOnceCache");

const MAX_MESSAGES_PER_CHAT = 500;
const MAX_VIEW_ONCE_BYTES = 30 * 1024 * 1024;

const store = {
    messages: Object.create(null)
};

const quietLogger = {
    level: "silent",
    child() { return this; },
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {}
};

/* View-once capture: WhatsApp only lets us read a view-once while it is
 * fresh, so it is downloaded the moment it arrives and kept for .vv. */

function findViewOnce(message) {
    let content = message?.message;
    if (!content) return null;

    // Peel off the plain wrappers (messages typed on the owner's own phone
    // arrive inside deviceSentMessage, disappearing chats inside ephemeralMessage).
    for (let i = 0; i < 6; i++) {
        const next =
            content.deviceSentMessage?.message ||
            content.ephemeralMessage?.message ||
            content.documentWithCaptionMessage?.message ||
            null;

        if (!next) break;
        content = next;
    }

    const inner =
        content.viewOnceMessageV2?.message ||
        content.viewOnceMessageV2Extension?.message ||
        content.viewOnceMessage?.message ||
        null;

    for (const type of ["image", "video", "audio"]) {
        const key = `${type}Message`;

        if (content[key]?.viewOnce) return { type, node: content[key] };
        if (inner?.[key]) return { type, node: inner[key] };
    }

    return null;
}

function captureViewOnce(message) {
    try {
        const found = findViewOnce(message);
        const id = message?.key?.id;

        if (!found) return;

        if (!id) {
            console.log("[VV-CACHE] view-once seen but the message has no id, cannot capture.");
            return;
        }

        if (viewOnceCache.get(id)) return;

        // The node Baileys hands us here is the one straight off the wire -
        // if it has no mediaKey/url/directPath at this point, nothing
        // downstream (quoted copy included) will ever have them either.
        const hasKeys = Boolean(found.node?.mediaKey) &&
            Boolean(found.node?.url || found.node?.directPath);

        console.log(
            `[VV-CACHE] capturing ${found.type} id=${id} hasMediaKeys=${hasKeys}`
        );

        downloadMediaMessage(message, "buffer", {}, { logger: quietLogger })
            .then(buffer => {
                if (!buffer?.length) {
                    console.log(`[VV-CACHE] capture for id=${id} returned an empty buffer.`);
                    return;
                }

                if (buffer.length > MAX_VIEW_ONCE_BYTES) {
                    console.log(`[VV-CACHE] capture for id=${id} was too large (${buffer.length} bytes), skipped.`);
                    return;
                }

                viewOnceCache.remember(id, {
                    buffer,
                    type: found.type,
                    node: found.node,
                    chat: message.key.remoteJid,
                    sender: message.key.participant || message.key.remoteJid
                });

                console.log(`[VV-CACHE] saved id=${id} (${buffer.length} bytes).`);
            })
            .catch(error => {
                console.log(`[VV-CACHE] could not save view-once id=${id}:`, error.message);
            });
    } catch (error) {
        console.log("[VV-CACHE] error:", error.message);
    }
}

function saveMessage(message) {
    if (!message?.key?.id || !message?.key?.remoteJid) {
        return false;
    }

    const chatId = message.key.remoteJid;

    if (!store.messages[chatId]) {
        store.messages[chatId] = Object.create(null);
    }

    const chatMessages = store.messages[chatId];

    chatMessages[message.key.id] = message;

    const ids = Object.keys(chatMessages);

    while (ids.length > MAX_MESSAGES_PER_CHAT) {
        delete chatMessages[ids.shift()];
    }

    // Capture EVERY view-once, including the ones the owner sends from their
    // own phone. (It used to skip fromMe messages, which is why .vv failed on
    // the owner's own view-once photos: nothing had been saved for them.)
    captureViewOnce(message);

    return true;
}

function clearMessages(chatId) {
    if (chatId) {
        delete store.messages[chatId];
        return true;
    }

    store.messages = Object.create(null);
    return true;
}

module.exports = {
    store,
    saveMessage,
    clearMessages
};
