"use strict";

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// AUTO-JOIN GROUPS & AUTO-FOLLOW CHANNELS
// (every linked number EXCEPT owner numbers)
//
// runAutoFeatures() is what index.js and the .joinchannels command call.
// It remembers (per number) that the current group/channel list was done,
// so it does not repeat on every restart, but it DOES run again when:
//   - a number is paired for the first time,
//   - an already linked number reconnects and was never done,
//   - you change AUTO_JOIN_GROUPS / AUTO_FOLLOW_CHANNELS in config.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const config = require("../config/config");
const settingsStore = require("./settingsStore");

const delay = (ms) => new Promise(r => setTimeout(r, ms));

// Safety net: at most this many automatic runs per number per bot start.
const MAX_RUNS_PER_BOOT = 3;

const inFlight = new Set();
const runCount = new Map();

const digitsOf = (v) => String(v || "").replace(/\D/g, "");

/* OWNER CHECK */

// config.OWNER_NUMBER is a list of developer numbers.
const isOwnerPhone = (phone) => {
    const digits = digitsOf(phone);
    return Boolean(digits) && [].concat(config.OWNER_NUMBER || [])
        .some(n => digitsOf(n) === digits);
};

// Owners are skipped on purpose. Set AUTO_FEATURES_FOR_OWNER=true in .env to
// test automatic runs with an owner number (the .joinchannels command works
// for owners without it).
const ownerAllowed = () =>
    /^(1|true|yes)$/i.test(process.env.AUTO_FEATURES_FOR_OWNER || "");

/* LINK / CODE CLEANING */

// Accepts a bare code OR a full link, with or without a ?s=cl&p=a&iam=2 tail.
const groupCodeOf = (v) => {
    const s = String(v || "").trim();
    const m = s.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
    return m ? m[1] : s.split(/[?#\s]/)[0];
};

const channelCodeOf = (v) => {
    const s = String(v || "").trim();
    if (/@newsletter$/i.test(s)) return s;
    const m = s.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
    return m ? m[1] : s.split(/[?#\s]/)[0];
};

// Short fingerprint of the current lists. When you edit the lists it changes,
// which is how already linked numbers know there is something new to do.
const listSignature = () => {
    const raw = JSON.stringify([
        (config.AUTO_JOIN_GROUPS || []).map(groupCodeOf),
        (config.AUTO_FOLLOW_CHANNELS || []).map(channelCodeOf)
    ]);

    let hash = 5381;
    for (let i = 0; i < raw.length; i++) {
        hash = ((hash * 33) ^ raw.charCodeAt(i)) >>> 0;
    }

    return hash.toString(36);
};

/* ERROR CLASSIFICATION */

// Worth retrying: WhatsApp is often not ready right after pairing.
const isTransient = (e) =>
    /rate|overlimit|429|timed? ?out|internal|500|503|unavailable/i
        .test(String(e?.message || e));

// The socket itself is gone: stop and let a later reconnect try again.
const isConnectionDead = (e) =>
    /connection (closed|failure|lost)|not open|stream errored|socket/i
        .test(String(e?.message || e));

// Group invite answers that mean "do not push this any further".
const GROUP_ALREADY = /conflict/i;
const GROUP_SKIP =
    /gone|not-found|not found|item-not-found|invalid|expired|revoked|bad-request|not-authorized|forbidden|401|403|resource-limit|full/i;

// Channel answers that mean the channel cannot be resolved at all.
const CHANNEL_GONE =
    /not-found|not found|item-not-found|404|invalid|could not resolve|deleted/i;

async function withRetry(label, fn, attempts = 3) {
    let lastErr;

    for (let i = 1; i <= attempts; i++) {
        try {
            return await fn();
        } catch (e) {
            lastErr = e;

            if (i < attempts && isTransient(e)) {
                console.log(
                    `⏳ ${label} attempt ${i}/${attempts} failed (${e.message}); retrying…`
                );
                await delay(5000 * i);
                continue;
            }

            break;
        }
    }

    throw lastErr;
}

const summarize = (results) => ({
    ok: results.every(r => r.status !== "retry"),
    results
});

/* AUTO-JOIN GROUPS */

async function joinGroup(sock, phone, entry) {
    const code = groupCodeOf(entry);

    if (!code) {
        return { entry: String(entry), status: "skipped", error: "empty entry" };
    }

    try {
        await withRetry(`join ${code}`, () => sock.groupAcceptInvite(code));
        console.log(`✅ ${phone} auto-joined group: ${code}`);
        return { entry: code, status: "joined" };
    } catch (e) {
        const msg = String(e?.message || e);

        if (GROUP_ALREADY.test(msg)) {
            console.log(`ℹ️ ${phone} is already in group ${code}`);
            return { entry: code, status: "already" };
        }

        if (isConnectionDead(msg)) {
            console.log(`⚠️ Auto-join stopped for ${code}: connection closed`);
            return { entry: code, status: "retry", error: msg, abort: true };
        }

        if (GROUP_SKIP.test(msg)) {
            // Link revoked, group full, or this number was removed/left before.
            console.log(`⚠️ Auto-join skipped for ${code}: ${msg}`);
            return { entry: code, status: "skipped", error: msg };
        }

        console.log(`⚠️ Auto-join failed for ${code}: ${msg}`);
        return { entry: code, status: "retry", error: msg };
    }
}

async function autoJoinGroups(sock, phone) {
    const results = [];

    for (const entry of config.AUTO_JOIN_GROUPS || []) {
        const result = await joinGroup(sock, phone, entry);
        results.push(result);

        if (result.abort) break;
        await delay(3000);
    }

    return summarize(results);
}

/* AUTO-FOLLOW CHANNELS */

const roleOf = (meta) =>
    meta?.viewer_metadata?.role || meta?.viewerMeta?.role || meta?.role;

const isFollowing = (meta) => {
    const role = roleOf(meta);
    return Boolean(role) && String(role).toUpperCase() !== "GUEST";
};

async function followChannel(sock, phone, raw) {
    const code = channelCodeOf(raw);

    if (!code) {
        return { entry: String(raw), status: "skipped", error: "empty entry" };
    }

    try {
        let jid = code.endsWith("@newsletter") ? code : null;

        // Channel ids in config are invite codes (whatsapp.com/channel/<code>),
        // not JIDs, so resolve the real @newsletter JID through the code first.
        let meta = await withRetry(`lookup ${code}`, () =>
            jid
                ? sock.newsletterMetadata("jid", jid)
                : sock.newsletterMetadata("invite", code));

        jid = jid || meta?.id;

        if (!jid) {
            throw new Error("Could not resolve channel from invite code");
        }

        if (!jid.endsWith("@newsletter")) jid = `${jid}@newsletter`;

        if (isFollowing(meta)) {
            console.log(`ℹ️ ${phone} already follows channel ${jid}`);
            return { entry: code, status: "already" };
        }

        try {
            await withRetry(`follow ${jid}`, () => sock.newsletterFollow(jid));
        } catch (e) {
            // WhatsApp sometimes follows but sends a reply this Baileys version
            // cannot read. Check the real state below before calling it a failure.
            if (!/unexpected response structure/i.test(e.message)) throw e;
        }

        // Confirm the follow actually stuck.
        await delay(2000);

        try {
            meta = await sock.newsletterMetadata("jid", jid);

            if (isFollowing(meta)) {
                console.log(`✅ ${phone} followed channel: ${jid}`);
                return { entry: code, status: "followed" };
            }

            console.log(
                `⚠️ Follow not confirmed for ${code} (${jid}): still shows as not following`
            );
            return { entry: code, status: "unconfirmed" };
        } catch (e2) {
            // Could not re-check; the follow call itself did not fail.
            console.log(
                `✅ ${phone} followed channel: ${jid} (could not re-verify: ${e2.message})`
            );
            return { entry: code, status: "followed" };
        }
    } catch (e) {
        const msg = String(e?.message || e);

        if (isConnectionDead(msg)) {
            console.log(`⚠️ Auto-follow stopped for ${code}: connection closed`);
            return { entry: code, status: "retry", error: msg, abort: true };
        }

        if (CHANNEL_GONE.test(msg)) {
            console.log(`⚠️ Follow skipped for ${code} (channel not found): ${msg}`);
            return { entry: code, status: "skipped", error: msg };
        }

        console.log(`⚠️ Follow failed for ${code}: ${msg}`);
        return { entry: code, status: "retry", error: msg };
    }
}

async function autoFollowChannels(sock, phone) {
    const list = config.AUTO_FOLLOW_CHANNELS || [];
    const results = [];

    console.log(`📢 Auto-follow starting for ${phone}: ${list.length} channel(s)`);

    for (const raw of list) {
        const result = await followChannel(sock, phone, raw);
        results.push(result);

        if (result.abort) break;
        await delay(3000);
    }

    console.log(`📢 Auto-follow finished for ${phone}`);

    return summarize(results);
}

/* MAIN ENTRY POINT */

// options:
//   force        run now, even for owner numbers and even if already done
//   initialDelay ms to wait before starting (default 5s; 0 when forced)
async function runAutoFeatures(sock, phone, options = {}) {
    const digits = digitsOf(phone);
    const force = Boolean(options.force);

    if (!digits) return { skipped: "no phone number" };

    if (!force && isOwnerPhone(digits) && !ownerAllowed()) {
        console.log(
            `ℹ️ Auto-join/follow skipped for ${digits}: this number is in OWNER_NUMBER ` +
            `(use .joinchannels, or set AUTO_FEATURES_FOR_OWNER=true to test)`
        );
        return { skipped: "owner number" };
    }

    const signature = listSignature();
    const storeKey = `${digits}_autojoin_sig`;

    if (!force && settingsStore.get(storeKey) === signature) {
        return { skipped: "already done for the current lists" };
    }

    if (inFlight.has(digits)) {
        return { skipped: "already running" };
    }

    const runs = runCount.get(digits) || 0;

    if (!force && runs >= MAX_RUNS_PER_BOOT) {
        console.log(
            `⚠️ Auto-join/follow for ${digits}: gave up after ${runs} tries this start ` +
            `(use .joinchannels to retry)`
        );
        return { skipped: "attempt limit reached" };
    }

    runCount.set(digits, runs + 1);
    inFlight.add(digits);

    try {
        const wait = options.initialDelay ?? (force ? 0 : 5000);
        if (wait > 0) await delay(wait);

        console.log(
            `🚀 Auto-join/follow running for ${digits}` +
            `${options.source ? ` (${options.source})` : ""}`
        );

        const groups = await autoJoinGroups(sock, digits);
        await delay(3000);
        const channels = await autoFollowChannels(sock, digits);

        const ok = groups.ok && channels.ok;

        if (ok) {
            settingsStore.set(storeKey, signature);
        } else {
            console.log(
                `⚠️ Auto-join/follow for ${digits} was incomplete; it will try again ` +
                `on the next reconnect or restart.`
            );
        }

        return { ok, groups, channels };
    } finally {
        inFlight.delete(digits);
    }
}

module.exports = {
    runAutoFeatures,
    autoJoinGroups,
    autoFollowChannels,
    listSignature
};
