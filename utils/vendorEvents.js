const { commands } = require("./commandLoader");

const attachedSockets = new WeakSet();

function getVendorCommands() {
    return [
        ...new Set(commands.values())
    ].filter(command =>
        command &&
        command.__primacyAdapted === true
    );
}

async function invoke(command, handlerName, ...args) {
    if (typeof command?.[handlerName] !== "function") {
        return undefined;
    }

    try {
        return await command[handlerName].call(command, ...args);
    } catch (error) {
        console.error(
            `[PRIMACY EVENTS] ${handlerName} failed:`,
            error.message
        );

        return undefined;
    }
}

function getMessageText(msg) {
    const raw = msg?.message || {};

    const content =
        raw.ephemeralMessage?.message ||
        raw.viewOnceMessageV2?.message ||
        raw.viewOnceMessageV2Extension?.message ||
        raw.viewOnceMessage?.message ||
        raw;

    return (
        content.conversation ||
        content.extendedTextMessage?.text ||
        content.imageMessage?.caption ||
        content.videoMessage?.caption ||
        content.documentMessage?.caption ||
        ""
    ).trim();
}

function getSender(msg) {
    return (
        msg?.key?.participant ||
        msg?.key?.remoteJid ||
        ""
    );
}

async function attachVendorEvents(sock) {
    if (!sock?.ev || attachedSockets.has(sock)) {
        return false;
    }

    attachedSockets.add(sock);

    const vendorCommands = getVendorCommands();

    if (!vendorCommands.length) {
        console.log("[PRIMACY EVENTS] No vendor event handlers found.");
        return false;
    }

    console.log(
        `[PRIMACY EVENTS] Connected ${vendorCommands.length} vendor modules.`
    );

    /* ─────────────────────────────────────
       NEW AND INCOMING MESSAGES
    ───────────────────────────────────── */

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
        if (!Array.isArray(messages)) return;

        // Store messages for anti-delete, anti-edit and status recovery.
        for (const msg of messages) {
            for (const command of vendorCommands) {
                await invoke(command, "storeMessage", msg);
                await invoke(command, "storeStatusMessage", msg);
            }
        }

        if (type !== "notify") return;

        for (const msg of messages) {
            try {
                if (!msg?.key || !msg.message) continue;

                const from = msg.key.remoteJid;

                if (!from) continue;

                const isGroup = from.endsWith("@g.us");
                const isStatus = from === "status@broadcast";
                const isNewsletter = from.endsWith("@newsletter");
                const fromMe = Boolean(msg.key.fromMe);

                const sender = getSender(msg);

                // Status replies are processed even though status chats
                // are excluded from normal command processing.
                for (const command of vendorCommands) {
                    await invoke(
                        command,
                        "handleStatusReply",
                        sock,
                        msg
                    );
                }

                if (isStatus || isNewsletter) continue;

                /* Group metadata */

                let groupMetadata = null;

                if (isGroup) {
                    try {
                        groupMetadata = await sock.groupMetadata(from);
                    } catch (error) {
                        groupMetadata = null;
                    }
                }

                /* Anti-forward and anti-spam */

                if (isGroup && !fromMe) {
                    let actioned = false;

                    for (const command of vendorCommands) {
                        const forwarded = await invoke(
                            command,
                            "handleAntiforward",
                            sock,
                            msg,
                            groupMetadata
                        );

                        if (forwarded === true) {
                            actioned = true;
                        }

                        const spam = await invoke(
                            command,
                            "handleAntispam",
                            sock,
                            msg,
                            groupMetadata
                        );

                        if (spam === true) {
                            actioned = true;
                        }
                    }

                    if (actioned) continue;
                }

                /* Anti-view-once */

                if (isGroup && !fromMe) {
                    let revealed = false;

                    for (const command of vendorCommands) {
                        const result = await invoke(
                            command,
                            "handleAntiviewonce",
                            sock,
                            msg
                        );

                        if (result === true) {
                            revealed = true;
                        }
                    }

                    if (revealed) continue;
                }

                /* Tic-Tac-Toe moves */

                const text = getMessageText(msg);

                if (
                    !fromMe &&
                    text &&
                    !text.startsWith(".")
                ) {
                    for (const command of vendorCommands) {
                        const handled = await invoke(
                            command,
                            "handleTicTacToeMove",
                            sock,
                            msg,
                            {
                                from,
                                sender,
                                isGroup
                            }
                        );

                        if (handled === true) break;
                    }
                }

                /* Automatic AI chatbot replies */

                if (!fromMe) {
                    const prefix = process.env.PREFIX || ".";

                    if (!text.startsWith(prefix)) {
                        for (const command of vendorCommands) {
                            await invoke(
                                command,
                                "handleAutoReply",
                                sock,
                                msg,
                                {
                                    from,
                                    sender,
                                    isGroup
                                }
                            );
                        }
                    }
                }
            } catch (error) {
                console.error(
                    "[PRIMACY EVENTS] Message event error:",
                    error.message
                );
            }
        }
    });

    /* ─────────────────────────────────────
       MESSAGE EDITS AND DELETIONS
    ───────────────────────────────────── */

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

    /* ─────────────────────────────────────
       GROUP ADMIN PROMOTIONS AND DEMOTIONS
    ───────────────────────────────────── */

    sock.ev.on("group-participants.update", async event => {
        if (!event?.id || !Array.isArray(event.participants)) {
            return;
        }

        const actor = event.author || null;

        for (const participant of event.participants) {
            const target = typeof participant === "string"
                ? participant
                : participant?.id || participant?.jid;

            if (!target) continue;

            for (const command of vendorCommands) {
                if (event.action === "promote") {
                    await invoke(
                        command,
                        "handlePromote",
                        sock,
                        event.id,
                        actor,
                        target
                    );
                }

                if (event.action === "demote") {
                    await invoke(
                        command,
                        "handleDemote",
                        sock,
                        event.id,
                        actor,
                        target
                    );
                }
            }
        }
    });

    return true;
}

module.exports = {
    attachVendorEvents
};
