const config = require("../config/config");
const identity = require("./identity");

// Normalize WhatsApp IDs without destroying LIDs.
const clean = (jid) => String(jid || "")
    .split("@")[0]
    .split(":")[0]
    .trim();

const cleanPhone = (value) => String(value || "")
    .replace(/[^0-9]/g, "");

function ownerNumbers() {
    // config.OWNER_NUMBER is an array (supports multiple developer
    // numbers); this still handles the rare case it's a single string.
    const owners = Array.isArray(config.OWNER_NUMBER)
        ? config.OWNER_NUMBER
        : [config.OWNER_NUMBER];

    return new Set(owners.map(cleanPhone).filter(Boolean));
}

// True when this ID is one of the developer numbers. A hidden LID that belongs
// to a developer is recognised too, when its phone number is known.
function isDev(sender) {
    const owners = ownerNumbers();

    if (!sender || !owners.size) return false;

    const ids = identity.expand(sender, new Set());

    return [...ids].some((id) => owners.has(cleanPhone(id)));
}

// The person who paired this session, or messages typed from the bot's own account.
function isSessionOwner(sender, extra) {
    if (extra && extra.fromMe) return true;

    if (!sender || !extra || !extra.sessionOwner) return false;

    const target = clean(extra.sessionOwner);

    return [...identity.expand(sender, new Set())].some((id) => id === target);
}

function isOwner(sender, extra) {
    return isDev(sender) || isSessionOwner(sender, extra);
}

async function isAdmin(sock, from, sender, msg) {
    const roles = await identity.groupRoles(sock, from, sender, msg);

    return roles.isAdmin;
}

async function isBotAdmin(sock, from) {
    const roles = await identity.groupRoles(sock, from, null, null);

    return roles.isBotAdmin;
}

module.exports = {
    isDev,
    isSessionOwner,
    isOwner,
    isAdmin,
    isBotAdmin
};
