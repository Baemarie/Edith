/**
 * MessagePreprocessor — détecte les questions de quiz et les nettoie
 *
 * Formats supportés :
 *   A) Bloc décoré multi-lignes :
 *        ⛩️❦
 *        *《01》 Où était Jack ?*
 *        *❦[Moonrise] ꨄ* ⛩️
 *
 *   B) Header anime :
 *        🔲 *One Piece ¹²*
 *        *《1》 Question ?*
 *
 *   C) Question simple numérotée :
 *        *《1》 Question ?*
 *        Q1. Question ?
 *        1- Question ?
 */
class MessagePreprocessor {
    constructor() {

        // ── Patterns de header anime (format B) ────────────────────────────────
        this.quizHeaderPatterns = [
            /🔲\s*\*[^*]+[¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉]+\*/,
            /\*🎯\s*質問\s*\d+\*/,
            /\*🅀\d+\*/,
            /🔲\s*\*[^*]+\d+\*/,
            /🎯\s*質問\s*\d+/,
            /🅀\d+/,
        ];

        // ── Préfixes de numérotation (appliqués après strip des *) ───────────
        this.numberPrefixPatterns = [
            /^《\d+》\s*/,               // 《1》  《01》
            /^«\d+»\s*/,                 // «1»
            /^\d+[-.)]\s*/,              // 1-  1.  1)
            /^\*\d+\.\*\s*/,             // *1.*
            /^Q\d+[-.)°|]\s*/i,          // Q1-  Q1.  Q1)
            /^Question\s+\d+\s*/i,       // Question 1
            /^№\d+\s*/,                  // №1
            /^質問\s*\d+\s*/,            // 質問 1
            /^`\d+[-.)`]\s*/,            // `1.
            /^_\d+[-.)]_\s*/,            // _1._
            /^[^\p{L}\d]*[\p{L}]+\s*#?\d+/u,
            /^[^\p{L}\d]*\*[^*]+\*/u
               
                
        ];

        // ── Ligne de footer à ignorer ─────────────────────────────────────────
        // ex: *❦[Moonrise] ꨄ* ⛩️  |  *[Quiz] 🎯*  |  *— Fin —*
        // Heuristique : ligne entre *...* mais sans ? ni lettre isolée de question
        this.footerLinePatterns = [
            /^\*[^*]*\[[^\]]+\][^*]*\*/,   // *...[Nom]...*
            /^\*[-—❦ꨀ-ꩿ🔲🎯⛩️\s]+\*/,  // *purement décoratif*
        ];
    }

    // ── Helpers internes ────────────────────────────────────────────────────────

    /** Renvoie true si la ligne ressemble à un footer décoratif */
    _isFooterLine(line) {
        // Une ligne footer ne contient pas de lettre "normale" (pas de question)
        // OU correspond à un pattern footer explicite
        const stripped = line.replace(/^\*+/, '').replace(/\*+$/, '').trim();
        if (stripped.length === 0) return true;
        if (this.footerLinePatterns.some(p => p.test(line))) {
            // Vérifier qu'elle ne contient pas de vraie phrase (via présence de mots)
            const words = stripped.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
            // Si moins de 3 mots réels → footer
            if (words.split(/\s+/).filter(w => w.length > 1).length < 3) return true;
        }
        return false;
    }

    /** Strip les marqueurs bold WhatsApp (* ou _) et espaces */
    _stripBold(line) {
        return line.replace(/^\*+/, '').replace(/\*+$/, '')
                   .replace(/^_+/, '').replace(/_+$/, '')
                   .trim();
    }

    /** Retire le préfixe numéroté d'une ligne déjà stripped */
    _stripNumberPrefix(stripped) {
        for (const pattern of this.numberPrefixPatterns) {
            if (pattern.test(stripped)) {
                return stripped.replace(pattern, '').trim();
            }
        }
        return stripped;
    }

    /** Teste si une ligne (stripped) commence par un préfixe numéroté */
    _hasNumberPrefix(stripped) {
        return this.numberPrefixPatterns.some(p => p.test(stripped));
    }

    // ── API publique ────────────────────────────────────────────────────────────

    isQuizHeader(text) {
        return this.quizHeaderPatterns.some(p => p.test(text));
    }

    /**
     * Renvoie true si le message (texte brut WhatsApp) est une question de quiz.
     * Cherche dans TOUTES les lignes non-vides, pas seulement la première.
     */
    isQuestion(text) {
        if (!text || text.length < 3) return false;
        if (this.isQuizHeader(text)) return true;

        const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);

        return lines.some(line => {
            const stripped = this._stripBold(line);
            return this._hasNumberPrefix(stripped);
        });
    }

    /** Compatibilité — type détecté depuis le texte brut */
    detectQuestionType(text) {
        if (this.isQuizHeader(text)) return 'anime_manga';
        return 'general_knowledge';
    }

    extractAnimeFromHeader(text) {
        const match = text.match(/🔲\s*\*([^*¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉\d]+)[¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉\d]*\*/);
        if (match) return match[1].trim();
        const match2 = text.match(/🔲\s*\*([^*]+)\*/);
        if (match2) return match2[1].replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉\d]+$/, '').trim();
        return null;
    }

    /**
     * Extrait la question propre + son type à partir du texte brut.
     */
    process(text) {
        // ── Format B : header anime ──────────────────────────────────────────
        if (this.isQuizHeader(text)) {
            const lines  = text.split('\n');
            const animeName = this.extractAnimeFromHeader(lines[0]);

            const contentLines = lines.slice(1)
                .map(line => this._stripBold(line)
                    .replace(/^«/, '').replace(/»$/, '')
                    .replace(/^●\s*/, '')
                    .trim()
                )
                .filter(line => line.length > 0 && !this._isFooterLine(line));

            let combined = contentLines
                .map(l => this._stripNumberPrefix(l))
                .join('\n');

            if (animeName) combined = `[${animeName}] ${combined}`;
            return { question: combined || text, questionType: 'anime_manga' };
        }

        // ── Format A/C : chercher la ligne numérotée dans tout le message ────
        const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);

        for (const line of lines) {
            if (this._isFooterLine(line)) continue;
            const stripped = this._stripBold(line);
            if (this._hasNumberPrefix(stripped)) {
                const question = this._stripNumberPrefix(stripped);
                return { question, questionType: 'general_knowledge' };
            }
        }

        // ── Fallback : retourner le texte nettoyé ────────────────────────────
        return {
            question: this._stripBold(text),
            questionType: 'general_knowledge',
        };
    }
}

module.exports = MessagePreprocessor;
