import mongoose from 'mongoose';

// Kept in the database because on Vercel requests are spread over many server instances.
const rateLimitSchema = new mongoose.Schema({
    _id: { type: String },
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } }
}, { versionKey: false });

export const RateLimit = mongoose.model('RateLimit', rateLimitSchema);
