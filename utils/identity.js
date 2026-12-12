"use strict";

/**
 * Who is who in a group.
 *
 * WhatsApp now identifies the same person in more than one way: a phone number
 * (254700000000@s.whatsapp.net) and a hidden "LID" (123456789@lid). A message can
 * carry one form while the group's member list carries the other, and then a plain
 * comparison says "this person is not an admin" even though they are.
 *
 * This file collects every form a person can be known by (from the message itself,
 * from the group list, from Baileys' own mapping and from the mapping files in the
 * session folders), compares them all, and remembers the group member list for a
 * short time so a failed lookup does not turn an admin into a stranger.
 */

const fs = require("fs");
const path = require("path");

let jidHelper = null;

try {
    jidHelper = require("./jidHelper");
} catch (error) {
    // The helper is optional; the file mappings below still work without it.
}

const SESSION_DIR =
    process.env.SESSION_DIR ||
    path.join(__dirname, "..", "session");

const CACHE_MS = 60 * 1000;
const META_CACHE_MS = 45 * 1000;

const userPart = value =>
    String(value || "")
        .split("@")[0]
        .split(":")[0]
        .trim();

const isLid = jid => /@(hosted\.)?lid$/.test(String(jid || ""));

/* MAPPING FILES (each paired number keeps its own folder inside the session folder) */

let folderCache = { at: 0, list: [] };

function mappingFolders() {
    const now = Date.now();

    if (now - folderCache.at < CACHE_MS) return folderCache.list;

    const list = [SESSION_DIR];

    try {
        for (const item of fs.readdirSync(SESSION_DIR, { withFileTypes: true })) {
            if (item.isDirectory() && item.name.startsWith("user_")) {
                list.push(path.join(SESSION_DIR, item.name));
            }
        }
    } catch (error) {
        // Session folder missing: nothing to read.
    }

    folderCache = { at: now, list };

    return list;
}

const mappingCache = new Map();

// direction: "lidToPn" or "pnToLid". Returns the other form's number, or null.
function readMapping(user, direction) {
    if (!user) return null;

    const key = `${direction}:${user}`;
    const hit = mappingCache.get(key);

    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

    const fileName = direction === "pnToLid"
        ? `lid-mapping-${user}.json`
        : `lid-mapping-${user}_reverse.json`;

    let value = null;

    for (const folder of mappingFolders()) {
        try {
            const raw = fs.readFileSync(path.join(folder, fileName), "utf8").trim();

            if (raw) {
                value = userPart(JSON.parse(raw));

                if (value) break;
            }
        } catch (error) {
            // Not in this folder.
        }
    }

    if (mappingCache.size > 5000) mappingCache.clear();

    mappingCache.set(key, { at: Date.now(), value });

    return value;
}

// Adds this id, and the other form of it when it is known, to the set.
function expand(id, out) {
    const user = userPart(id);

    if (!user) return out;

    out.add(user);

    const asPhone = readMapping(user, "lidToPn");
    const asLid = readMapping(user, "pnToLid");

    if (asPhone) out.add(asPhone);
    if (asLid) out.add(asLid);

    return out;
}

// Same, but also asks Baileys itself (newer versions keep a live mapping).
async function expandLive(sock, id, out) {
    expand(id, out);

    const text = String(id || "");

    if (!text) return out;

    try {
        if (isLid(text)) {
            const phone = jidHelper?.resolvePhone
                ? await jidHelper.resolvePhone(sock, text)
                : null;

            if (phone) out.add(userPart(phone));
        } else {
            const store = sock?.signalRepository?.lidMapping;

            if (store?.getLIDForPN) {
                const jid = text.includes("@")
                    ? text
                    : `${text}@s.whatsapp.net`;

                const lid = await store.getLIDForPN(jid);

                if (lid) out.add(userPart(lid));
            }
        }
    } catch (error) {
        // Mapping not known yet.
    }

    return out;
}

/* WHO SENT THIS MESSAGE */

// Every number/ID the sender of this message can be known by.
async function senderIds(sock, msg, sender) {
    const out = new Set();
    const key = msg?.key || {};

    const raw = [
        sender,
        key.participant,
        key.participantPn,
        key.participantAlt,
        key.senderPn,
        msg?.participant
    ];

    if (!String(key.remoteJid || "").endsWith("@g.us")) {
        raw.push(key.remoteJid, key.remoteJidAlt);
    }

    for (const id of raw) {
        if (id && typeof id === "string") {
            await expandLive(sock, id, out);
        }
    }

    return out;
}

function participantIds(participant) {
    const out = new Set();

    if (!participant) return out;

    if (typeof participant === "string") {
        return expand(participant, out);
    }

    for (const id of [
        participant.id,
        participant.jid,
        participant.lid,
        participant.phoneNumber,
        participant.pn,
        participant.userJid
    ]) {
        if (id) expand(id, out);
    }

    return out;
}

const overlaps = (a, b) => {
    for (const value of a) {
        if (b.has(value)) return true;
    }

    return false;
};

const adminFlag = participant =>
    participant?.admin === "admin" ||
    participant?.admin === "superadmin";

/* GROUP MEMBER LIST (remembered briefly) */

const metaCache = new Map();

// Resolves { value, cached }. "cached" is true when the list came from memory.
async function getGroupMetadata(sock, groupJid, supplied, forceFresh = false) {
    if (supplied) return { value: supplied, cached: false };

    const cacheKey = `${userPart(sock?.user?.id)}:${groupJid}`;
    const hit = metaCache.get(cacheKey);

    if (!forceFresh && hit && Date.now() - hit.at < META_CACHE_MS) {
        return { value: hit.value, cached: true };
    }

    try {
        const value = await sock.groupMetadata(groupJid);

        if (value) {
            if (metaCache.size > 300) {
                metaCache.delete(metaCache.keys().next().value);
            }

            metaCache.set(cacheKey, { at: Date.now(), value });
        }

        return { value, cached: false };
    } catch (error) {
        // WhatsApp sometimes refuses the lookup for a moment. Use the last list we had.
        if (hit) return { value: hit.value, cached: true };

        throw error;
    }
}

function clearCaches() {
    metaCache.clear();
    mappingCache.clear();
    folderCache = { at: 0, list: [] };
}

/**
 * Finds out whether the sender and the bot are admins of this group.
 * Resolves { groupMetadata, isAdmin, isBotAdmin, senderIds, admins, error }.
 * Never throws.
 */
async function groupRoles(sock, groupJid, sender, msg, options = {}) {
    const result = {
        groupMetadata: null,
        isAdmin: false,
        isBotAdmin: false,
        senderIds: [],
        admins: [],
        error: null
    };

    if (!String(groupJid || "").endsWith("@g.us")) return result;

    try {
        const ids = options.senderIds || await senderIds(sock, msg, sender);

        const botIds = new Set();

        for (const id of [sock?.user?.id, sock?.user?.lid, sock?.user?.jid]) {
            if (id) await expandLive(sock, id, botIds);
        }

        result.senderIds = [...ids];

        const evaluate = metadata => {
            const found = { isAdmin: false, isBotAdmin: false, admins: [] };

            for (const participant of metadata.participants || []) {
                const known = participantIds(participant);

                if (!adminFlag(participant)) continue;

                found.admins.push([...known][0] || "?");

                if (overlaps(known, ids)) found.isAdmin = true;
                if (overlaps(known, botIds)) found.isBotAdmin = true;
            }

            return found;
        };

        let { value: metadata, cached } = await getGroupMetadata(sock, groupJid, options.metadata);

        if (!metadata) {
            result.error = "no group information";
            return result;
        }

        let found = evaluate(metadata);

        // A remembered list can be a little old (someone was just promoted), so
        // before saying "not an admin" the list is fetched fresh once.
        if (cached && (!found.isAdmin || !found.isBotAdmin)) {
            try {
                const fresh = await getGroupMetadata(sock, groupJid, null, true);

                if (fresh.value && !fresh.cached) {
                    metadata = fresh.value;
                    found = evaluate(metadata);
                }
            } catch (error) {
                // Keep the remembered answer.
            }
        }

        result.groupMetadata = metadata;
        result.isAdmin = found.isAdmin;
        result.isBotAdmin = found.isBotAdmin;
        result.admins = found.admins;
    } catch (error) {
        result.error = error.message;
    }

    return result;
}

module.exports = {
    userPart,
    expand,
    expandLive,
    senderIds,
    participantIds,
    getGroupMetadata,
    groupRoles,
    clearCaches
};
