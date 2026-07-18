/**
 * ResponseFormatter — formats responses for WhatsApp
 */
class ResponseFormatter {
    format(response, questionType) {
        if (!response || response === 'Nx') return 'Nx';

        // Clean whitespace
        let formatted = response.trim();

        // Remove trailing period
        if (formatted.endsWith('.')) {
            formatted = formatted.slice(0, -1).trim();
        }

        // Truncate to 4000 chars max (WhatsApp limit ~65535, but keep concise)
        if (formatted.length > 4000) {
            formatted = formatted.substring(0, 4000);
        }

        return formatted;
    }
}

module.exports = ResponseFormatter;
