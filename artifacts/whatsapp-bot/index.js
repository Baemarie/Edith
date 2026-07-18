require('dotenv').config();

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcodeTerminal = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');

const MessagePreprocessor = require('./modules/MessagePreprocessor');
const LLMInterface = require('./modules/LLMInterface');
const ResponseFormatter = require('./modules/ResponseFormatter');
const LoggerDB = require('./modules/LoggerDB');
const ArcCloudInterface = require('./modules/ArcCloudInterface');
const { downloadMediaDirect } = require('./modules/MediaDecryptor');

// ─── Module instances ────────────────────────────────────────────────────────
const messagePreprocessor = new MessagePreprocessor();
const llmInterface = new LLMInterface();
const responseFormatter = new ResponseFormatter();
const loggerDB = new LoggerDB();
const arcCloudInterface = new ArcCloudInterface();

// ─── Chromium path resolution ─────────────────────────────────────────────────
function resolveChromiumPath() {
    // 1. Explicit env vars (highest priority — set externally if needed)
    const envPaths = [
        process.env.PUPPETEER_EXECUTABLE_PATH,
        process.env.CHROME_BIN,
        process.env.CHROMIUM_PATH,
    ];
    for (const p of envPaths) {
        if (p && fs.existsSync(p)) return p;
    }

    // 2. Standard Linux / Windows paths
    const knownPaths = [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium-browser',
        '/usr/bin/chromium',
        '/usr/local/bin/chromium',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    for (const p of knownPaths) {
        if (fs.existsSync(p)) return p;
    }

    // NOTE: Nix store scan intentionally omitted — /nix/store has 100k+ entries
    // and readdirSync blocks startup for minutes. Set PUPPETEER_EXECUTABLE_PATH
    // env var instead (e.g. to the chromium binary found in /nix/store/...).

    return null;
}

// ─── Path helpers ─────────────────────────────────────────────────────────────
const PROJECT_ROOT = __dirname;
const sessionsDir = path.join(PROJECT_ROOT, 'sessions');
const cacheDir = path.join(PROJECT_ROOT, '.wwebjs_cache');
const qrFile = path.join(PROJECT_ROOT, 'qr-code.png');

function removeProjectPath(targetPath) {
    const resolved = path.resolve(targetPath);
    if (!resolved.startsWith(PROJECT_ROOT)) {
        console.warn(`[SECURITY] Refusing to delete path outside project: ${resolved}`);
        return;
    }
    if (fs.existsSync(resolved)) {
        fs.rmSync(resolved, { recursive: true, force: true });
        console.log(`[CLEANUP] Removed: ${resolved}`);
    }
}

// ─── Session cleanup ──────────────────────────────────────────────────────────
function cleanupSession() {
    console.log('[STARTUP] Cleaning up old session data...');
    removeProjectPath(sessionsDir);
    removeProjectPath(cacheDir);
    removeProjectPath(qrFile);
    fs.mkdirSync(sessionsDir, { recursive: true });
    console.log('[STARTUP] Session cleanup complete. Fresh start.');
}

function hasExistingSession() {
    // LocalAuth saves session under sessions/<clientId>/Default/
    const sessionPath = path.join(sessionsDir, 'session-quiz-bot-session');
    return fs.existsSync(sessionPath);
}

// ─── Bot state ────────────────────────────────────────────────────────────────
let isReady = false;
let isQuizMode = false;
let isStealthMode = false;
let isBTMode = false;
let isIDMode = false;
let targetedUserId = null;

// ─── Menu ─────────────────────────────────────────────────────────────────────
function printMenu() {
    return `📚 *Menu des commandes*
.nexton  → Active le mode quiz
.nextons → Désactive le mode quiz
.lesgo   → Active le mode stealth
.bien    → Désactive le mode stealth
.bt      → Active le mode BT (audio -> anime)
.rt      → Désactive le mode BT
.id      → Active le mode ID (image)
.rd      → Désactive le mode ID
next     → Active le ciblage (reply/mention)
nx       → Désactive le ciblage
.menu    → Affiche cette aide`;
}

// ─── Utility functions ────────────────────────────────────────────────────────
function isAudioLike(mimeType) {
    if (!mimeType) return false;
    return mimeType.startsWith('audio/') ||
        mimeType.includes('ogg') ||
        mimeType.includes('mp3') ||
        mimeType.includes('mpeg');
}

function isImageLike(mimeType) {
    if (!mimeType) return false;
    return mimeType.startsWith('image/');
}

function normalizeChatId(id) {
    if (!id) return null;
    if (typeof id === 'string') return id;
    if (id._serialized) return id._serialized;
    if (id.user && id.server) return `${id.user}@${id.server}`;
    return String(id);
}

async function downloadMediaWithRetry(message, maxRetries = 2) {
    // 1. Essayer la méthode Puppeteer (whatsapp-web.js natif)
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const media = await message.downloadMedia();
            if (media) return media;
        } catch (err) {
            console.warn(`[MEDIA] Puppeteer attempt ${attempt}/${maxRetries} failed: ${err.message}`);
            if (attempt < maxRetries) {
                await new Promise(r => setTimeout(r, 1000 * attempt));
            }
        }
    }

    // 2. Fallback : téléchargement + décryptage direct en Node.js (bypass Chrome)
    console.log('[MEDIA] Puppeteer failed — trying direct Node.js download...');
    const media = await downloadMediaDirect(message);
    if (media) return media;

    return null;
}

async function tryReact(client, message, emoji) {
    try {
        await message.react(emoji);
        console.log(`[REACT] Reacted with ${emoji} (native)`);
    } catch (err) {
        console.warn(`[REACT] Native react failed, trying fallback:`, err.message);
        try {
            const msgId = message.id._serialized || message.id;
            await client.pupPage.evaluate(async (id, reaction) => {
                const msg = window.Store?.Msg?.get(id);
                if (msg) {
                    await window.Store?.SendReaction?.sendReactionToMessage(msg, reaction);
                }
            }, msgId, emoji);
            console.log(`[REACT] Reacted with ${emoji} (fallback)`);
        } catch (fallbackErr) {
            console.error(`[REACT] Fallback also failed:`, fallbackErr.message);
        }
    }
}

async function resolveTargetFromCommand(message) {
    // 1. Try quoted message
    try {
        if (message.hasQuotedMsg) {
            const quoted = await message.getQuotedMessage();
            if (quoted) {
                const id = quoted.author || quoted.from;
                if (id) return normalizeChatId(id);
            }
        }
    } catch (_) {}

    // 2. Try getMentions()
    try {
        const mentions = await message.getMentions();
        if (mentions && mentions.length > 0) {
            return normalizeChatId(mentions[0].id);
        }
    } catch (_) {}

    // 3. Try mentionedIds
    try {
        if (message.mentionedIds && message.mentionedIds.length > 0) {
            return normalizeChatId(message.mentionedIds[0]);
        }
    } catch (_) {}

    // 4. Fallback via _data
    try {
        const data = message._data;
        if (data) {
            if (data.quotedMsg) {
                const q = data.quotedMsg;
                const id = q.participant || q.from || (q.sender && q.sender.id);
                if (id) return normalizeChatId(id);
            }
            if (data.quotedParticipant) return normalizeChatId(data.quotedParticipant);
            if (data.mentionedJidList && data.mentionedJidList.length > 0) {
                return normalizeChatId(data.mentionedJidList[0]);
            }
        }
    } catch (_) {}

    return null;
}

function generateFallbackAnswer(question) {
    const q = question.toLowerCase();
    const answers = [
        { keywords: ['capitaine', 'equipage', 'chapeau de paille', 'luffy', 'one piece', 'nakama', 'straw hat'], answer: 'Monkey D. Luffy' },
        { keywords: ['gear 5', 'nika', 'awakening luffy'], answer: 'Gear 5 / Sun God Nika' },
        { keywords: ['zero', 'lelouch', 'code geass', 'britannian'], answer: 'Lelouch vi Britannia / Zero' },
        { keywords: ['kira', 'death note', 'yagami', 'shinigami'], answer: 'Light Yagami / Kira' },
        { keywords: ['grimoire', 'clover', 'black clover', 'asta', 'yuno'], answer: 'Asta' },
        { keywords: ['jojo', 'bizarre adventure', 'stand utilisateur', 'stand user'], answer: 'Joestar' },
        { keywords: ['vinland saga', 'thorfinn', 'askeladd', 'viking'], answer: 'Thorfinn' },
        { keywords: ['kaneki', 'ghoul', 'tokyo ghoul', 'ccg'], answer: 'Ken Kaneki' },
        { keywords: ['titan', 'eren', 'attack on titan', 'shingeki', 'levi'], answer: 'Eren Yeager' },
        { keywords: ['naruto', 'hokage', 'uzumaki', 'kyubi', 'konoha'], answer: 'Naruto Uzumaki' },
        { keywords: ['sasuke', 'uchiha', 'sharingan', 'rinnegan'], answer: 'Sasuke Uchiha' },
        { keywords: ['goku', 'saiyan', 'dragon ball', 'saiyen', 'vegeta'], answer: 'Son Goku' },
        { keywords: ['zoro', 'roronoa', 'santoryu', 'trois sabres'], answer: 'Roronoa Zoro' },
        { keywords: ['nami', 'navigatrice', 'orange hair navigator'], answer: 'Nami' },
    ];

    for (const { keywords, answer } of answers) {
        for (const kw of keywords) {
            if (q.includes(kw)) return answer;
        }
    }
    return null;
}

// ─── Client setup ─────────────────────────────────────────────────────────────
// Only wipe session if there's none saved — preserve existing session to skip QR
if (!hasExistingSession()) {
    cleanupSession();
} else {
    console.log('[STARTUP] Existing session found — will reuse (no QR needed)');
    fs.mkdirSync(sessionsDir, { recursive: true });
}
const chromiumPath = resolveChromiumPath();
if (chromiumPath) {
    console.log(`[CHROMIUM] Using: ${chromiumPath}`);
} else {
    console.warn('[CHROMIUM] No Chromium found — will rely on Puppeteer defaults');
}

const client = new Client({
    authStrategy: new LocalAuth({
        clientId: 'quiz-bot-session',
        dataPath: sessionsDir,
    }),
    puppeteer: {
        headless: true,
        executablePath: chromiumPath || undefined,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--no-first-run',
            '--disable-extensions',
            // Reduce unnecessary Chrome overhead without blocking WhatsApp Web networking
            '--disable-background-timer-throttling',
            '--disable-client-side-phishing-detection',
            '--disable-default-apps',
            '--disable-hang-monitor',
            '--disable-popup-blocking',
            '--disable-prompt-on-repost',
            '--disable-translate',
            '--safebrowsing-disable-auto-update',
            '--mute-audio',
            '--window-size=1280,720',
        ],
        timeout: 120000, // 2 min — WhatsApp Web can be slow to initialize
    },
});

// ─── QR handler ───────────────────────────────────────────────────────────────
client.on('qr', (qr) => {
    if (isReady) return;
    console.log('\n╔════════════════════════════════════════════════╗');
    console.log('║         SCAN THIS QR CODE WITH YOUR           ║');
    console.log('║            WHATSAPP TO LOG IN                 ║');
    console.log('╚════════════════════════════════════════════════╝\n');
    qrcodeTerminal.generate(qr, { small: true });
});

// ─── Ready handler ────────────────────────────────────────────────────────────
client.on('ready', () => {
    isReady = true;
    console.log('\n╔════════════════════════════════════════════════╗');
    console.log('║         ✅ WHATSAPP BOT IS READY!              ║');
    console.log('║   Send .menu in any chat to see commands       ║');
    console.log('╚════════════════════════════════════════════════╝\n');
});

// ─── Owner commands (fromMe) ──────────────────────────────────────────────────
client.on('message_create', async (message) => {
    if (!message.fromMe) return;
    if (message.isStatus) return;

    const body = (message.body || '').trim();

    if (body === '.nexton') {
        isQuizMode = true;
        console.log('[MODE] Quiz mode activé');
        await message.reply('UwU');
    } else if (body === '.nextons') {
        isQuizMode = false;
        console.log('[MODE] Quiz mode désactivé');
        await message.reply('UwU');
    } else if (body === '.lesgo') {
        isStealthMode = true;
        console.log('[MODE] Stealth mode activé');
        await tryReact(client, message, '❤️');
    } else if (body === '.bien') {
        isStealthMode = false;
        console.log('[MODE] Stealth mode désactivé');
        await tryReact(client, message, '❤️');
    } else if (body === '.bt') {
        isBTMode = true;
        console.log('[MODE] BT mode activé (audio → anime)');
        await tryReact(client, message, '❤️');
    } else if (body === '.rt') {
        isBTMode = false;
        console.log('[MODE] BT mode désactivé');
        await tryReact(client, message, '❤️');
    } else if (body === '.id') {
        isIDMode = true;
        console.log('[MODE] ID mode activé (image → identification)');
        await tryReact(client, message, '❤️');
    } else if (body === '.rd') {
        isIDMode = false;
        console.log('[MODE] ID mode désactivé');
        await tryReact(client, message, '❤️');
    } else if (body === '.menu') {
        await message.reply(printMenu());
    } else if (body === 'next') {
        const target = await resolveTargetFromCommand(message);
        targetedUserId = target;
        if (target) {
            console.log(`[TARGET] Ciblage défini sur : ${target}`);
        } else {
            console.log('[TARGET] Impossible de résoudre la cible (reply ou mention requis)');
        }
    } else if (body === 'nx') {
        targetedUserId = null;
        console.log('[TARGET] Ciblage désactivé');
    }
});

// ─── Incoming message handler ─────────────────────────────────────────────────
client.on('message', async (message) => {
    if (message.fromMe) return;
    if (message.isStatus) return;

    // Always log incoming messages to console for monitoring
    const senderRaw = message.author || message.from || 'unknown';
    const sender = normalizeChatId(senderRaw);
    const preview = message.hasMedia
        ? `[MEDIA: ${message.type}]`
        : (message.body || '').substring(0, 120);
    console.log(`[MSG] from=${sender} | ${preview}`);

    const anyModeActive = isQuizMode || isStealthMode || isBTMode || isIDMode;
    if (!anyModeActive) return;

    // Targeting filter
    if (targetedUserId) {
        const senderId = normalizeChatId(message.author || message.from);
        if (senderId !== targetedUserId) return;
    }

    const text = (message.body || '').trim();

    try {
        // ── BT Mode: audio → anime ──────────────────────────────────────────
        if (isBTMode && message.hasMedia) {
            // Ignore stickers and non-audio types early, before downloading
            if (message.type === 'sticker') return;

            const media = await downloadMediaWithRetry(message);
            if (!media) {
                console.warn('[BT] Media download failed after retries');
                return;
            }

            if (!isAudioLike(media.mimetype)) return;

            console.log('[BT] Audio received, identifying song...');
            const buffer = Buffer.from(media.data, 'base64');
            const trackInfo = await arcCloudInterface.identifySong(buffer);

            let response;
            if (trackInfo) {
                console.log(`[BT] Song identified: ${trackInfo.title} - ${trackInfo.artist}`);
                response = await llmInterface.generateAnimeFromSong(trackInfo);
            } else {
                console.log('[BT] Could not identify song');
                response = 'Nx';
            }

            const formatted = responseFormatter.format(response, 'bt_mode');

            if (isStealthMode) {
                console.log(`[STEALTH/BT] Answer: ${formatted}`);
            } else {
                await message.reply(formatted);
            }

            await loggerDB.logInteraction({
                question: `[BT AUDIO] ${trackInfo ? `${trackInfo.title} - ${trackInfo.artist}` : 'unknown'}`,
                answer: formatted,
                questionType: 'bt_mode',
                sender: normalizeChatId(message.author || message.from),
            });
            return;
        }

        // ── ID Mode: image → identification ─────────────────────────────────
        if (isIDMode && message.hasMedia) {
            // Stickers are image/webp but should not be processed
            if (message.type === 'sticker') return;

            const media = await downloadMediaWithRetry(message);
            if (!media) {
                console.warn('[ID] Media download failed after retries');
                return;
            }

            if (!isImageLike(media.mimetype)) return;

            console.log(`[ID] Image received (${media.mimetype}), identifying...`);
            const userInstruction = text || null;
            const response = await llmInterface.generateIdentificationFromImage(
                media.data,
                media.mimetype,
                userInstruction
            );

            const formatted = responseFormatter.format(response, 'id_mode');

            if (isStealthMode) {
                console.log(`[STEALTH/ID] Answer: ${formatted}`);
            } else {
                await message.reply(formatted);
            }

            await loggerDB.logInteraction({
                question: `[ID IMAGE] ${userInstruction || '(no instruction)'}`,
                answer: formatted,
                questionType: 'id_mode',
                sender: normalizeChatId(message.author || message.from),
            });
            return;
        }

        // ── Quiz / Stealth Mode: text questions ──────────────────────────────
        if ((isQuizMode || isStealthMode) && text) {
            if (!messagePreprocessor.isQuestion(text)) return;

            const { question, questionType } = messagePreprocessor.process(text);

            console.log(`[QUIZ] Question detected (${questionType}): ${question.substring(0, 80)}...`);

            let response = generateFallbackAnswer(question);
            if (response) {
                console.log(`[QUIZ] Fallback answer: ${response}`);
            } else {
                response = await llmInterface.generateResponse(question, questionType);
            }

            const formatted = responseFormatter.format(response, questionType);

            if (isStealthMode) {
                console.log(`[STEALTH] Answer: ${formatted}`);
            } else {
                await message.reply(formatted);
            }

            await loggerDB.logInteraction({
                question,
                answer: formatted,
                questionType,
                sender: normalizeChatId(message.author || message.from),
            });
        }
    } catch (err) {
        console.error('[ERROR] Message processing failed:', err);
        if (isQuizMode && !isStealthMode) {
            try {
                await message.reply('Nx');
            } catch (_) {}
        }
    }
});

// ─── Auth failure & disconnect ────────────────────────────────────────────────
client.on('auth_failure', (msg) => {
    console.error('[AUTH] Authentication failure:', msg);
    console.log('[AUTH] Wiping corrupted session so next restart shows a fresh QR...');
    isReady = false;
    try { cleanupSession(); } catch (_) {}
});

client.on('disconnected', async (reason) => {
    console.warn('[DISCONNECT] Client disconnected:', reason);
    isReady = false;
    isQuizMode = false;
    isStealthMode = false;
    isBTMode = false;
    isIDMode = false;

    console.log('[RECONNECT] Waiting 5s before reinitializing...');
    await new Promise(r => setTimeout(r, 5000));
    try {
        client.initialize();
    } catch (err) {
        console.error('[RECONNECT] Failed to reinitialize:', err.message);
    }
});

// ─── Unhandled rejection recovery ────────────────────────────────────────────
process.on('unhandledRejection', async (reason) => {
    const msg = String(reason?.message || reason || '');

    // Puppeteer page-evaluation errors (e.g. "r: r") are cosmetic — they come
    // from whatsapp-web.js internally and do NOT mean the session is dead.
    // Only reinitialize on confirmed fatal browser/session errors.
    const isFatal =
        msg.includes('Execution context was destroyed') ||
        msg.includes('Target closed') ||
        msg.includes('Session closed');

    const isPuppeteerNoise =
        msg === 'r' ||
        msg === 'r: r' ||
        msg.includes('at #evaluate') ||
        (msg.length < 10 && /^[a-z]/.test(msg)); // single-letter Puppeteer errors

    if (isFatal) {
        console.warn('[RECOVERY] Browser context lost, reinitializing in 5s...');
        await new Promise(r => setTimeout(r, 5000));
        try {
            client.initialize();
        } catch (err) {
            console.error('[RECOVERY] Reinitialization failed:', err.message);
        }
    } else if (!isPuppeteerNoise) {
        console.error('[UNHANDLED REJECTION]', reason);
    }
    // Puppeteer noise → silently swallowed
});

// ─── Graceful shutdown ────────────────────────────────────────────────────────
process.on('SIGINT', async () => {
    console.log('\n[SHUTDOWN] Shutting down...');
    await loggerDB.close();
    process.exit(0);
});

// ─── Bootstrap ────────────────────────────────────────────────────────────────
(async () => {
    console.log('🚀 Starting WhatsApp Quiz Bot...');
    await loggerDB.connect();
    client.initialize();
})();
