/**
 * MediaDecryptor — télécharge et décrypte les médias WhatsApp directement
 * en Node.js, sans passer par Puppeteer/Chrome.
 *
 * WhatsApp chiffre ses médias avec AES-256-CBC. La clé de chiffrement est
 * dérivée via HKDF-SHA256 à partir de la `mediaKey` contenue dans les
 * métadonnées du message.
 */
const crypto = require('crypto');
const https  = require('https');
const http   = require('http');

// ─── HKDF info strings par type de média ─────────────────────────────────────
const HKDF_INFO = {
    image:    'WhatsApp Image Keys',
    video:    'WhatsApp Video Keys',
    audio:    'WhatsApp Audio Keys',
    document: 'WhatsApp Document Keys',
    ptt:      'WhatsApp Audio Keys',   // voice notes
    sticker:  'WhatsApp Image Keys',
};

// ─── HKDF-SHA256 ─────────────────────────────────────────────────────────────
function hkdf(ikm, length, info) {
    // Extract
    const salt = Buffer.alloc(32, 0);
    const prk  = crypto.createHmac('sha256', salt).update(ikm).digest();

    // Expand
    const infoBuffer = Buffer.from(info);
    let   t   = Buffer.alloc(0);
    let   okm = Buffer.alloc(0);
    for (let i = 1; okm.length < length; i++) {
        const hmac = crypto.createHmac('sha256', prk);
        hmac.update(t);
        hmac.update(infoBuffer);
        hmac.update(Buffer.from([i]));
        t   = hmac.digest();
        okm = Buffer.concat([okm, t]);
    }
    return okm.slice(0, length);
}

// ─── Décryptage ───────────────────────────────────────────────────────────────
function decryptMedia(encryptedBuffer, mediaKeyB64, mediaType) {
    const mediaKey = Buffer.from(mediaKeyB64, 'base64');
    const info     = HKDF_INFO[mediaType] || 'WhatsApp Image Keys';
    const derived  = hkdf(mediaKey, 112, info);

    const iv        = derived.slice(0, 16);
    const cipherKey = derived.slice(16, 48);
    // macKey = derived.slice(48, 80) — on skip la vérification MAC

    // Les 10 derniers octets sont le MAC tronqué → on les enlève avant de décrypter
    const encData  = encryptedBuffer.slice(0, encryptedBuffer.length - 10);
    const decipher = crypto.createDecipheriv('aes-256-cbc', cipherKey, iv);
    return Buffer.concat([decipher.update(encData), decipher.final()]);
}

// ─── Téléchargement HTTP(S) brut ──────────────────────────────────────────────
function fetchBuffer(url, redirectCount = 0) {
    return new Promise((resolve, reject) => {
        if (redirectCount > 5) return reject(new Error('Trop de redirections'));

        const lib = url.startsWith('https') ? https : http;
        const req = lib.get(url, { timeout: 25000 }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                return fetchBuffer(res.headers.location, redirectCount + 1)
                    .then(resolve, reject);
            }
            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode}`));
            }
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end',  () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        });
        req.on('error',   reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    });
}

// ─── Point d'entrée public ────────────────────────────────────────────────────
/**
 * Tente de télécharger + décrypter un média WhatsApp directement en Node.js.
 * Retourne `{ data (base64), mimetype }` ou `null` en cas d'échec.
 */
async function downloadMediaDirect(message) {
    try {
        const d = message._data;
        if (!d || !d.mediaKey) {
            console.warn('[MEDIA-DIRECT] Pas de mediaKey dans _data');
            return null;
        }

        // Construire l'URL du serveur WhatsApp
        let url = null;
        if (d.directPath)  url = `https://mmg.whatsapp.net${d.directPath}`;
        else if (d.clientUrl) url = d.clientUrl;

        if (!url) {
            console.warn('[MEDIA-DIRECT] Aucune URL média trouvée dans _data');
            return null;
        }

        console.log(`[MEDIA-DIRECT] Téléchargement direct : ${url.substring(0, 70)}...`);
        const encryptedBuffer = await fetchBuffer(url);

        const decrypted = decryptMedia(encryptedBuffer, d.mediaKey, message.type);

        return {
            data:     decrypted.toString('base64'),
            mimetype: d.mimetype || 'application/octet-stream',
            filename: d.filename || null,
        };
    } catch (err) {
        console.error('[MEDIA-DIRECT] Échec :', err.message);
        return null;
    }
}

module.exports = { downloadMediaDirect };
