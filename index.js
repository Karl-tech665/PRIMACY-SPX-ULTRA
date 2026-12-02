"use strict";

if (!globalThis.crypto) {
    try {
        globalThis.crypto = require("node:crypto").webcrypto;
    } catch (error) {
        // Node already provides crypto.
    }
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
const express = require("express");
const figlet = require("figlet");
const chalk = require("chalk");
const pino = require("pino");

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason
} = require("@whiskeysockets/baileys");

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

const sessions = new Map();
const pendingPairings = new Map();
const reconnectTimers = new Map();
const welcomePending = new Set();

const SESSION_ROOT =
    process.env.SESSION_DIR ||
    path.join(__dirname, "session");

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

// Last-resort fallback if WhatsApp's site can't be reached.
// Update this occasionally, or set WA_VERSION in your env.
const FALLBACK_WA_VERSION = [2, 3000, 1028000000];

let cachedWaVersion = null;
let cachedWaVersionAt = 0;

function parseVersion(text) {
    const version = String(text)
        .split(/[.,]/)
        .map(value => parseInt(value, 10))
        .filter(value => !isNaN(value));

    return version.length === 3 ? version : null;
}

async function fetchLatestWaVersion() {
    const axios = require("axios");

    const { data } = await axios.get(
        "https://web.whatsapp.com/sw.js",
        {
            timeout: 10000,
            headers: {
                "User-Agent":
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
                    "AppleWebKit/537.36 (KHTML, like Gecko) " +
                    "Chrome/124.0.0.0 Safari/537.36"
            }
        }
    );

    const match = String(data).match(
        /"client_revision":\s*(\d+)/
    );

    if (!match) {
        throw new Error("client_revision not found");
    }

    return [2, 3000, parseInt(match[1], 10)];
}

async function getWaVersion() {
    // 1. Manual override from env always wins.
    if (process.env.WA_VERSION) {
        const override = parseVersion(process.env.WA_VERSION);

        if (override) {
            console.log(
                `🌐 Using WA_VERSION override ${override.join(".")}`
            );
            return override;
        }

        console.log(
            "⚠️ Invalid WA_VERSION format. Ignoring override."
        );
    }

    // 2. Reuse a recent lookup (10 minutes).
    if (
        cachedWaVersion &&
        Date.now() - cachedWaVersionAt < 10 * 60 * 1000
    ) {
        return cachedWaVersion;
    }

    // 3. Ask WhatsApp Web for its current version.
    try {
        cachedWaVersion = await fetchLatestWaVersion();
        cachedWaVersionAt = Date.now();

        console.log(
            `🌐 Using latest WhatsApp Web version ${cachedWaVersion.join(".")}`
        );

        return cachedWaVersion;
    } catch (error) {
        console.log(
            `⚠️ Could not fetch latest WA version (${error.message}). Using fallback.`
        );

        return cachedWaVersion || FALLBACK_WA_VERSION;
    }
}

/* CREATE WHATSAPP SESSION */

async function createSession(id, phone) {
    const sessionDirectory = path.join(
        SESSION_ROOT,
        id
    );

    const { state, saveCreds } =
        await useMultiFileAuthState(sessionDirectory);

    const version = await getWaVersion();

    // Local message cache used by Baileys getMessage.
    const msgStore = new Map();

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

    // Attach legacy vendor event handlers.
    attachVendorEvents(sock);

    /* PAIRING CODE */

    let codeRequested = false;

    const requestCode = async () => {
        if (
            codeRequested ||
            state.creds.registered ||
            !pendingPairings.has(id)
        ) {
            return;
        }

        codeRequested = true;

        const pending = pendingPairings.get(id);

        try {
            const code = await sock.requestPairingCode(
                pending.phone
            );

            console.log(
                `🔑 Pairing code generated for ${pending.phone}`
            );

            welcomePending.add(id);

            clearTimeout(pending.timeout);
            pendingPairings.delete(id);

            pending.resolve(code);
        } catch (error) {
            console.error(
                "❌ Failed to generate code:",
                error.message
            );

            clearTimeout(pending.timeout);
            pendingPairings.delete(id);

            pending.reject(error);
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
                setTimeout(requestCode, 3000);
            }

            if (qr) {
                setTimeout(requestCode, 1500);
            }

            if (connection === "open") {
                console.log(
                    `✅ ${id} connected as ${sock.user.id}`
                );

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
                    }, 3000);

                    reconnectTimers.set(id, timer);
                }
            }
        }
    );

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
                        !message.message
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

    if (phone.length < 10) {
        return res.status(400).json({
            error: "Invalid phone number"
        });
    }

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
                }, 45000);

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

    restoreSessions();
});

/* PROCESS ERROR HANDLERS */

process.on("uncaughtException", error => {
    console.error("Uncaught:", error);
});

process.on("unhandledRejection", error => {
    console.error("Rejection:", error);
});
