const { MongoClient } = require('mongodb');

/**
 * LoggerDB — MongoDB interaction logger
 */
class LoggerDB {
    constructor() {
        this.uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/whatsapp_quiz_bot';
        this.collectionName = 'interactions';
        this.client = null;
        this.db = null;
    }

    async connect() {
        try {
            this.client = new MongoClient(this.uri, {
                tls: true,
                tlsInsecure: false,
                serverSelectionTimeoutMS: 5000,
                socketTimeoutMS: 45000,
            });
            await this.client.connect();
            this.db = this.client.db();
            console.log('[DB] Connected to MongoDB');
        } catch (err) {
            console.error('[DB] MongoDB connection failed:', err.message);
            console.warn('[DB] Continuing without database logging');
            this.db = null;
        }
    }

    async logInteraction({ question, answer, questionType, sender }) {
        if (!this.db) {
            console.log(`[DB] (no db) Q: ${question} | A: ${answer}`);
            return;
        }
        try {
            await this.db.collection(this.collectionName).insertOne({
                question,
                answer,
                questionType,
                sender,
                timestamp: new Date().toISOString(),
                createdAt: new Date(),
            });
        } catch (err) {
            console.error('[DB] Failed to log interaction:', err.message);
        }
    }

    async getHistory(limit = 10) {
        if (!this.db) return [];
        try {
            return await this.db.collection(this.collectionName)
                .find({})
                .sort({ createdAt: -1 })
                .limit(limit)
                .toArray();
        } catch (err) {
            console.error('[DB] Failed to fetch history:', err.message);
            return [];
        }
    }

    async close() {
        if (this.client) {
            try {
                await this.client.close();
                console.log('[DB] MongoDB connection closed');
            } catch (err) {
                console.error('[DB] Error closing connection:', err.message);
            }
        }
    }
}

module.exports = LoggerDB;
