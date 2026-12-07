"use strict";

// Tiny shared cache: message id -> { buffer, type, node, sender, chat }
// Used so .vv can retrieve view-once media that was downloaded the instant
// it arrived, instead of trying to re-download it later (see comment in
// index.js's rememberMsg for why that re-download can fail).

const CACHE = new Map();
const MAX_ENTRIES = 200;

function remember(id, data) {
    if (!id) return;

    CACHE.set(id, { ...data, cachedAt: Date.now() });

    if (CACHE.size > MAX_ENTRIES) {
        CACHE.delete(CACHE.keys().next().value);
    }
}

function get(id) {
    return id ? CACHE.get(id) : undefined;
}

module.exports = { remember, get };
