/**
 * LLMInterface — interface with Google Gemini API
 */
class LLMInterface {
    constructor() {
        this.apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
        this.model = process.env.GEMINI_MODEL || 'gemini-2.0-flash-lite';
        this.baseUrl = 'https://generativelanguage.googleapis.com/v1beta/models';

        if (!this.apiKey) {
            console.warn('[LLM] Warning: No GOOGLE_API_KEY or GEMINI_API_KEY found');
        }
    }

    constructPrompt(question, questionType) {
        return `[Instructions globales : répondre ultra-concis, vérifier wiki, pas de sources, pas de citations, juste réponses ultra-courtes]

Tu es un assistant de recherche. Règles absolues :
1. Réponses ultra-courtes uniquement — juste la réponse, rien d'autre
2. Pas de sources, pas de liens, pas de guillemets
3. Pas de point à la fin de la réponse
4. Pour les questions sur des animes/mangas : vérifie toujours l'information sur le wiki dédié (fandom.com ou wiki officiel de l'anime). Si l'information n'y figure pas ou si tu n'es pas certain, réponds exactement : Nx
5. Si tu ne connais pas la réponse ou si tu n'es pas sûr : réponds exactement : Nx
6. Exemples de format : "Pikachu, Racaillou" ou "Sasuke" ou "Vrai" — jamais de phrases longues
7. Si on te demande ce que quelqu'un a dit : donne juste le contenu, sans guillemets
8. Si le message reçu n'est pas une réponse exploitable (hors sujet, bruit, ambigu, incomplet), réponds exactement : l'information n'y figure pas

Question : ${question}`;
    }

    constructBtPrompt(trackInfo) {
        const { title: song, artist, album, score } = trackInfo;
        return `[Mode BT]
Tu dois déterminer l'anime, la serie novelas ou le dessin anime (cartoon) associé à une musique identifiée.
Règles absolues :
1. Répondre ultra-court : uniquement le nom de l'anime complet (ex: "Mashle: Magic and Muscles")
2. Aucun commentaire, aucune explication, aucune source
3. Donne toujours le nom de l'anime en francais si possible
4. Si c'est ambigu, non-anime, ou incertain : répondre exactement Nx
5. Pas de point final

Musique détectée :
- Titre: ${song}
- Artiste: ${artist}
- Album: ${album || 'N/A'}
- Score ArcCloud: ${score || 'N/A'}`;
    }

    constructIdPrompt(userInstruction) {
        return `[Mode ID]
Tu dois identifier à partir d'une image.
Règles absolues :
1. Réponse ultra-courte, directe, sans explication
2. Respecter la consigne utilisateur si elle existe (ex: nom du personnage, équipage+prime, oeuvre/verse)
3. Si la consigne n'existe pas, donner l'identité la plus probable du personnage ou de l'oeuvre
4. Si incertain : répondre exactement Nx
5. Pas de point final

Consigne utilisateur : ${userInstruction || 'Aucune'}`;
    }

    isUncertainResponse(response) {
        if (!response) return true;
        const r = response.trim();

        const patterns = [
            /^nx$/i,
            /l['']information ne figure pas/i,
            /je ne sais pas/i,
            /je ne suis pas s[uû]r/i,
            /information non disponible/i,
            /pas mentionné/i,
            /non mentionné/i,
            /introuvable/i,
            /don'?t know/i,
            /not sure/i,
            /unsure/i,
            /can'?t determine/i,
            /unable to/i,
            /no information/i,
            /not mentioned/i,
            /not found/i,
        ];

        return patterns.some(p => p.test(r));
    }

    async callGeminiParts(parts) {
        if (!this.apiKey) return null;

        const url = `${this.baseUrl}/${this.model}:generateContent?key=${this.apiKey}`;
        const start = Date.now();

        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts }],
                    generationConfig: {
                        temperature: 0.2,
                        maxOutputTokens: 2500,
                    },
                }),
            });

            const elapsed = Date.now() - start;

            if (!response.ok) {
                const errorText = await response.text();
                console.error(`[LLM] HTTP ${response.status} after ${elapsed}ms:`, errorText);
                return null;
            }

            const data = await response.json();
            console.log(`[LLM] Response in ${elapsed}ms`);

            return data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
        } catch (err) {
            const elapsed = Date.now() - start;
            console.error(`[LLM] Request failed after ${elapsed}ms:`, err.message);
            return null;
        }
    }

    async callGemini(prompt) {
        return this.callGeminiParts([{ text: prompt }]);
    }

    async generateResponse(question, questionType) {
        const prompt = this.constructPrompt(question, questionType);
        const response = await this.callGemini(prompt);

        if (!response || this.isUncertainResponse(response)) return 'Nx';
        return response.trim();
    }

    async generateAnimeFromSong(trackInfo) {
        const prompt = this.constructBtPrompt(trackInfo);
        const response = await this.callGemini(prompt);

        if (!response || this.isUncertainResponse(response)) return 'Nx';
        return response.trim();
    }

    async generateIdentificationFromImage(base64Data, mimeType, userInstruction) {
        const prompt = this.constructIdPrompt(userInstruction);
        const parts = [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64Data } },
        ];
        const response = await this.callGeminiParts(parts);

        if (!response || this.isUncertainResponse(response)) return 'Nx';
        return response.trim();
    }
}

module.exports = LLMInterface;
