import crypto from 'crypto';
import { RateLimit } from '../db/rateLimits.model.js';

const countRequest = async (name, key, windowMs) => {
    const window = Math.floor(Date.now() / windowMs);
    // Hashed so that this collection does not hold emails or IP addresses.
    const _id = crypto.createHash('sha256').update(JSON.stringify([name, key, window])).digest('hex');
    const resetsAt = (window + 1) * windowMs;
    const increment = () => RateLimit.findOneAndUpdate(
        { _id },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(resetsAt) } },
        { upsert: true, returnDocument: 'after' }
    ).lean();

    let record;
    try {
        record = await increment();
    } catch (error) {
        if (error.code !== 11000) throw error;
        record = await increment(); // A parallel request created the record first.
    }
    return { count: record.count, retryAfter: Math.max(1, Math.ceil((resetsAt - Date.now()) / 1000)) };
};

// getKey says who is being limited, for example by IP address or by email.
export const rateLimit = ({ name, max, minutes, getKey = (req) => req.ip }) => async (req, res, next) => {
    try {
        const { count, retryAfter } = await countRequest(name, getKey(req), minutes * 60 * 1000);
        if (count > max) {
            const wait = Math.ceil(retryAfter / 60);
            return res.status(429).set('Retry-After', String(retryAfter)).json({
                message: `Too many attempts. Please try again in ${wait} minute${wait === 1 ? '' : 's'}.`
            });
        }
    } catch (error) {
        console.error(`Rate limit "${name}" could not be checked:`, error.message);
    }
    return next();
};

const getEmail = (req) => String(req.body?.email ?? '').trim().toLowerCase();

// IP limits are generous because mobile networks put many customers behind one address.
export const loginLimits = [
    rateLimit({ name: 'login-ip', max: 100, minutes: 15 }),
    rateLimit({ name: 'login-account', max: 10, minutes: 15, getKey: (req) => [req.ip, getEmail(req)] })
];
export const registerLimit = rateLimit({ name: 'register-ip', max: 30, minutes: 60 });
// Each of these requests can send an email, so they also protect the customer's inbox.
export const emailLimits = [
    rateLimit({ name: 'email-ip', max: 30, minutes: 60 }),
    rateLimit({ name: 'email-account', max: 5, minutes: 60, getKey: (req) => [req.path, getEmail(req)] })
];
export const resetPasswordLimit = rateLimit({ name: 'reset-ip', max: 30, minutes: 60 });
export const changePasswordLimit = rateLimit({ name: 'change-password', max: 10, minutes: 15, getKey: (req) => req.user._id });
