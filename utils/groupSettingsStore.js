
"use strict";

// Keep the command-facing group settings API, but store every setting in
// the same database used by the protection engine.
const database = require("../database");

function get(jid, key, fallback = undefined) {
    if (!jid || !key) return fallback;

    try {
        const settings = database.getGroupSettings(jid) || {};

        return Object.prototype.hasOwnProperty.call(settings, key)
            ? settings[key]
            : fallback;
    } catch (error) {
        console.error("[GROUP SETTINGS] Read failed:", error.message);
        return fallback;
    }
}

function set(jid, key, value) {
    if (!jid || !key) return false;

    try {
        return database.updateGroupSettings(jid, {
            [key]: value
        });
    } catch (error) {
        console.error("[GROUP SETTINGS] Write failed:", error.message);
        return false;
    }
}

module.exports = { get, set };
