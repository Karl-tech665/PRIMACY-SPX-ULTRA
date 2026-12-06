"use strict";

// Node 20+ already provides globalThis.crypto, and it is a getter-only
// property. Assigning to it inside "use strict" code throws
// "Cannot set property crypto of #<Object> which has only a getter" and
// crashes the bot before the server starts. Only define it when missing.
if (!globalThis.crypto) {
    Object.defineProperty(globalThis, "crypto", {
        value: require("node:crypto").webcrypto,
        configurable: true,
        writable: true
    });
}

// Many hosts (Render, Heroku) have flaky IPv6 DNS, which makes uploads and
// API calls fail randomly with ENOTFOUND / EAI_AGAIN. Prefer IPv4 everywhere.
try {
    require("node:dns").setDefaultResultOrder("ipv4first");
} catch (error) {
    // Older Node versions do not have this setting.
}

// Suppress sensitive Baileys session logs.
const SENSITIVE_LOG =
    /^(Closing session|Closing open session|Closing stale open session|Removing old closed session|Opening session|Migrating session|Session already|Decrypted message with closed session|Session error:.*Bad MAC|Failed to decrypt message with any known session)/;

for (const level of ["log", "info", "warn", "debug", "error"]) {
    const original = console[level].bind(console);

    console[level] = (...args) => {
        if (
            typeof args[0] === "string" &&
            SENSITIVE_LOG.test(args[0])
        ) {
            return;
        }

        original(...args);
    };
}

require("dotenv").config();

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const figlet = require("figlet");
const chalk = require("chalk");
const pino = require("pino");

const baileys = require("@whiskeysockets/baileys");

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason
} = baileys;

const config = require("./config/config");

const { loadCommands } = require("./utils/commandLoader");
const { attachVendorEvents } = require("./utils/vendorEvents");
const { enforceProtection } = require("./utils/protection");
const {
    autoJoinGroups,
    autoFollowChannels
} = require("./utils/autoFeatures");

const {
    sendWelcome,
    sendSessionId
} = require("./utils/welcome");

const { unwrap } = require("./utils/media");
const { isDev } = require("./utils/auth");

const settingsStore = require("./utils/settingsStore");
const groupSettings = require("./utils/groupSettingsStore");

// Shared message store used by the clean command.
const { saveMessage } = require("./utils/messageStore");

const quotes = require("./autobioQuotes.json");

const logger = pino({ level: "silent" });
const commands = loadCommands(
    path.join(__dirname, "commands")
);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// The pairing page uses /assets/menu.jpg as its logo and favicon.
// Only public/ was being served, so those images returned 404.
app.use(
    "/assets",
    express.static(path.join(__dirname, "assets"))
);

const sessions = new Map();
const pendingPairings = new Map();
const reconnectTimers = new Map();
const welcomePending = new Set();

// QR pairing sessions: id -> { state, qr, phone, waiter, timers }
// state: waiting | scanned | connected | expired | failed
const qrPairings = new Map();

const QR_PREFIX = "qr_";
const QR_LIFETIME_MS = 3 * 60 * 1000;
const QR_FIRST_CODE_TIMEOUT_MS = 30 * 1000;
const QR_KEEP_RESULT_MS = 2 * 60 * 1000;
const QR_MAX_ACTIVE = 10;

const PAIR_CODE_TIMEOUT_MS = 45 * 1000;
const PAIR_CODE_MAX_ATTEMPTS = 4;

const SESSION_ROOT =
    process.env.SESSION_DIR ||
    path.join(__dirname, "session");

/* DEVELOPER AUTO-REACT */

// Whenever one of the developer numbers (config.OWNER_NUMBER) sends a
// message, anywhere, the bot reacts with this emoji.
const DEV_REACT_EMOJI = config.DEV_REACT_EMOJI || "🐞";

function jidDigits(value) {
    return String(value || "")
        .split("@")[0]
        .split(":")[0]
        .replace(/\D/g, "");
}

function isDeveloperMessage(message, sessionPhone) {
    const key = message?.key;

    if (!key) return false;

    // Messages typed from the paired account itself.
    if (key.fromMe) {
        return isDev(jidDigits(sessionPhone));
    }

    return [
        key.participant,
        key.participantPn,
        key.participantAlt,
        key.remoteJidAlt,
        key.remoteJid
    ].some(jid => {
        const digits = jidDigits(jid);
        return Boolean(digits) && isDev(digits);
    });
}

/* SESSION HELPERS */

function deleteSessionFiles(id) {
    try {
        fs.rmSync(path.join(SESSION_ROOT, id), {
            recursive: true,
            force: true
        });
    } catch (error) {
        console.error(
            "Session cleanup failed:",
            error.message
        );
    }
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function cleanNumber(value) {
    return String(value || "")
        .split("@")[0]
        .split(":")[0]
        .replace(/\D/g, "");
}

// Makes sure the session folder exists and is writable. A folder the
// bot cannot write to (common with Docker volumes) makes pairing fail,
// so this reports it clearly at startup instead of failing silently.
function prepareSessionRoot() {
    try {
        fs.mkdirSync(SESSION_ROOT, { recursive: true });

        const probe = path.join(
            SESSION_ROOT,
            `.write-test-${process.pid}`
        );

        fs.writeFileSync(probe, "ok");
        fs.rmSync(probe, { force: true });

        // Remove temporary QR sessions left behind by a crash/restart.
        for (const item of fs.readdirSync(SESSION_ROOT)) {
            if (item.startsWith(QR_PREFIX)) {
                deleteSessionFiles(item);
            }
        }

        console.log(`📁 Session folder ready: ${SESSION_ROOT}`);
    } catch (error) {
        console.error(
            `❌ Session folder is NOT writable (${SESSION_ROOT}): ${error.message}`
        );
        console.error(
            "   Pairing will fail until SESSION_DIR points to a writable folder."
        );
    }
}

function stopTimers(sock) {
    for (const timer of sock?.__timers || []) {
        clearInterval(timer);
    }

    if (sock) {
        sock.__timers = [];
    }
}

function destroySocket(id) {
    if (reconnectTimers.has(id)) {
        clearTimeout(reconnectTimers.get(id));
        reconnectTimers.delete(id);
    }

    const old = sessions.get(id);

    if (old) {
        stopTimers(old);

        try {
            old.ev.removeAllListeners();
            old.end(undefined);
        } catch (error) {
            console.error(
                "Socket shutdown failed:",
                error.message
            );
        }

        sessions.delete(id);
    }
}

/* WHATSAPP VERSION */

function getWaVersion() {
    if (!process.env.WA_VERSION) {
        return undefined;
    }

    const version = process.env.WA_VERSION
        .split(/[.,]/)
        .map(value => parseInt(value, 10))
        .filter(value => !isNaN(value));

    if (version.length === 3) {
        console.log(
            `🌐 Using WA_VERSION override ${version.join(".")}`
        );

        return version;
    }

    console.log(
        "⚠️ Invalid WA_VERSION format. Ignoring override."
    );

    return undefined;
}

// Resolves the WhatsApp Web version to announce. WhatsApp answers an
// outdated version with "405 Connection Failure" right after the pairing
// code is issued, so the bot looks up the current version itself instead
// of trusting the (often stale) default bundled inside Baileys.
// Order: WA_VERSION env override -> live lookup (cached) -> Baileys default.
let cachedWaVersion = null;
let cachedWaVersionAt = 0;
const WA_VERSION_TTL_MS = 6 * 60 * 60 * 1000;

async function resolveWaVersion() {
    const override = getWaVersion();

    if (override) {
        return override;
    }

    if (
        cachedWaVersion &&
        Date.now() - cachedWaVersionAt < WA_VERSION_TTL_MS
    ) {
        return cachedWaVersion;
    }

    const lookups = [
        baileys.fetchLatestWaWebVersion,
        baileys.fetchLatestBaileysVersion
    ];

    for (const lookup of lookups) {
        if (typeof lookup !== "function") continue;

        try {
            const result = await Promise.race([
                lookup(),
                sleep(8000).then(() => {
                    throw new Error("version lookup timed out");
                })
            ]);

            if (
                Array.isArray(result?.version) &&
                result.version.length === 3 &&
                result.isLatest !== false
            ) {
                cachedWaVersion = result.version;
                cachedWaVersionAt = Date.now();

                console.log(
                    `🌐 WhatsApp Web version: ${result.version.join(".")}`
                );

                return cachedWaVersion;
            }
        } catch (error) {
            console.log(
                `⚠️ WhatsApp version lookup failed: ${error.message}`
            );
        }
    }

    console.log(
        "⚠️ Could not look up the latest WhatsApp version; using Baileys default. " +
        "If pairing closes with code 405, set WA_VERSION (example 2.3000.1035194821)."
    );

    return undefined;
}

// Consecutive 405 failures per session id.
const failStreak = new Map();

/* QR PAIRING HELPERS */

function handleQrEvent(id, qr) {
    const entry = qrPairings.get(id);

    if (!entry || entry.state !== "waiting") {
        return;
    }

    entry.qr = qr;

    if (entry.waiter) {
        clearTimeout(entry.waiter.timer);
        entry.waiter.resolve(qr);
        entry.waiter = null;
    }
}

function finishQrSession(id, status, deleteFiles) {
    const entry = qrPairings.get(id);

    destroySocket(id);

    if (deleteFiles) {
        deleteSessionFiles(id);
    }

    if (!entry) return;

    clearTimeout(entry.lifeTimer);

    if (entry.waiter) {
        clearTimeout(entry.waiter.timer);
        entry.waiter.reject(
            new Error("QR session ended before a code was ready.")
        );
        entry.waiter = null;
    }

    entry.state = status;
    entry.qr = null;

    clearTimeout(entry.removeTimer);

    entry.removeTimer = setTimeout(() => {
        qrPairings.delete(id);
    }, QR_KEEP_RESULT_MS);
}

async function promoteQrSession(id, sock) {
    const number = cleanNumber(sock.user?.id);

    if (!number) {
        console.error(`❌ [${id}] Could not read the linked number.`);
        finishQrSession(id, "failed", true);
        return;
    }

    const targetId = `user_${number}`;

    try {
        // Stop the temporary socket. Credentials are already on disk.
        destroySocket(id);
        await sleep(1500);

        // Replace any older session for the same number.
        destroySocket(targetId);
        await sleep(500);
        deleteSessionFiles(targetId);

        fs.renameSync(
            path.join(SESSION_ROOT, id),
            path.join(SESSION_ROOT, targetId)
        );

        welcomePending.add(targetId);

        await createSession(targetId, number);

        const entry = qrPairings.get(id);

        if (entry) {
            clearTimeout(entry.lifeTimer);
            entry.state = "connected";
            entry.phone = number;
            entry.qr = null;

            clearTimeout(entry.removeTimer);

            entry.removeTimer = setTimeout(() => {
                qrPairings.delete(id);
            }, QR_KEEP_RESULT_MS);
        }

        console.log(`✅ QR link finished for ${number}`);
    } catch (error) {
        console.error(
            `❌ [${id}] QR session setup failed:`,
            error.message
        );

        welcomePending.delete(targetId);
        destroySocket(targetId);
        finishQrSession(id, "failed", true);
    }
}

/* CREATE WHATSAPP SESSION */

async function createSession(id, phone) {
    const isQr = id.startsWith(QR_PREFIX);

    const sessionDirectory = path.join(
        SESSION_ROOT,
        id
    );

    const { state, saveCreds } =
        await useMultiFileAuthState(sessionDirectory);

    const version = await resolveWaVersion();

    // Local message cache used by Baileys getMessage.
    const msgStore = new Map();

    // Message IDs already reacted to for the developer (per session).
    const devReacted = new Set();

    // Metadata used by the built-in anti-delete feature.
    const msgMeta = new Map();

    /*
     * Remember messages in both:
     * 1. The local Baileys cache.
     * 2. The shared messageStore used by .clean.
     */
    const rememberMsg = message => {
        if (
            !message?.key?.id ||
            !message.message
        ) {
            return;
        }

        // Shared store: makes messages available to clean.js.
        saveMessage(message);

        // Local cache: allows Baileys to retrieve messages.
        msgStore.set(
            message.key.id,
            message.message
        );

        if (msgStore.size > 500) {
            msgStore.delete(
                msgStore.keys().next().value
            );
        }

        if (!message.key.fromMe) {
            const from = message.key.remoteJid;

            const isGroup =
                Boolean(from) &&
                from.endsWith("@g.us");

            msgMeta.set(message.key.id, {
                sender: isGroup
                    ? (message.key.participant || from)
                    : from,
                from,
                isGroup
            });

            if (msgMeta.size > 500) {
                msgMeta.delete(
                    msgMeta.keys().next().value
                );
            }
        }
    };

    const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger,
        browser: [
            "Ubuntu",
            "Chrome",
            "20.0.04"
        ],
        connectTimeoutMs: 60000,
        printQRInTerminal: false,

        getMessage: async key => {
            return msgStore.get(key.id);
        }
    });

    sock.__timers = [];

    sessions.set(id, sock);

    // Save authentication credentials.
    sock.ev.on("creds.update", saveCreds);

    // A QR session is temporary: it only exists until the scan is done,
    // then it is moved to a normal user_<number> session.
    if (isQr) {
        sock.ev.on("creds.update", () => {
            const entry = qrPairings.get(id);

            if (
                entry &&
                entry.state === "waiting" &&
                state.creds.me?.id
            ) {
                entry.state = "scanned";
                console.log(`📲 [${id}] QR scanned, linking...`);
            }
        });
    } else {
        // Attach legacy vendor event handlers.
        attachVendorEvents(sock);
    }

    /* PAIRING CODE */

    let codeDone = false;
    let codeBusy = false;
    let codeRetryPending = false;
    let codeAttempts = 0;

    // Errors that only mean "the socket is not ready yet".
    const isTransient = error =>
        /connection (closed|failure|lost)|timed out|not open|stream errored|socket/i
            .test(String(error?.message || ""));

    // WhatsApp sends "qr" events repeatedly, and "connecting" fires on
    // every reconnect. Those triggers must never pile up extra attempts,
    // so while a retry is already scheduled they are ignored.
    const requestCode = async (fromRetry = false) => {
        if (fromRetry === true) {
            codeRetryPending = false;
        }

        if (
            codeDone ||
            codeBusy ||
            codeRetryPending ||
            state.creds.registered ||
            !pendingPairings.has(id) ||
            sessions.get(id) !== sock
        ) {
            return;
        }

        codeBusy = true;
        codeAttempts++;

        const pending = pendingPairings.get(id);

        try {
            const code = await sock.requestPairingCode(
                pending.phone
            );

            codeDone = true;

            console.log(
                `🔑 Pairing code generated for ${pending.phone}`
            );

            welcomePending.add(id);

            clearTimeout(pending.timeout);
            pendingPairings.delete(id);

            pending.resolve(code);
        } catch (error) {
            codeBusy = false;

            console.error(
                `❌ Failed to generate code (attempt ${codeAttempts}/${PAIR_CODE_MAX_ATTEMPTS}):`,
                error.message
            );

            const stillWaiting =
                pendingPairings.get(id) === pending &&
                sessions.get(id) === sock;

            // Socket not ready yet: try again shortly instead of giving up.
            if (
                stillWaiting &&
                isTransient(error) &&
                codeAttempts < PAIR_CODE_MAX_ATTEMPTS
            ) {
                codeRetryPending = true;
                setTimeout(() => requestCode(true), 2500);
                return;
            }

            if (pendingPairings.get(id) === pending) {
                clearTimeout(pending.timeout);
                pendingPairings.delete(id);
                pending.reject(error);
            }
        }
    };

    /* CONNECTION EVENTS */

    sock.ev.on(
        "connection.update",
        async update => {
            const {
                connection,
                qr,
                lastDisconnect
            } = update;

            if (connection) {
                console.log(
                    `🔄 [${id}] ${connection}`
                );
            }

            if (connection === "connecting") {
                setTimeout(() => requestCode(), 3000);
            }

            if (qr) {
                if (isQr) {
                    handleQrEvent(id, qr);
                } else {
                    setTimeout(() => requestCode(), 1500);
                }
            }

            if (connection === "open") {
                console.log(
                    `✅ ${id} connected as ${sock.user.id}`
                );

                failStreak.delete(id);

                // Fresh QR link: move it to a normal user_<number> session.
                if (isQr) {
                    await promoteQrSession(id, sock);
                    return;
                }

                stopTimers(sock);

                // Always online.
                sock.__timers.push(
                    setInterval(() => {
                        if (
                            settingsStore.get(
                                `${phone}_alwaysonline`,
                                false
                            )
                        ) {
                            sock.sendPresenceUpdate(
                                "available"
                            ).catch(() => {});
                        }
                    }, 30000)
                );

                // Autobio.
                sock.__timers.push(
                    setInterval(async () => {
                        if (
                            settingsStore.get(
                                `${phone}_autobio`,
                                false
                            )
                        ) {
                            try {
                                const quote =
                                    quotes[
                                        Math.floor(
                                            Math.random() *
                                            quotes.length
                                        )
                                    ];

                                await sock.updateProfileStatus(
                                    quote
                                );
                            } catch (error) {
                                // Ignore profile update errors.
                            }
                        }
                    }, 3600000)
                );

                // Welcome and session ID after fresh pairing.
                if (welcomePending.has(id)) {
                    welcomePending.delete(id);

                    setTimeout(async () => {
                        try {
                            await sendWelcome(
                                sock,
                                phone,
                                commands
                            );
                        } catch (error) {
                            console.error(
                                "Welcome message failed:",
                                error.message
                            );
                        }

                        try {
                            await new Promise(resolve =>
                                setTimeout(resolve, 3000)
                            );

                            await sendSessionId(
                                sock,
                                phone,
                                state.creds
                            );
                        } catch (error) {
                            console.error(
                                "Session ID message failed:",
                                error.message
                            );
                        }

                        autoJoinGroups(
                            sock,
                            phone
                        ).catch(() => {});

                        autoFollowChannels(
                            sock,
                            phone
                        ).catch(() => {});
                    }, 8000);
                }
            }

            if (connection === "close") {
                // Ignore close events from replaced sockets.
                if (sessions.get(id) !== sock) {
                    return;
                }

                stopTimers(sock);

                const statusCode =
                    lastDisconnect?.error?.output?.statusCode;

                console.log(
                    `⚠️ [${id}] closed (code ${statusCode}) ${
                        lastDisconnect?.error?.message || ""
                    }`
                );

                sessions.delete(id);

                // 405 = WhatsApp refused this client (almost always an
                // outdated version). Do not hammer it forever.
                let reconnectDelay = 3000;

                if (statusCode === 405) {
                    const streak = (failStreak.get(id) || 0) + 1;
                    failStreak.set(id, streak);

                    // Force a fresh version lookup on the next attempt.
                    cachedWaVersion = null;

                    console.log(
                        `⚠️ [${id}] WhatsApp refused the connection (405), attempt ${streak}. ` +
                        "Refreshing the WhatsApp version..."
                    );

                    if (streak >= 5 && welcomePending.has(id)) {
                        // A brand-new pairing that never worked: stop.
                        welcomePending.delete(id);
                        failStreak.delete(id);
                        deleteSessionFiles(id);

                        console.error(
                            `❌ [${id}] Pairing abandoned after repeated 405 errors. ` +
                            "Set WA_VERSION on your host to the current WhatsApp Web version and try again."
                        );

                        return;
                    }

                    reconnectDelay = Math.min(3000 * streak, 30000);
                }

                // A QR session that closes before being scanned (QR timed
                // out) is simply discarded. After a scan WhatsApp closes
                // the socket once with "restart required" - that one must
                // reconnect, exactly like the phone-code flow.
                if (isQr) {
                    const paired = Boolean(state.creds.me?.id);

                    if (
                        statusCode === DisconnectReason.loggedOut ||
                        (
                            !paired &&
                            statusCode !== DisconnectReason.restartRequired
                        )
                    ) {
                        finishQrSession(id, "expired", true);
                        return;
                    }
                }

                if (
                    statusCode === DisconnectReason.loggedOut
                ) {
                    deleteSessionFiles(id);

                    console.log(
                        `🚪 ${id} logged out — cleared, ready to re-pair.`
                    );
                } else {
                    const timer = setTimeout(() => {
                        reconnectTimers.delete(id);

                        createSession(id, phone).catch(error => {
                            console.error(
                                `Reconnect failed for ${id}:`,
                                error.message
                            );
                        });
                    }, reconnectDelay);

                    reconnectTimers.set(id, timer);
                }
            }
        }
    );

    // Temporary QR sessions never handle chat messages.
    if (isQr) {
        return sock;
    }

    /* GROUP WELCOME AND GOODBYE */

    sock.ev.on(
        "group-participants.update",
        async event => {
            try {
                const wantWelcome =
                    event.action === "add" &&
                    groupSettings.get(
                        event.id,
                        "welcome",
                        false
                    );

                const wantBye =
                    event.action === "remove" &&
                    groupSettings.get(
                        event.id,
                        "goodbye",
                        false
                    );

                if (!wantWelcome && !wantBye) {
                    return;
                }

                const metadata =
                    await sock.groupMetadata(event.id);

                for (const participant of event.participants || []) {
                    const jid =
                        typeof participant === "string"
                            ? participant
                            : (
                                participant.id ||
                                participant.jid ||
                                participant.lid
                            );

                    if (!jid) continue;

                    const tag =
                        "@" +
                        jid.split("@")[0].split(":")[0];

                    const text = wantWelcome
                        ? `👋 Welcome ${tag} to *${metadata.subject}*!\nPlease read the group rules and enjoy your stay. 🎉`
                        : `👋 Goodbye ${tag}. We'll miss you!`;

                    await sock.sendMessage(event.id, {
                        text,
                        mentions: [jid]
                    });
                }
            } catch (error) {
                console.log(
                    "Group update failed:",
                    error.message
                );
            }
        }
    );

    /* MESSAGE EVENTS */

    const REACT_EMOJIS = [
        "👍",
        "❤️",
        "😂",
        "🔥",
        "👀",
        "✅",
        "😮",
        "🙌"
    ];

    sock.ev.on(
        "messages.upsert",
        async ({ messages, type }) => {
            if (!Array.isArray(messages)) {
                return;
            }

            // Store all received messages before filtering.
            for (const message of messages) {
                rememberMsg(message);
            }

            if (type !== "notify") {
                return;
            }

            /* DEVELOPER AUTO-REACT */

            for (const message of messages) {
                const jid = message.key?.remoteJid;
                const content = message.message;

                if (
                    !content ||
                    !message.key?.id ||
                    !jid ||
                    jid === "status@broadcast" ||
                    jid.endsWith("@newsletter") ||
                    content.reactionMessage ||
                    content.protocolMessage
                ) {
                    continue;
                }

                const onlyHousekeeping = Object.keys(content).every(
                    name =>
                        name === "senderKeyDistributionMessage" ||
                        name === "messageContextInfo"
                );

                if (onlyHousekeeping) continue;

                const reactKey = `${phone}:${message.key.id}`;

                if (devReacted.has(reactKey)) continue;
                if (!isDeveloperMessage(message, phone)) continue;

                devReacted.add(reactKey);

                if (devReacted.size > 1000) {
                    devReacted.delete(devReacted.values().next().value);
                }

                sock.sendMessage(jid, {
                    react: {
                        text: DEV_REACT_EMOJI,
                        key: message.key
                    }
                }).catch(() => {});
            }

            /* ANTI-DELETE */

            if (
                settingsStore.get(
                    `${phone}_antidelete`,
                    false
                )
            ) {
                for (const message of messages) {
                    const deletion =
                        message.message?.protocolMessage;

                    if (
                        deletion?.type !== 0 &&
                        deletion?.type !== "REVOKE"
                    ) {
                        continue;
                    }

                    const original =
                        msgStore.get(deletion.key?.id);

                    const metadata =
                        msgMeta.get(deletion.key?.id);

                    if (!original || !metadata) {
                        continue;
                    }

                    try {
                        await sock.sendMessage(
                            `${phone}@s.whatsapp.net`,
                            {
                                text:
                                    `🗑️ *Deleted message*\nFrom: @${metadata.sender.split("@")[0]}` +
                                    `${
                                        metadata.isGroup
                                            ? " (group)"
                                            : ""
                                    }`,
                                mentions: [metadata.sender]
                            }
                        );

                        const originalKey = {
                            remoteJid: metadata.from,
                            fromMe: false,
                            id: deletion.key?.id,

                            ...(metadata.isGroup
                                ? {
                                    participant: metadata.sender
                                }
                                : {})
                        };

                        await sock.sendMessage(
                            `${phone}@s.whatsapp.net`,
                            {
                                forward: {
                                    key: originalKey,
                                    message: original
                                }
                            }
                        );
                    } catch (error) {
                        console.log(
                            "Antidelete resend failed:",
                            error.message
                        );
                    }
                }
            }

            /* AUTO-REACT */

            if (
                settingsStore.get(
                    `${phone}_autoreact`,
                    false
                )
            ) {
                for (const message of messages) {
                    if (
                        message.key?.fromMe ||
                        !message.message ||
                        isDeveloperMessage(message, phone)
                    ) {
                        continue;
                    }

                    const emoji =
                        REACT_EMOJIS[
                            Math.floor(
                                Math.random() *
                                REACT_EMOJIS.length
                            )
                        ];

                    sock.sendMessage(
                        message.key.remoteJid,
                        {
                            react: {
                                text: emoji,
                                key: message.key
                            }
                        }
                    ).catch(() => {});
                }
            }

            /* COMMAND PROCESSING */

            for (const msg of messages) {
                try {
                    if (!msg.message) continue;

                    const from = msg.key.remoteJid;

                    if (
                        !from ||
                        from === "status@broadcast" ||
                        from.endsWith("@newsletter")
                    ) {
                        continue;
                    }

                    // Auto-read.
                    if (
                        settingsStore.get(
                            `${phone}_autoread`,
                            false
                        ) &&
                        !msg.key.fromMe
                    ) {
                        try {
                            await sock.readMessages([
                                msg.key
                            ]);
                        } catch (error) {
                            // Ignore read receipt errors.
                        }
                    }

                    const fromMe = Boolean(
                        msg.key.fromMe
                    );

                    const isGroup =
                        from.endsWith("@g.us");

                    const myJid =
                        sock.user.id.split(":")[0] +
                        "@s.whatsapp.net";

                    const sender = fromMe
                        ? myJid
                        : (
                            isGroup
                                ? (
                                    msg.key.participant ||
                                    from
                                )
                                : from
                        );

                    const messageContent =
                        unwrap(msg.message) ||
                        msg.message;

                    const text =
                        messageContent.conversation ||
                        messageContent.extendedTextMessage?.text ||
                        messageContent.imageMessage?.caption ||
                        messageContent.videoMessage?.caption ||
                        "";

                    // Group protection.
                    if (isGroup && !fromMe) {
                        const actioned =
                            await enforceProtection(
                                sock,
                                from,
                                sender,
                                msg,
                                text,
                                messageContent
                            );

                        if (actioned) continue;
                    }

                    const prefix = config.PREFIX;

                    if (!text.startsWith(prefix)) {
                        continue;
                    }

                    const args = text
                        .slice(prefix.length)
                        .trim()
                        .split(/\s+/);

                    const cmdName = (
                        args.shift() || ""
                    ).toLowerCase();

                    if (!cmdName) continue;

                    console.log(
                        `📩 [${id}] ${prefix}${cmdName} from ${
                            sender.split("@")[0]
                        }${isGroup ? " (group)" : ""}`
                    );

                    const command =
                        commands.get(cmdName);

                    if (!command) {
                        console.log(
                            `❔ Unknown command: ${cmdName}`
                        );

                        continue;
                    }

                    await command.execute(
                        sock,
                        from,
                        args,
                        msg,
                        {
                            commands,
                            sender,
                            isGroup,
                            fromMe,
                            sessionOwner: phone,
                            pushName: msg.pushName || "",
                            id
                        }
                    );

                    console.log(
                        `✅ [${id}] ${cmdName} done`
                    );
                } catch (error) {
                    console.error(
                        `[${id}] Message error:`,
                        error.message
                    );
                }
            }
        }
    );

    return sock;
}

/* PAIRING API */

app.post("/pair", async (req, res) => {
    const phone = String(
        req.body.phone || ""
    ).replace(/\D/g, "");

    if (phone.length < 10 || phone.length > 15) {
        return res.status(400).json({
            error:
                "Invalid phone number. Use the full number with country code, digits only."
        });
    }

    res.set("Cache-Control", "no-store");

    const id = `user_${phone}`;

    try {
        // Cancel any previous pairing attempt.
        if (pendingPairings.has(id)) {
            const pending = pendingPairings.get(id);

            clearTimeout(pending.timeout);
            pendingPairings.delete(id);

            pending.reject(
                new Error(
                    "Superseded by a new pairing request"
                )
            );
        }

        destroySocket(id);

        await new Promise(resolve =>
            setTimeout(resolve, 1500)
        );

        deleteSessionFiles(id);

        console.log(
            `⏳ Creating session for ${phone}...`
        );

        const codePromise = new Promise(
            (resolve, reject) => {
                const timeout = setTimeout(() => {
                    pendingPairings.delete(id);

                    reject(
                        new Error(
                            "Timed out waiting for WhatsApp. Try again."
                        )
                    );
                }, PAIR_CODE_TIMEOUT_MS);

                pendingPairings.set(id, {
                    resolve,
                    reject,
                    phone,
                    timeout
                });
            }
        );

        codePromise.catch(() => {});

        await createSession(id, phone);

        const code = await codePromise;

        res.json({
            success: true,
            code
        });
    } catch (error) {
        console.error(
            "❌ Error in /pair:",
            error.message
        );

        pendingPairings.delete(id);
        destroySocket(id);

        if (!res.headersSent) {
            res.status(500).json({
                error: error.message
            });
        }
    }
});

/* QR PAIRING API */

app.post("/pair/qr", async (req, res) => {
    res.set("Cache-Control", "no-store");

    const active = [...qrPairings.values()].filter(
        entry =>
            entry.state === "waiting" ||
            entry.state === "scanned"
    ).length;

    if (active >= QR_MAX_ACTIVE) {
        return res.status(429).json({
            error: "Too many QR requests right now. Try again in a minute."
        });
    }

    const id = `${QR_PREFIX}${crypto.randomBytes(8).toString("hex")}`;

    const entry = {
        state: "waiting",
        qr: null,
        phone: null,
        waiter: null,
        lifeTimer: null,
        removeTimer: null
    };

    qrPairings.set(id, entry);

    entry.lifeTimer = setTimeout(() => {
        if (
            entry.state === "waiting" ||
            entry.state === "scanned"
        ) {
            console.log(`⌛ [${id}] QR session expired.`);
            finishQrSession(id, "expired", true);
        }
    }, QR_LIFETIME_MS);

    try {
        const firstQr = new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                entry.waiter = null;

                reject(
                    new Error(
                        "Timed out waiting for WhatsApp. Try again."
                    )
                );
            }, QR_FIRST_CODE_TIMEOUT_MS);

            entry.waiter = { resolve, reject, timer };
        });

        firstQr.catch(() => {});

        console.log(`⏳ Creating QR session ${id}...`);

        await createSession(id, null);

        const qr = await firstQr;

        res.json({ success: true, id, qr });
    } catch (error) {
        console.error("❌ Error in /pair/qr:", error.message);

        finishQrSession(id, "failed", true);

        if (!res.headersSent) {
            res.status(500).json({ error: error.message });
        }
    }
});

app.get("/pair/qr/:id", (req, res) => {
    res.set("Cache-Control", "no-store");

    const entry = qrPairings.get(String(req.params.id || ""));

    if (!entry) {
        return res.status(404).json({
            state: "expired",
            error: "QR session not found or expired."
        });
    }

    res.json({
        state: entry.state,
        qr: entry.state === "waiting" ? entry.qr : null,
        phone: entry.phone
            ? entry.phone.slice(0, 4) + "****" + entry.phone.slice(-2)
            : null
    });
});

/* HEALTH CHECK */

app.get("/health", (req, res) => {
    res.send("OK");
});

/* SESSION ID IMPORT */

function importSessionIds() {
    const raw = process.env.SESSION_ID;

    if (!raw) return;

    for (const piece of raw
        .split(/[\s,]+/)
        .filter(Boolean)
    ) {
        try {
            const json = Buffer.from(
                piece.replace(/^PRIMACY-SPX:~/, ""),
                "base64"
            ).toString("utf8");

            const creds = JSON.parse(json);

            const number = String(
                creds?.me?.id || ""
            )
                .split("@")[0]
                .split(":")[0];

            if (!/^\d{8,}$/.test(number)) {
                throw new Error(
                    "No phone number inside session ID"
                );
            }

            const directory = path.join(
                SESSION_ROOT,
                `user_${number}`
            );

            const credsFile = path.join(
                directory,
                "creds.json"
            );

            if (!fs.existsSync(credsFile)) {
                fs.mkdirSync(directory, {
                    recursive: true
                });

                fs.writeFileSync(
                    credsFile,
                    json
                );

                console.log(
                    `🔑 Imported SESSION_ID for ${number}`
                );
            }
        } catch (error) {
            console.log(
                "⚠️ Could not read SESSION_ID:",
                error.message
            );
        }
    }
}

/* RESTORE SAVED SESSIONS */

async function restoreSessions() {
    try {
        importSessionIds();

        if (!fs.existsSync(SESSION_ROOT)) {
            return;
        }

        for (const directory of fs.readdirSync(
            SESSION_ROOT
        )) {
            const match = directory.match(
                /^user_(\d{8,})$/
            );

            if (!match || sessions.has(directory)) {
                continue;
            }

            console.log(
                `♻️ Restoring session ${directory}`
            );

            await createSession(
                directory,
                match[1]
            ).catch(error => {
                console.error(
                    `Restore failed for ${directory}:`,
                    error.message
                );
            });
        }
    } catch (error) {
        console.error(
            "Restore error:",
            error.message
        );
    }
}

/* START SERVER */

app.listen(PORT, () => {
    console.log(
        chalk.green(
            figlet.textSync("PRIMACY SPX", {
                font: "Standard"
            })
        )
    );

    console.log(
        chalk.cyan(
            `🚀 Multi-Session Pairing Site running at port ${PORT}`
        )
    );

    console.log(
        "📦 Loaded " +
        new Set(commands.values()).size +
        " commands"
    );

    try {
        const baileysVersion = require(
            "@whiskeysockets/baileys/package.json"
        ).version;

        console.log(`🧩 Baileys version: ${baileysVersion}`);
    } catch (error) {
        // package.json may be hidden by the package "exports" map.
    }

    prepareSessionRoot();
    restoreSessions();
});

/* PROCESS ERROR HANDLERS */

process.on("uncaughtException", error => {
    console.error("Uncaught:", error);
});

process.on("unhandledRejection", error => {
    console.error("Rejection:", error);
});
