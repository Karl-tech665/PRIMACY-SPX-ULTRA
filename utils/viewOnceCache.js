"use strict";

/*
 * Keeps view-once photos, videos and voice notes that the bot downloaded the
 * moment they arrived, so .vv can still send them later.
 *
 * It lives in memory only and is capped (by count, by total size and by age)
 * so it can never fill up a small free server.
 */

const MAX_ENTRIES = 100;
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

const CACHE = new Map();
let totalBytes = 0;

function sizeOf(entry) {
    return entry?.buffer?.length || 0;
}

function drop(id) {
    const entry = CACHE.get(id);

    if (entry) {
        totalBytes -= sizeOf(entry);
        CACHE.delete(id);
    }
}

function trim() {
    const now = Date.now();

    for (const [id, entry] of CACHE) {
        if (now - entry.cachedAt > MAX_AGE_MS) drop(id);
    }

    // Oldest entries are removed first (Map keeps insertion order).
    while (CACHE.size > MAX_ENTRIES || totalBytes > MAX_TOTAL_BYTES) {
        const oldest = CACHE.keys().next().value;
        if (oldest === undefined) break;
        drop(oldest);
    }
}

function remember(id, data) {
    if (!id || !data?.buffer?.length) return;

    drop(id);

    CACHE.set(id, { ...data, cachedAt: Date.now() });
    totalBytes += sizeOf(data);

    trim();
}

function get(id) {
    return id ? CACHE.get(id) : undefined;
}

module.exports = { remember, get };
