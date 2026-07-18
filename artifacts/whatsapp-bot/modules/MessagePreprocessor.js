/**
 * MessagePreprocessor — detects quiz questions and cleans them up
 */
class MessagePreprocessor {
    constructor() {
        // Quiz header patterns (e.g. "🔲 *One Piece ¹²*", "*🎯 質問 22*", "*🅀12*")
        this.quizHeaderPatterns = [
            /🔲\s*\*[^*]+[¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉]+\*/,
            /\*🎯\s*質問\s*\d+\*/,
            /\*🅀\d+\*/,
            /🔲\s*\*[^*]+\d+\*/,
            /🎯\s*質問\s*\d+/,
            /🅀\d+/,
        ];

        // Numbered question patterns
        this.questionPatterns = [
            /^\d+[-.)]\s*/,              // 1- 1. 1)
            /^\*\d+\.\*\s*/,             // *1.*
            /^Q\d+[-.)°|]\s*/i,          // Q1- Q1. Q1) Q1°|
            /^Question\s+\d+\s*/i,       // Question 1
            /^№\d+\s*/,                  // №1
            /^《\d+》\s*/,               // 《1》
            /^«\d+»\s*/,                 // «1»
            /^質問\s*\d+\s*/,            // 質問 1
            /^`\d+[-.)`]\s*/,            // `1.
            /^_\d+[-.)]_\s*/,            // _1._
        ];
    }

    isQuizHeader(text) {
        return this.quizHeaderPatterns.some(pattern => pattern.test(text));
    }

    isQuestion(text) {
        if (!text || text.length < 3) return false;
        if (this.isQuizHeader(text)) return true;
        const firstLine = text.split('\n')[0].trim();
        return this.questionPatterns.some(pattern => pattern.test(firstLine));
    }

    extractAnimeFromHeader(text) {
        // Extract anime name from "🔲 *AnimeName Superscript*"
        const match = text.match(/🔲\s*\*([^*¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉\d]+)[¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉\d]*\*/);
        if (match) return match[1].trim();

        const match2 = text.match(/🔲\s*\*([^*]+)\*/);
        if (match2) return match2[1].replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉\d]+$/, '').trim();

        return null;
    }

    detectQuestionType(text) {
        if (this.isQuizHeader(text)) return 'anime_manga';
        return 'general_knowledge';
    }

    process(text) {
        const questionType = this.detectQuestionType(text);
        let question = text;

        if (this.isQuizHeader(text)) {
            const lines = text.split('\n');
            const animeName = this.extractAnimeFromHeader(lines[0]);

            // Remove header lines, clean up remaining lines
            const contentLines = lines.slice(1)
                .map(line => line
                    .replace(/^\*+/, '').replace(/\*+$/, '')   // remove bold markers
                    .replace(/^«/, '').replace(/»$/, '')         // remove «»
                    .replace(/^●\s*/, '')                        // remove bullet
                    .trim()
                )
                .filter(line => line.length > 0);

            let combined = contentLines.join('\n');
            if (animeName) {
                combined = `[${animeName}] ${combined}`;
            }
            question = combined || text;
        } else {
            // Strip leading/trailing * from simple questions
            question = text.replace(/^\*+/, '').replace(/\*+$/, '').trim();
        }

        return { question, questionType };
    }
}

module.exports = MessagePreprocessor;
