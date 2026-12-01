
globalThis.crypto = require('node:crypto').webcrypto;

// Suppress sensitive Baileys session logs
const SENSITIVE_LOG = /^(Closing session|Closing open session|Closing stale open session|Removing old closed session|Opening session|Migrating session|Session already|Session error:.*Bad MAC|Failed to decrypt message with any known session)/;

for (const level of ['log', 'info', 'warn', 'debug', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
        if (typeof args[0] === 'string' && SENSITIVE_LOG.test(args[0])) return;
        original(...args);
    };
}

require('dotenv').config();

const path = require('path');
const fs = require('fs');
const express = require('express');
const mongoose = require('mongoose');
const figlet = require('figlet');
const chalk = require('chalk');
const pino = require('pino');

const baileys = require('@whiskeysockets/baileys');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason
} = baileys;

const { useMongoAuthState } = require('@ecync/wsm');

const config = require('./config/config');
const { loadCommands } = require('./utils/commandLoader');
const { autoJoinGroups, autoFollowChannels } = require('./utils/autoFeatures');
const { sendStylishSuccessMessage } = require('./utils/message');

const logger = pino({ level: 'silent' });
const commands = loadCommands(path.join(__dirname, 'commands'));

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const sessions = new Map();
const pendingPairings = new Map();
const reconnectTimers = new Map();
const welcomePending = new Set();

const MONGO_URI = process.env.MONGO_URI;

if (!MONGO_URI) {
    console.error('❌ FATAL ERROR: MONGO_URI is not set.');
    process.exit(1);
}

mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 15000 })
    .then(() => console.log('✅ Database connected'))
    .catch(err => console.error('❌ DB Error:', err.message));

const AUTH_STORE = (process.env.AUTH_STORE || 'file').toLowerCase();
const SESSION_ROOT = process.env.SESSION_DIR || path.join(__dirname, 'session');

async function loadAuthState(id) {
    if (AUTH_STORE === 'mongo') {
        return useMongoAuthState(MONGO_URI, { session: id });
    }

    return useMultiFileAuthState(path.join(SESSION_ROOT, id));
}

function deleteSessionFiles(id) {
    try {
        fs.rmSync(path.join(SESSION_ROOT, id), {
            recursive: true,
            force: true
        });
    } catch (_) {}
}

async function forceDeleteSessionFromDB(phone) {
    const id = `user_${phone}`;

    deleteSessionFiles(id);

    if (AUTH_STORE !== 'mongo') return;

    try {
        if (mongoose.connection.readyState !== 1) {
            console.log('⚠️ MongoDB not connected; skipped session cleanup.');
            return;
        }

        const db = mongoose.connection.db;
        const filter = {
            $or: [
                { _id: id },
                { session: id },
                { sessionId: id },
                { id: id },
                { _id: { $regex: '^' + id } }
            ]
        };

        let total = 0;

        for (const { name } of await db.listCollections().toArray()) {
            if (name.startsWith('system.')) continue;

            const result = await db.collection(name).deleteMany(filter);
            total += result.deletedCount || 0;
        }

        console.log(`🗑️ Removed ${total} stored session document(s).`);
    } catch (e) {
        console.error('⚠️ Session cleanup error:', e.message);
    }
}

function clearReconnect(id) {
    const timer = reconnectTimers.get(id);
    if (timer) {
        clearTimeout(timer);
        reconnectTimers.delete(id);
    }
}

function destroySocket(id) {
    clearReconnect(id);

    const old = sessions.get(id);
    if (!old) return;

    // Remove listeners first to prevent intentional shutdown from triggering reconnect.
    try {
        old.ev.removeAllListeners();
        old.end(undefined);
    } catch (_) {}

    sessions.delete(id);
}

async function getWaVersion() {
    if (!process.env.WA_VERSION) return undefined;

    const version = process.env.WA_VERSION
        .split(/[.,]/)
        .map(n => parseInt(n, 10))
        .filter(n => !isNaN(n));

    if (version.length === 3) {
        console.log(`🌐 WA version override: ${version.join('.')}`);
        return version;
    }

    console.log('⚠️ Invalid WA_VERSION; using Baileys default.');
    return undefined;
}

async function createSession(id, phone) {
    const { state, saveCreds } = await loadAuthState(id);
    const version = await getWaVersion();

    const msgStore = new Map();

    function rememberMsg(message) {
        if (!message?.key?.id || !message.message) return;

        msgStore.set(message.key.id, message.message);

        if (msgStore.size > 500) {
            msgStore.delete(msgStore.keys().next().value);
        }
    }

    const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger,
        browser: ['Ubuntu', 'Chrome', '20.0.04'],
        connectTimeoutMs: 60000,
        printQRInTerminal: false,
        getMessage: async key => msgStore.get(key.id)
    });

    sessions.set(id, sock);

    let codeRequested = false;
    let reconnectAllowed = true;
    let pairingTimer = null;

    sock.ev.on('creds.update', saveCreds);

    function finishPairingError(error) {
        const pending = pendingPairings.get(id);
        if (!pending) return;

        clearTimeout(pending.timeout);
        pendingPairings.delete(id);
        pending.reject(error);
    }

    async function requestCode() {
        if (codeRequested) return;
        if (state.creds.registered) return;
        if (!pendingPairings.has(id)) return;
        if (sessions.get(id) !== sock) return;

        codeRequested = true;

        const pending = pendingPairings.get(id);

        try {
            console.log(`🔑 Requesting pairing code for ${pending.phone}...`);

            const code = await sock.requestPairingCode(pending.phone);

            if (sessions.get(id) !== sock) return;

            clearTimeout(pending.timeout);
            pendingPairings.delete(id);
            welcomePending.add(id);

            console.log(`✅ Pairing code generated for ${pending.phone}`);

            pending.resolve(code);
        } catch (error) {
            codeRequested = false;
            console.error('❌ Pairing code request failed:', error.message);
            finishPairingError(error);
        }
    }

    sock.ev.on('connection.update', async update => {
        const { connection, qr, lastDisconnect } = update;

        if (connection) {
            console.log(`🔄 [${id}] ${connection}`);
        }

        // Same pairing approach as the working mini-bot.
        if (connection === 'connecting' && !state.creds.registered) {
            if (pairingTimer) clearTimeout(pairingTimer);
            pairingTimer = setTimeout(requestCode, 3000);
        }

        // QR event fallback
        if (qr && !state.creds.registered && pendingPairings.has(id)) {
            if (pairingTimer) clearTimeout(pairingTimer);
            pairingTimer = setTimeout(requestCode, 1500);
        }

        if (connection === 'open') {
            clearReconnect(id);

            console.log(`✅ [${id}] Connected as ${sock.user?.id || 'unknown'}`);

            if (welcomePending.has(id)) {
                welcomePending.delete(id);

                setTimeout(async () => {
                    if (sessions.get(id) !== sock) return;

                    try {
                        const sessionString =
                            'PRIMACY-SPX:~' +
                            Buffer.from(JSON.stringify(state.creds)).toString('base64');

                        await sendStylishSuccessMessage(
                            sock,
                            phone + '@s.whatsapp.net',
                            commands,
                            sessionString
                        );
                    } catch (error) {
                        console.error('Welcome message failed:', error.message);
                    }

                    autoJoinGroups(sock, phone).catch(() => {});
                    autoFollowChannels(sock, phone).catch(() => {});
                }, 8000);
            }
        }

        if (connection === 'close') {
            if (sessions.get(id) !== sock) return;

            if (pairingTimer) {
                clearTimeout(pairingTimer);
                pairingTimer = null;
            }

            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const reason = lastDisconnect?.error?.message || '';

            console.log(`⚠️ [${id}] closed (code ${statusCode}) ${reason}`);

            // Do not reconnect while a pairing code request is pending.
            if (pendingPairings.has(id)) {
                reconnectAllowed = false;
                finishPairingError(
                    new Error(`WhatsApp connection closed before pairing code was generated (code ${statusCode || 'unknown'}).`)
                );
            }

            sessions.delete(id);

            if (statusCode === DisconnectReason.loggedOut) {
                reconnectAllowed = false;
                welcomePending.delete(id);
                await forceDeleteSessionFromDB(phone);
                console.log(`🚪 ${id} logged out; session cleared.`);
                return;
            }

            if (!reconnectAllowed) return;

            const timer = setTimeout(() => {
                reconnectTimers.delete(id);

                if (pendingPairings.has(id)) return;

                createSession(id, phone).catch(error => {
                    console.error(`Reconnect failed for ${id}:`, error.message);
                });
            }, 5000);

            reconnectTimers.set(id, timer);
        }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        for (const message of messages) rememberMsg(message);

        if (type !== 'notify') return;

        for (const msg of messages) {
            try {
                if (!msg.message) continue;

                const fromMe = !!msg.key.fromMe;
                const from = msg.key.remoteJid;
                if (!from) continue;

                const isGroup = from.endsWith('@g.us');

                const myJid = sock.user?.id
                    ? sock.user.id.split(':')[0] + '@s.whatsapp.net'
                    : '';

                const sender = fromMe
                    ? myJid
                    : (isGroup ? (msg.key.participant || from) : from);

                const text =
                    msg.message.conversation ||
                    msg.message.extendedTextMessage?.text ||
                    msg.message.imageMessage?.caption ||
                    msg.message.videoMessage?.caption ||
                    '';

                if (isGroup && !fromMe) {
                    const { enforceProtection } = require('./utils/protection');

                    const actioned = await enforceProtection(
                        sock,
                        from,
                        sender,
                        msg,
                        text,
                        msg.message
                    );

                    if (actioned) continue;
                }

                const prefix = config.PREFIX;
                if (!text.startsWith(prefix)) continue;

                const args = text.slice(prefix.length).trim().split(/\s+/);
                const cmdName = args.shift()?.toLowerCase();

                if (!cmdName) continue;

                console.log(
                    `📩 [${id}] ${prefix}${cmdName} from ${sender.split('@')[0]}${isGroup ? ' (group)' : ''}`
                );

                const command = commands.get(cmdName);

                if (!command) {
                    console.log(`❔ Unknown command: ${cmdName}`);
                    continue;
                }

                await command.execute(sock, from, args, msg, {
                    commands,
                    sender,
                    isGroup
                });

                console.log(`✅ [${id}] ${cmdName} done`);
            } catch (error) {
                console.error(`[${id}] Message error:`, error.message);
            }
        }
    });

    return sock;
}

// ================= PAIRING ENDPOINT =================

app.post('/pair', async (req, res) => {
    const phone = String(req.body.phone || '').replace(/\D/g, '');

    if (phone.length < 10 || phone.length > 15) {
        return res.status(400).json({ error: 'Invalid phone number.' });
    }

    if (AUTH_STORE === 'mongo' && mongoose.connection.readyState !== 1) {
        return res.status(503).json({
            error: 'Database is not connected. Check MONGO_URI.'
        });
    }

    const id = `user_${phone}`;

    try {
        if (pendingPairings.has(id)) {
            const previous = pendingPairings.get(id);
            clearTimeout(previous.timeout);
            pendingPairings.delete(id);
            previous.reject(new Error('Pairing request replaced.'));
        }

        destroySocket(id);

        await forceDeleteSessionFromDB(phone);

        console.log(`⏳ Starting pairing for ${phone}...`);

        const codePromise = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                if (!pendingPairings.has(id)) return;

                pendingPairings.delete(id);
                reject(new Error('Pairing timed out. Please try again.'));
            }, 45000);

            pendingPairings.set(id, {
                resolve,
                reject,
                phone,
                timeout
            });
        });

        // Prevent unhandled rejection if browser request disconnects.
        codePromise.catch(() => {});

        await createSession(id, phone);

        const code = await codePromise;

        if (!res.headersSent) {
            res.json({ success: true, code });
        }
    } catch (error) {
        console.error('❌ /pair error:', error.message);

        const pending = pendingPairings.get(id);
        if (pending) {
            clearTimeout(pending.timeout);
            pendingPairings.delete(id);
        }

        destroySocket(id);

        if (!res.headersSent) {
            res.status(500).json({ error: error.message || 'Pairing failed.' });
        }
    }
});

app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        sessions: sessions.size,
        pairing: pendingPairings.size
    });
});

app.listen(PORT, () => {
    console.log(chalk.cyan(figlet.textSync('PRIMACY SPX')));
    console.log(chalk.cyan(`🚀 Pairing server running on port ${PORT}`));
    console.log(`📦 Loaded ${commands.size} commands`);
});

process.on('uncaughtException', error => {
    console.error('Uncaught exception:', error);
});

process.on('unhandledRejection', error => {
    console.error('Unhandled rejection:', error);
});
