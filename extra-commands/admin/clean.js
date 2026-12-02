/**
 * PRIMACY SPX ULTRA - Clean Command
 * Delete recent messages from a group.
 */

"use strict";

const vendorStore = require("../../index");

module.exports = {
    name: "clean",
    aliases: ["purge", "clear"],
    category: "admin",
    description: "Delete recent messages from a group",
    usage: ".clean <number>",
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: true,

    async execute(sock, msg, args, extra) {
        try {
            const count = Number.parseInt(args[0], 10);

            if (!Number.isInteger(count) || count < 1 || count > 100) {
                return extra.reply(
                    "❌ Please enter a valid number between 1 and 100."
                );
            }

            const jid = extra.from;

            const msgs = vendorStore.store.messages[jid];

            if (!msgs || Object.keys(msgs).length === 0) {
                return extra.reply("❌ No stored messages found.");
            }

            const quotedMessage =
                msg.message?.extendedTextMessage?.contextInfo
                    ?.quotedMessage;

            const quotedParticipant =
                msg.message?.extendedTextMessage?.contextInfo
                    ?.participant;

            let messagesToDelete = [];

            // Delete messages from the replied-to participant.
            if (quotedMessage && quotedParticipant) {
                messagesToDelete = Object.values(msgs)
                    .filter(message => {
                        const sender =
                            message.key.participant ||
                            message.key.remoteJid;

                        return sender === quotedParticipant;
                    })
                    .sort(
                        (a, b) =>
                            (b.messageTimestamp || 0) -
                            (a.messageTimestamp || 0)
                    )
                    .slice(0, count);
            } else {
                // Delete the most recent messages in the group.
                messagesToDelete = Object.values(msgs)
                    .sort(
                        (a, b) =>
                            (b.messageTimestamp || 0) -
                            (a.messageTimestamp || 0)
                    )
                    .slice(0, count);
            }

            if (!messagesToDelete.length) {
                return extra.reply(
                    "❌ No matching messages were found."
                );
            }

            let deleted = 0;

            for (const message of messagesToDelete) {
                try {
                    if (!message?.key) continue;

                    await sock.sendMessage(jid, {
                        delete: message.key
                    });

                    deleted++;

                    await new Promise(resolve =>
                        setTimeout(resolve, 300)
                    );
                } catch (error) {
                    console.error(
                        "[PRIMACY CLEAN] Delete failed:",
                        error.message
                    );
                }
            }

            return extra.reply(
                `🧹 Successfully deleted ${deleted} message(s).`
            );

        } catch (error) {
            console.error("[PRIMACY CLEAN] Error:", error);

            return extra.reply(
                "❌ Failed to clean messages."
            );
        }
    }
};
