const crypto = require('crypto');

/**
 * ArcCloudInterface — music identification via AcrCloud API
 */
class ArcCloudInterface {
    constructor() {
        this.host = process.env.ACR_HOST || process.env.ARCCLOUD_HOST || process.env.ACRCLOUD_HOST;
        this.accessKey = process.env.ACR_ACCESS_KEY || process.env.ARCCLOUD_ACCESS_KEY || process.env.ACRCLOUD_ACCESS_KEY;
        this.accessSecret = process.env.ACR_ACCESS_SECRET || process.env.ARCCLOUD_ACCESS_SECRET || process.env.ACRCLOUD_ACCESS_SECRET;
        this.endpointPath = '/v1/identify';
    }

    isConfigured() {
        return !!(this.host && this.accessKey && this.accessSecret);
    }

    createSignature(dataType, signatureVersion, timestamp) {
        const stringToSign = [
            'POST',
            this.endpointPath,
            this.accessKey,
            dataType,
            signatureVersion,
            timestamp,
        ].join('\n');

        return crypto
            .createHmac('sha1', this.accessSecret)
            .update(stringToSign)
            .digest('base64');
    }

    async identifySong(mediaBuffer) {
        if (!this.isConfigured()) {
            console.warn('[ARCCLOUD] Not configured — skipping identification');
            return null;
        }

        const timestamp = Math.floor(Date.now() / 1000).toString();
        const dataType = 'audio';
        const signatureVersion = '1';
        const signature = this.createSignature(dataType, signatureVersion, timestamp);

        const formData = new FormData();
        const blob = new Blob([mediaBuffer], { type: 'audio/mpeg' });
        formData.append('sample', blob, 'audio.mp3');
        formData.append('sample_bytes', mediaBuffer.length.toString());
        formData.append('access_key', this.accessKey);
        formData.append('data_type', dataType);
        formData.append('signature_version', signatureVersion);
        formData.append('signature', signature);
        formData.append('timestamp', timestamp);

        try {
            const url = `https://${this.host}${this.endpointPath}`;
            console.log(`[ARCCLOUD] Sending audio to ${url}...`);

            const response = await fetch(url, {
                method: 'POST',
                body: formData,
            });

            if (!response.ok) {
                console.error(`[ARCCLOUD] HTTP ${response.status}`);
                return null;
            }

            const data = await response.json();
            return this.extractTrackInfo(data);
        } catch (err) {
            console.error('[ARCCLOUD] Identification failed:', err.message);
            return null;
        }
    }

    extractTrackInfo(data) {
        if (!data || data.status?.code !== 0) {
            console.log('[ARCCLOUD] No match found, status:', data?.status);
            return null;
        }

        const music = data.metadata?.music?.[0];
        if (!music) return null;

        return {
            title: music.title || null,
            artist: music.artists?.[0]?.name || null,
            album: music.album?.name || null,
            score: music.score || null,
        };
    }
}

module.exports = ArcCloudInterface;
