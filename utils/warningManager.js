
"use strict";

const database = require("../database");
const config = require("../config");

const DEFAULT_MAX_WARNINGS = 3;

function getMaxWarnings(group, override) {
    let settings = {};

    try {
        settings = group
            ? database.getGroupSettings(group) || {}
            : {};
    } catch (error) {
        console.error("[WARNING MANAGER] Settings read failed:", error.message);
    }

    const candidates = [
        override,
        settings.maxWarnings,
        config.maxWarnings,
        DEFAULT_MAX_WARNINGS
    ];

    for (const candidate of candidates) {
        const value = Number(candidate);

        if (Number.isFinite(value) && value > 0) {
            return Math.floor(value);
        }
    }

    return DEFAULT_MAX_WARNINGS;
}

function getUserNumber(jid) {
    return String(jid || "")
        .split("@")[0]
        .split(":")[0];
}

function buildWarningText(user, reason, count, maxWarnings) {
    const number = getUserNumber(user);
    const total = Math.max(1, Number(maxWarnings) || DEFAULT_MAX_WARNINGS);
    const current = Math.max(0, Number(count) || 0);
    const remaining = Math.max(0, total - current);
    const label = String(reason || "GROUP RULE VIOLATION");

    return [
        "╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣",
        `┃ 𝐖𝐀𝐑𝐍𝐈𝐍𝐆⚠ ${label.toUpperCase()} ❌`,
        "┃",
        `┃ @${number}, this is not allowed here.`,
        `┃ Reason: ${label}`,
        `┃ Warnings: ${current}/${total}`,
        `┃ Remaining warns: ${remaining}`,
        "╰━━━━━━━━━━━━━━━━⬣",
        "",
        "> Powered by ⚜️PRIME⚜️"
    ].join("\n");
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

    const warningReason = String(
        reason || "Group rule violation"
    );

    let warningData;

    try {
        warningData = database.addWarning(
            group,
            user,
            warningReason
        );
    } catch (error) {
        console.error(
            "[WARNING MANAGER] Could not save warning:",
            error
        );

        return {
            success: false,
            error: "Could not save warning."
        };
    }

    const count = Number(warningData?.count) || 0;
    const remaining = Math.max(0, maxWarnings - count);

    if (count >= maxWarnings) {
        let removed = false;
        let removalError = null;

        try {
            await sock.groupParticipantsUpdate(
                group,
                [user],
                "remove"
            );

            removed = true;
        } catch (error) {
            removalError = error;

            console.error(
                "[WARNING MANAGER] Could not remove member:",
                error
            );
        }

        if (removed) {
            try {
                database.clearWarnings(group, user);
            } catch (error) {
                console.error(
                    "[WARNING MANAGER] Could not clear warnings:",
                    error
                );
            }
        }

        const number = getUserNumber(user);

        const message = removed
            ? [
                "╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣",
                "┃ 🚫 𝐖𝐀𝐑𝐍𝐈𝐍𝐆 𝐋𝐈𝐌𝐈𝐓 𝐑𝐄𝐀𝐂𝐇𝐄𝐃",
                "┃",
                `┃ @${number} has been removed from the group.`,
                `┃ Reason: ${warningReason}`,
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
                "┃ Make the bot a group admin to enable removal.",
                `┃ Warnings: ${count}/${maxWarnings}`,
                "╰━━━━━━━━━━━━━━━━⬣",
                "",
                "> Powered by ⚜️PRIME⚜️"
            ].join("\n");

        try {
            await sock.sendMessage(group, {
                text: message,
                mentions: [user]
            });
        } catch (error) {
            console.error(
                "[WARNING MANAGER] Could not send limit message:",
                error
            );
        }

        return {
            success: true,
            removed,
            count,
            remaining: 0,
            maxWarnings,
            error: removalError?.message || null
        };
    }

    try {
        await sock.sendMessage(group, {
            text: buildWarningText(
                user,
                warningReason,
                count,
                maxWarnings
            ),
            mentions: [user]
        });
    } catch (error) {
        console.error(
            "[WARNING MANAGER] Could not send warning:",
            error
        );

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
    getMaxWarnings,
    buildWarningText
};
