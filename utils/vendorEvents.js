"use strict";

const { commands } = require("./commandLoader");
const settingsStore = require("./settingsStore");
const config = require("../config/config");

const attachedSockets = new WeakSet();

function getVendorCommands() {
    return [
        ...new Set(commands.values())
    ].filter(command =>
        command &&
        command.__primacyAdapted === true
    );
}

async function invoke(command, method, ...args) {
    if (typeof command?.[method] !== "function") {
        return undefined;
    }

    try {
        return await command[method].call(command, ...args);
    } catch (error) {
        console.error(
            `[PRIMACY EVENTS] ${method} failed in ${
                command.name || command.command || "vendor command"
            }:`,
            error.message
        );

        return undefined;
    }
}

function getPhone(sock) {
    return String(sock?.user?.id || "")
        .split("@")[0]
        .split(":")[0];
}

function getPrefix(sock) {
    const phone = getPhone(sock);

    if (phone) {
        const saved = settingsStore.get(`${phone}_prefix`, null);

        if (saved) return saved;
    }

    return config.PREFIX || ".";
}

function unwrapMessage(message) {
    if (!message) return {};

    return (
        message.ephemeralMessage?.message ||
        message.viewOnceMessageV2Extension?.message ||
        message.viewOnceMessageV2?.message ||
        message.viewOnceMessage?.message ||
        message.documentWithCaptionMessage?.message ||
        message
    );
}

function getMessageText(msg) {
    const message = unwrapMessage(msg?.message);

    return (
        message.conversation ||
        message.extendedTextMessage?.text ||
        message.imageMessage?.caption ||
        message.videoMessage?.caption ||
        message.documentMessage?.caption ||
        message.buttonsResponseMessage?.selectedButtonId ||
        message.listResponseMessage?.singleSelectReply?.selectedRowId ||
        message.templateButtonReplyMessage?.selectedId ||
        ""
    ).trim();
}

function getSender(msg) {
    const from = msg?.key?.remoteJid || "";

    return (
        msg?.key?.participant ||
        from
    );
}

function getParticipantJid(participant) {
    if (typeof participant === "string") {
        return participant;
    }

    return (
        participant?.id ||
        participant?.jid ||
        participant?.lid ||
        ""
    );
}

async function getGroupMetadata(sock, from) {
    if (!from || !from.endsWith("@g.us")) {
        return null;
    }

    try {
        return await sock.groupMetadata(from);
    } catch (error) {
        console.error(
            "[PRIMACY EVENTS] Could not get group metadata:",
            error.message
        );

        return null;
    }
}

/* ─────────────────────────────────────────────
   MESSAGE STORAGE
───────────────────────────────────────────── */

async function storeMessages(vendorCommands, messages) {
    for (const msg of messages) {
        if (!msg?.key) continue;

        for (const command of vendorCommands) {
            await invoke(command, "storeMessage", msg);
            await invoke(command, "storeStatusMessage", msg);
        }
    }
}

/* ─────────────────────────────────────────────
   GROUP MESSAGE HANDLERS
───────────────────────────────────────────── */

async function handleGroupMessage(
    sock,
    msg,
    vendorCommands,
    groupMetadata,
    sender,
    from
) {
    const extra = {
        sock,
        msg,
        sender,
        from,
        isGroup: true,
        groupMetadata
    };

    /*
     * Cyntron's AntiBot and AntiTagAdmins handlers.
     *
     * Actual signatures:
     * handleMessage(sock, msg, groupMetadata)
     * handleMessage(sock, msg, groupMetadata, sender, from)
     */

    for (const command of vendorCommands) {
        await invoke(
            command,
            "handleMessage",
            sock,
            msg,
            groupMetadata,
            sender,
            from
        );
    }

    /* Anti-forward protection */

    let actioned = false;

    for (const command of vendorCommands) {
        const result = await invoke(
            command,
            "handleAntiforward",
            sock,
            msg,
            groupMetadata
        );

        if (result === true) {
            actioned = true;
        }
    }

    if (actioned) return true;

    /* Anti-spam protection */

    for (const command of vendorCommands) {
        const result = await invoke(
            command,
            "handleAntispam",
            sock,
            msg,
            groupMetadata
        );

        if (result === true) {
            actioned = true;
        }
    }

    if (actioned) return true;

    /* Anti-view-once */

    for (const command of vendorCommands) {
        const result = await invoke(
            command,
            "handleAntiviewonce",
            sock,
            msg
        );

        if (result === true) {
            actioned = true;
        }
    }

    if (actioned) return true;

    /* Tic-Tac-Toe */

    const text = getMessageText(msg);

    if (text && !text.startsWith(getPrefix(sock))) {
        for (const command of vendorCommands) {
            const result = await invoke(
                command,
                "handleTicTacToeMove",
                sock,
                msg,
                extra
            );

            if (result === true) {
                return true;
            }
        }
    }

    return false;
}

/* ─────────────────────────────────────────────
   AUTOMATIC CHATBOT
───────────────────────────────────────────── */

async function handleAutomaticReplies(
    sock,
    msg,
    vendorCommands
) {
    if (msg?.key?.fromMe) return;

    const from = msg?.key?.remoteJid || "";

    if (
        !from ||
        from === "status@broadcast" ||
        from.endsWith("@newsletter")
    ) {
        return;
    }

    const text = getMessageText(msg);

    if (!text) return;

    // Never let the automatic chatbot intercept commands.
    if (text.startsWith(getPrefix(sock))) return;

    const isGroup = from.endsWith("@g.us");
    const sender = getSender(msg);

    const extra = {
        from,
        sender,
        isGroup
    };

    for (const command of vendorCommands) {
        await invoke(
            command,
            "handleAutoReply",
            sock,
            msg,
            extra
        );
    }
}

/* ─────────────────────────────────────────────
   INCOMING MESSAGE EVENTS
───────────────────────────────────────────── */

async function attachMessageEvents(sock, vendorCommands) {
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
        if (!Array.isArray(messages)) return;

        try {
            // Store incoming messages for anti-delete and anti-edit.
            await storeMessages(vendorCommands, messages);

            if (type !== "notify") return;

            for (const msg of messages) {
                try {
                    if (!msg?.key || !msg.message) continue;

                    const from = msg.key.remoteJid || "";

                    if (
                        !from ||
                        from === "status@broadcast" ||
                        from.endsWith("@newsletter")
                    ) {
                        continue;
                    }

                    const sender = getSender(msg);
                    const isGroup = from.endsWith("@g.us");

                    // Status-saving reply handler.
                    for (const command of vendorCommands) {
                        await invoke(
                            command,
                            "handleStatusReply",
                            sock,
                            msg
                        );
                    }

                    if (msg.key.fromMe) continue;

                    if (isGroup) {
                        const metadata = await getGroupMetadata(
                            sock,
                            from
                        );

                        const actioned = await handleGroupMessage(
                            sock,
                            msg,
                            vendorCommands,
                            metadata,
                            sender,
                            from
                        );

                        if (actioned) continue;
                    } else {
                        // Private-message chatbot handling.
                        await handleAutomaticReplies(
                            sock,
                            msg,
                            vendorCommands
                        );

                        continue;
                    }

                    // Group automatic chatbot replies.
                    await handleAutomaticReplies(
                        sock,
                        msg,
                        vendorCommands
                    );

                } catch (error) {
                    console.error(
                        "[PRIMACY EVENTS] Incoming message error:",
                        error.message
                    );
                }
            }
        } catch (error) {
            console.error(
                "[PRIMACY EVENTS] Message event error:",
                error.message
            );
        }
    });
}

/* ─────────────────────────────────────────────
   MESSAGE UPDATE EVENTS
───────────────────────────────────────────── */

function attachMessageUpdateEvents(sock, vendorCommands) {
    sock.ev.on("messages.update", async updates => {
        if (!Array.isArray(updates)) return;

        for (const command of vendorCommands) {
            await invoke(
                command,
                "handleDelete",
                sock,
                updates
            );

            await invoke(
                command,
                "handleAntiEdit",
                sock,
                updates
            );

            await invoke(
                command,
                "handleStatusDelete",
                sock,
                updates
            );
        }
    });
}

/* ─────────────────────────────────────────────
   GROUP PARTICIPANT EVENTS
───────────────────────────────────────────── */

function attachGroupEvents(sock, vendorCommands) {
    sock.ev.on("group-participants.update", async event => {
        if (!event?.id || !Array.isArray(event.participants)) {
            return;
        }

        const groupId = event.id;
        const actor = event.author || null;

        for (const participant of event.participants) {
            const target = getParticipantJid(participant);

            if (!target) continue;

            for (const command of vendorCommands) {
                if (event.action === "add") {
                    await invoke(
                        command,
                        "handleGroupJoin",
                        sock,
                        groupId,
                        target
                    );
                }

                if (event.action === "promote") {
                    await invoke(
                        command,
                        "handlePromote",
                        sock,
                        groupId,
                        actor,
                        target
                    );
                }

                if (event.action === "demote") {
                    await invoke(
                        command,
                        "handleDemote",
                        sock,
                        groupId,
                        actor,
                        target
                    );
                }
            }
        }
    });
}

/* ─────────────────────────────────────────────
   ATTACH ALL VENDOR EVENTS
───────────────────────────────────────────── */

function attachVendorEvents(sock) {
    if (!sock?.ev || attachedSockets.has(sock)) {
        return false;
    }

    attachedSockets.add(sock);

    const vendorCommands = getVendorCommands();

    if (!vendorCommands.length) {
        console.warn(
            "[PRIMACY EVENTS] No adapted vendor commands found."
        );

        return false;
    }

    attachMessageEvents(sock, vendorCommands);
    attachMessageUpdateEvents(sock, vendorCommands);
    attachGroupEvents(sock, vendorCommands);

    console.log(
        `[PRIMACY EVENTS] Event handlers attached for ${vendorCommands.length} vendor commands.`
    );

    return true;
}

module.exports = {
    attachVendorEvents
};
