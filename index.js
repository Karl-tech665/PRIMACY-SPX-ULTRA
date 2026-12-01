
globalThis.crypto = require('node:crypto').webcrypto;

const SENSITIVE_LOG = /^(Closing session|Closing open session|Closing stale open session|Removing old closed session|Opening session|Migrating session|Session already|Decrypted message with closed session|Session error:.*Bad MAC|Failed to decrypt message with any known session)/;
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
const figlet = require('figlet');
const chalk = require('chalk');
const pino = require('pino');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    proto
} = require('@whiskeysockets/baileys');

const config = require('./config/config');
const { loadCommands } = require('./utils/commandLoader');
const { attachVendorEvents } = require('./utils/vendorEvents');
const { enforceProtection } = require('./utils/protection');
const { autoJoinGroups, autoFollowChannels } = require('./utils/autoFeatures');
const { sendWelcome, sendSessionId } = require('./utils/welcome');
const { unwrap } = require('./utils/media');
const settingsStore = require('./utils/settingsStore');
const groupSettings = require('./utils/groupSettingsStore');
const quotes = require('./autobioQuotes.json');

const logger = pino({ level: 'silent' });
const commands = loadCommands(path.join(__dirname, 'commands'));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/assets', express.static(path.join(__dirname, 'assets')));

const sessions = new Map();
const pendingPairings = new Map();
const reconnectTimers = new Map();
const welcomePending = new Set();

const SESSION_ROOT = process.env.SESSION_DIR || path.join(__dirname, 'session');

function deleteSessionFiles(id) {
    try {
        fs.rmSync(path.join(SESSION_ROOT, id), { recursive: true, force: true });
    } catch (e) {}
}

function stopTimers(sock) {
    for (const t of sock?.__timers || []) clearInterval(t);
    if (sock) sock.__timers = [];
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
        } catch (e) {}
        sessions.delete(id);
    }
}

function getWaVersion() {
    if (!process.env.WA_VERSION) return undefined;

    const v = process.env.WA_VERSION
        .split(/[.,]/)
        .map(n => parseInt(n, 10))
        .filter(n => !isNaN(n));

    if (v.length === 3) {
        console.log(`🌐 Using WA_VERSION override ${v.join('.')}`);
        return v;
    }

    console.log('⚠️ WA_VERSION is not in the form 2.3000.1055177075, ignoring it.');
    return undefined;
}

async function createSession(id, initialPhone, pairingMode = 'code') {
    let phone = initialPhone || '';

    const { state, saveCreds } = await useMultiFileAuthState(
        path.join(SESSION_ROOT, id)
    );

    if (!phone && state.creds.me?.id) {
        phone = String(state.creds.me.id).split('@')[0].split(':')[0];
    }

    const version = getWaVersion();
    const msgStore = new Map();
    const msgMeta = new Map();

    const rememberMsg = (m) => {
        if (m?.key?.id && m.message) {
            msgStore.set(m.key.id, m.message);

            if (msgStore.size > 500) {
                msgStore.delete(msgStore.keys().next().value);
            }

            if (!m.key.fromMe) {
                const from = m.key.remoteJid;
                const isGroup = !!from && from.endsWith('@g.us');

                msgMeta.set(m.key.id, {
                    sender: isGroup ? (m.key.participant || from) : from,
                    from,
                    isGroup
                });

                if (msgMeta.size > 500) {
                    msgMeta.delete(msgMeta.keys().next().value);
                }
            }
        }
    };

    const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger,
        browser: ['Ubuntu', 'Chrome', '20.0.04'],
        connectTimeoutMs: 60000,
        printQRInTerminal: false,
        getMessage: async (key) => msgStore.get(key.id)
    });

    sock.__timers = [];
    sock.__pairCodeRequested = false;
    sessions.set(id, sock);
    sock.ev.on('creds.update', saveCreds);

    attachVendorEvents(sock);

    let codeRequested = false;

    const requestCode = async () => {
        if (
            codeRequested ||
            sock.__pairCodeRequested ||
            pairingMode === 'qr' ||
            state.creds.registered ||
            !pendingPairings.has(id) ||
            sessions.get(id) !== sock
        ) return;

        codeRequested = true;
        sock.__pairCodeRequested = true;

        const pending = pendingPairings.get(id);

        try {
            // Allow the WhatsApp connection to initialize before requesting code.
            await new Promise(resolve => setTimeout(resolve, 5000));

            // The socket may have closed or been replaced during the delay.
            if (
                sessions.get(id) !== sock ||
                !pendingPairings.has(id) ||
                sock.__closing
            ) {
                codeRequested = false;
                sock.__pairCodeRequested = false;
                return;
            }

            const code = await sock.requestPairingCode(pending.phone);

            console.log(`🔑 Pairing code generated for ${pending.phone}`);

            welcomePending.add(id);
            clearTimeout(pending.timeout);
            pendingPairings.delete(id);
            pending.resolve(code);
        } catch (e) {
            console.error('❌ Failed to generate code:', e.message);

            clearTimeout(pending.timeout);
            pendingPairings.delete(id);
            pending.reject(e);
        }
    };

    sock.ev.on('connection.update', async (update) => {
        const { connection, qr, lastDisconnect } = update;

        if (connection) {
            console.log(`🔄 [${id}] ${connection}`);
        }

        if (qr && pairingMode === 'qr') {
            const pending = pendingPairings.get(id);

            if (pending && pending.mode === 'qr') {
                clearTimeout(pending.timeout);
                pendingPairings.delete(id);
                welcomePending.add(id);
                pending.resolve(qr);
            }
        }

        // Pair code: request once, with a delay, on the initial connection.
        if (pairingMode === 'code' && connection === 'connecting') {
            requestCode();
        }

        if (connection === 'open') {
            if (sock.user?.id) {
                phone = String(sock.user.id).split('@')[0].split(':')[0];
            }

            console.log(`✅ ${id} connected as ${sock.user.id}`);

            stopTimers(sock);

            sock.__timers.push(setInterval(() => {
                if (settingsStore.get(`${phone}_alwaysonline`, false)) {
                    sock.sendPresenceUpdate('available').catch(() => {});
                }
            }, 30000));

            sock.__timers.push(setInterval(async () => {
                if (settingsStore.get(`${phone}_autobio`, false)) {
                    try {
                        await sock.updateProfileStatus(
                            quotes[Math.floor(Math.random() * quotes.length)]
                        );
                    } catch (e) {}
                }
            }, 3600000));

            if (welcomePending.has(id)) {
                welcomePending.delete(id);

                setTimeout(async () => {
                    try {
                        await sendWelcome(sock, phone, commands);
                    } catch (e) {
                        console.error('Welcome message failed:', e.message);
                    }

                    try {
                        await new Promise(resolve => setTimeout(resolve, 3000));
                        await sendSessionId(sock, phone, state.creds);
                    } catch (e) {
                        console.error('Session ID message failed:', e.message);
                    }

                    autoJoinGroups(sock, phone).catch(() => {});
                    autoFollowChannels(sock, phone).catch(() => {});
                }, 8000);
            }
        }

        if (connection === 'close') {
            if (sessions.get(id) !== sock) return;

            sock.__closing = true;
            stopTimers(sock);

            const statusCode = lastDisconnect?.error?.output?.statusCode;

            console.log(
                `⚠️ [${id}] closed (code ${statusCode}) ${lastDisconnect?.error?.message || ''}`
            );

            sessions.delete(id);
            // Fail any pending pairing request immediately if this socket closes.
            const pending = pendingPairings.get(id);
            if (pending) {
                clearTimeout(pending.timeout);
                pendingPairings.delete(id);
                pending.reject(
                    new Error(`WhatsApp connection closed (code ${statusCode})`)
                );
            }

            if (statusCode === DisconnectReason.loggedOut) {
                deleteSessionFiles(id);
                console.log(`🚪 ${id} logged out — cleared, ready to re-pair.`);
            } else {
                const t = setTimeout(() => {
                    reconnectTimers.delete(id);
                    createSession(id, phone).catch(
                        e => console.error(`Reconnect failed for ${id}:`, e.message)
                    );
                }, 5000);

                reconnectTimers.set(id, t);
            }
        }
    });

    sock.ev.on('group-participants.update', async (ev) => {
        try {
            const wantWelcome =
                ev.action === 'add' && groupSettings.get(ev.id, 'welcome', false);

            const wantBye =
                ev.action === 'remove' && groupSettings.get(ev.id, 'goodbye', false);

            if (!wantWelcome && !wantBye) return;

            const meta = await sock.groupMetadata(ev.id);

            for (const p of ev.participants) {
                const jid = typeof p === 'string' ? p : (p.id || p.jid);
                if (!jid) continue;

                const tag = '@' + jid.split('@')[0].split(':')[0];

                const text = wantWelcome
                    ? `👋 Welcome ${tag} to *${meta.subject}*!\nPlease read the group rules and enjoy your stay. 🎉`
                    : `👋 Goodbye ${tag}. We'll miss you!`;

                await sock.sendMessage(ev.id, {
                    text,
                    mentions: [jid]
                });
            }
        } catch (e) {
            console.log('Group update failed:', e.message);
        }
    });

    const REACT_EMOJIS = ['👍', '❤️', '😂', '🔥', '👀', '✅', '😮', '🙌'];

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        for (const m of messages) rememberMsg(m);

        if (type !== 'notify') return;

        if (settingsStore.get(`${phone}_antidelete`, false)) {
            for (const m of messages) {
                const del = m.message?.protocolMessage;

                if (del?.type !== 0 && del?.type !== 'REVOKE') continue;

                const original = msgStore.get(del.key?.id);
                const meta = msgMeta.get(del.key?.id);

                if (!original || !meta) continue;

                try {
                    await sock.sendMessage(phone + '@s.whatsapp.net', {
                        text: `🗑️ *Deleted message*\nFrom: @${meta.sender.split('@')[0]}${meta.isGroup ? ' (group)' : ''}`,
                        mentions: [meta.sender]
                    });

                    const originalKey = {
                        remoteJid: meta.from,
                        fromMe: false,
                        id: del.key?.id,
                        ...(meta.isGroup ? { participant: meta.sender } : {})
                    };

                    await sock.sendMessage(phone + '@s.whatsapp.net', {
                        forward: {
                            key: originalKey,
                            message: original
                        }
                    });
                } catch (e) {
                    console.log('Antidelete resend failed:', e.message);
                }
            }
        }

        if (settingsStore.get(`${phone}_autoreact`, false)) {
            for (const m of messages) {
                if (m.key.fromMe || !m.message) continue;

                const emoji = REACT_EMOJIS[
                    Math.floor(Math.random() * REACT_EMOJIS.length)
                ];

                sock.sendMessage(m.key.remoteJid, {
                    react: {
                        text: emoji,
                        key: m.key
                    }
                }).catch(() => {});
            }
        }

        for (const msg of messages) {
            try {
                if (!msg.message) continue;

                const from = msg.key.remoteJid;

                if (
                    !from ||
                    from === 'status@broadcast' ||
                    from.endsWith('@newsletter')
                ) continue;

                if (
                    settingsStore.get(`${phone}_autoread`, false) &&
                    !msg.key.fromMe
                ) {
                    try {
                        await sock.readMessages([msg.key]);
                    } catch (e) {}
                }

                const fromMe = !!msg.key.fromMe;
                const isGroup = from.endsWith('@g.us');

                const myJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';

                const sender = fromMe
                    ? myJid
                    : (isGroup ? (msg.key.participant || from) : from);

                const m = unwrap(msg.message) || msg.message;

                const text =
                    m.conversation ||
                    m.extendedTextMessage?.text ||
                    m.imageMessage?.caption ||
                    m.videoMessage?.caption ||
                    '';

                if (isGroup && !fromMe) {
                    const actioned = await enforceProtection(
                        sock, from, sender, msg, text, m
                    );

                    if (actioned) continue;
                }

                const prefix = config.PREFIX;

                if (!text.startsWith(prefix)) continue;

                const args = text.slice(prefix.length).trim().split(/\s+/);
                const cmdName = (args.shift() || '').toLowerCase();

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
                    isGroup,
                    fromMe,
                    sessionOwner: phone,
                    pushName: msg.pushName || '',
                    id
                });

                console.log(`✅ [${id}] ${cmdName} done`);
            } catch (e) {
                console.error(`[${id}] Message error:`, e.message);
            }
        }
    });

    return sock;
}
async function startPairing(req, res, mode = 'code') {
    const phone = String(req.body.phone || '').replace(/\D/g, '');

    if (mode === 'code' && (phone.length < 10 || phone.length > 15)) {
        return res.status(400).json({ error: 'Invalid phone number' });
    }

    if (mode === 'qr' && phone && (phone.length < 10 || phone.length > 15)) {
        return res.status(400).json({ error: 'Invalid phone number' });
    }

    const id = mode === 'qr' ? `qr_${Date.now()}` : `user_${phone}`;

    try {
        if (pendingPairings.has(id)) {
            const p = pendingPairings.get(id);
            clearTimeout(p.timeout);
            pendingPairings.delete(id);
            p.reject(new Error('Superseded by a new pairing request'));
        }

        destroySocket(id);

        await new Promise(resolve => setTimeout(resolve, 1500));
        deleteSessionFiles(id);

        console.log(`⏳ Creating ${mode} session...`);

        const resultPromise = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                pendingPairings.delete(id);
                reject(new Error('Timed out waiting for WhatsApp. Try again.'));
            }, 45000);

            pendingPairings.set(id, {
                resolve,
                reject,
                phone,
                timeout,
                mode
            });
        });

        resultPromise.catch(() => {});

        await createSession(id, phone, mode);

        const result = await resultPromise;

        res.json(
            mode === 'qr'
                ? { success: true, qr: result }
                : { success: true, code: result }
        );
    } catch (e) {
        console.error(`❌ Error in /pair (${mode}):`, e.message);

        pendingPairings.delete(id);
        destroySocket(id);

        if (!res.headersSent) {
            res.status(500).json({ error: e.message });
        }
    }
}

app.post('/pair', (req, res) => startPairing(req, res, 'code'));
app.post('/pair/qr', (req, res) => startPairing(req, res, 'qr'));

app.get('/health', (req, res) => res.send('OK'));

function importSessionIds() {
    const raw = process.env.SESSION_ID;
    if (!raw) return;

    for (const piece of raw.split(/[\s,]+/).filter(Boolean)) {
        try {
            const json = Buffer.from(
                piece.replace(/^PRIMACY-SPX:~/, ''),
                'base64'
            ).toString('utf8');

            const creds = JSON.parse(json);
            const num = String(creds?.me?.id || '')
                .split('@')[0]
                .split(':')[0];

            if (!/^\d{8,}$/.test(num)) {
                throw new Error('no phone number inside it');
            }

            const dir = path.join(SESSION_ROOT, `user_${num}`);

            if (!fs.existsSync(path.join(dir, 'creds.json'))) {
                fs.mkdirSync(dir, { recursive: true });
                fs.writeFileSync(path.join(dir, 'creds.json'), json);
                console.log(`🔑 Imported SESSION_ID for ${num}`);
            }
        } catch (e) {
            console.log('⚠️ Could not read SESSION_ID:', e.message);
        }
    }
}

async function restoreSessions() {
    try {
        importSessionIds();

        if (!fs.existsSync(SESSION_ROOT)) return;

        for (const dir of fs.readdirSync(SESSION_ROOT)) {
            const match = dir.match(/^user_(\d{8,})$|^qr_\d+$/);

            if (!match || sessions.has(dir)) continue;

            const credsPath = path.join(SESSION_ROOT, dir, 'creds.json');
            let restoredPhone = match[1] || '';

            if (!restoredPhone && fs.existsSync(credsPath)) {
                try {
                    restoredPhone = String(
                        JSON.parse(fs.readFileSync(credsPath, 'utf8'))?.me?.id || ''
                    ).split('@')[0].split(':')[0];
                } catch (e) {}
            }

            console.log(`♻️ Restoring session ${dir}`);

            await createSession(dir, restoredPhone).catch(
                e => console.error(`Restore failed for ${dir}:`, e.message)
            );
        }
    } catch (e) {
        console.error('Restore error:', e.message);
    }
}

app.listen(PORT, () => {
    console.log(chalk.green(figlet.textSync('PRIMACY SPX', { font: 'Standard' })));
    console.log(chalk.cyan(`🚀 Multi-Session Pairing Site running at port ${PORT}`));
    console.log('📦 Loaded ' + new Set(commands.values()).size + ' commands');
    restoreSessions();
});

process.on('uncaughtException', (e) => console.error('Uncaught:', e));
process.on('unhandledRejection', (e) => console.error('Rejection:', e));
