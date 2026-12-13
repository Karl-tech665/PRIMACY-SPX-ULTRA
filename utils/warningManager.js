
"use strict";

const database = require("../database");
const config = require("../config/config");

const DEFAULT_MAX_WARNINGS = 3;

function getMaxWarnings(group, override) {
    const settings = database.getGroupSettings(group) || {};
    const configured =
        Number(override) ||
        Number(settings.maxWarnings) ||
        Number(config.maxWarnings) ||
        DEFAULT_MAX_WARNINGS;

    return Number.isFinite(configured) && configured > 0
        ? Math.floor(configured)
        : DEFAULT_MAX_WARNINGS;
}

function getUserNumber(jid) {
    return String(jid || "")
        .split("@")[0]
        .split(":")[0];
}

async function issueWarning(sock, group, user, reason, options = {}) {
    if (!sock || !group || !user) {
        return {
            success: false,
            error: "Missing socket, group, or user."
        };
    }

    const maxWarnings = getMaxWarnings(
        group,
        options.maxWarnings
    );

    let warningData;

    try {
        warningData = database.addWarning(
            group,
            user,
            String(reason || "Group rule violation")
        );
    } catch (error) {
        console.error("[WARNING MANAGER] Database error:", error.message);

        return {
            success: false,
            error: "Could not save warning."
        };
    }

    const count = Number(warningData?.count) || 0;
    const remaining = Math.max(0, maxWarnings - count);
    const number = getUserNumber(user);

    if (count >= maxWarnings) {
        let removed = false;

        try {
            await sock.groupParticipantsUpdate(
                group,
                [user],
                "remove"
            );

            removed = true;
        } catch (error) {
            console.error("[WARNING MANAGER] Removal failed:", error.message);
        }

        if (removed) {
            try {
                database.clearWarnings(group, user);
            } catch (error) {
                console.error("[WARNING MANAGER] Warning reset failed:", error.message);
            }
        }

        const text = removed
            ? [
                "╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣",
                "┃ 🚫 𝐖𝐀𝐑𝐍𝐈𝐍𝐆 𝐋𝐈𝐌𝐈𝐓 𝐑𝐄𝐀𝐂𝐇𝐄𝐃",
                "┃",
                `┃ @${number} has been removed from the group.`,
                `┃ Reason: ${reason || "Group rule violation"}`,
                `┃ Warnings: ${count}/${maxWarnings}`,
                "╰━━━━━━━━━━━━━━━━⬣",
                "",
                "> Powered by ⚜️PRIME⚜️"
            ].join("\n")
            : [
                "╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣",
                "┃ ⚠️ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆 𝐋𝐈𝐌𝐈𝐓 𝐑𝐄𝐀𝐂𝐇𝐄𝐃",
                "┃",
                `┃ @${number} reached the warning limit.`,
                "┃ I could not remove this member.",
                "┃ Please make the bot a group admin.",
                `┃ Warnings: ${count}/${maxWarnings}`,
                "╰━━━━━━━━━━━━━━━━⬣",
                "",
                "> Powered by ⚜️PRIME⚜️"
            ].join("\n");

        await sock.sendMessage(group, {
            text,
            mentions: [user]
        });

        return {
            success: true,
            removed,
            count,
            remaining: 0,
            maxWarnings
        };
    }

    const text = [
        "╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣",
        `┃ ⚠️ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆: ${String(reason || "RULE VIOLATION").toUpperCase()}`,
        "┃",
        `┃ @${number}, this is not allowed here.`,
        `┃ Reason: ${reason || "Group rule violation"}`,
        `┃ Warnings: ${count}/${maxWarnings}`,
        `┃ Remaining warns: ${remaining}`,
        "╰━━━━━━━━━━━━━━━━⬣",
        "",
        "> Powered by ⚜️PRIME⚜️"
    ].join("\n");

    try {
        await sock.sendMessage(group, {
            text,
            mentions: [user]
        });
    } catch (error) {
        console.error("[WARNING MANAGER] Message send failed:", error.message);

        return {
            success: false,
            error: "Warning was saved, but its message could not be sent.",
            count,
            remaining,
            maxWarnings
        };
    }

    return {
        success: true,
        removed: false,
        count,
        remaining,
        maxWarnings
    };
}

module.exports = {
    issueWarning,
    getMaxWarnings
};
