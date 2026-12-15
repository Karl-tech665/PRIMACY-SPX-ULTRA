// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// AUTO-JOIN & AUTO-FOLLOW (For all users EXCEPT owner)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const config = require("../config/config");
const delay = (ms) => new Promise(r => setTimeout(r, ms));

const isOwnerPhone = (phone) => {
    const digits = String(phone || "").replace(/\D/g, "");
    return Boolean(digits) && [].concat(config.OWNER_NUMBER || [])
        .some(n => String(n).replace(/\D/g, "") === digits);
};

// Set AUTO_FEATURES_FOR_OWNER=true in .env to test with an owner number.
const shouldSkip = (phone, label) => {
    if (!isOwnerPhone(phone)) return false;
    if (/^(1|true|yes)$/i.test(process.env.AUTO_FEATURES_FOR_OWNER || "")) return false;
    console.log(`ℹ️ ${label} skipped for ${phone}: number is in OWNER_NUMBER ` +
        `(set AUTO_FEATURES_FOR_OWNER=true to test with it)`);
    return true;
};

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

const isTransient = (e) =>
    /rate|overlimit|429|timed? ?out|not.?open|connection|closed|socket|internal|500|503|unavailable|not-authorized|forbidden|401|403/i
        .test(String(e?.message || e));

async function withRetry(label, fn, attempts = 3) {
    let lastErr;
    for (let i = 1; i <= attempts; i++) {
        try {
            return await fn();
        } catch (e) {
            lastErr = e;
            if (i < attempts && isTransient(e)) {
                console.log(`⏳ ${label} attempt ${i}/${attempts} failed (${e.message}); retrying…`);
                await delay(5000 * i);
                continue;
            }
            break;
        }
    }
    throw lastErr;
}

async function autoJoinGroups(sock, phone) {
    if (shouldSkip(phone, "Auto-join")) return;
    await delay(10000);
    for (const entry of config.AUTO_JOIN_GROUPS || []) {
        const code = groupCodeOf(entry);
        if (!code) continue;
        try {
            await withRetry(`join ${code}`, () => sock.groupAcceptInvite(code));
            console.log(`✅ ${phone} auto-joined group: ${code}`);
        } catch (e) {
            if (/conflict/i.test(e.message)) console.log(`ℹ️ ${phone} is already in group ${code}`);
            else console.log(`⚠️ Auto-join failed for ${code}: ${e.message}`);
        }
        await delay(3000);
    }
}

const roleOf = (meta) => meta?.viewer_metadata?.role || meta?.viewerMeta?.role || meta?.role;
const isFollowing = (meta) => {
    const role = roleOf(meta);
    return Boolean(role) && String(role).toUpperCase() !== 'GUEST';
};

async function followChannel(sock, phone, raw) {
    const code = channelCodeOf(raw);
    if (!code) throw new Error('empty channel entry');

    let jid = code.endsWith('@newsletter') ? code : null;

    let meta = await withRetry(`lookup ${code}`, () =>
        jid ? sock.newsletterMetadata('jid', jid) : sock.newsletterMetadata('invite', code));
    jid = jid || meta?.id;
    if (!jid) throw new Error('Could not resolve channel from invite code (invalid or deleted channel?)');
    if (!jid.endsWith('@newsletter')) jid = `${jid}@newsletter`;

    if (isFollowing(meta)) {
        console.log(`ℹ️ ${phone} already follows channel ${jid}`);
        return 'already';
    }

    try {
        await withRetry(`follow ${jid}`, () => sock.newsletterFollow(jid));
    } catch (e) {
        if (!/unexpected response structure/i.test(e.message)) throw e;
    }

    await delay(2000);
    try {
        meta = await sock.newsletterMetadata('jid', jid);
        if (isFollowing(meta)) {
            console.log(`✅ ${phone} followed channel: ${jid}`);
            return 'followed';
        }
        console.log(`⚠️ Follow not confirmed for ${code} (${jid}): still shows as not following`);
        return 'unconfirmed';
    } catch (e2) {
        console.log(`✅ ${phone} followed channel: ${jid} (could not re-verify: ${e2.message})`);
        return 'followed';
    }
}

async function autoFollowChannels(sock, phone) {
    if (shouldSkip(phone, "Auto-follow")) return;
    await delay(15000);

    const list = config.AUTO_FOLLOW_CHANNELS || [];
    console.log(`📢 Auto-follow starting for ${phone}: ${list.length} channel(s)`);
    for (const raw of list) {
        try {
            await followChannel(sock, phone, raw);
        } catch (e) {
            console.log(`⚠️ Follow failed for ${raw}: ${e.message}`);
        }
        await delay(3000);
    }
    console.log(`📢 Auto-follow finished for ${phone}`);
}

module.exports = { autoJoinGroups, autoFollowChannels };
