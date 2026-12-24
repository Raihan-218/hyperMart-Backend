import crypto from 'crypto';
import { createHttpError } from './http.utils.js';

const API_URL = 'https://api.razorpay.com/v1';

export const isRazorpayConfigured = () => Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

const request = async (method, path, body, headers = {}) => {
    if (!isRazorpayConfigured()) throw createHttpError(503, 'Online payment is not available right now.');

    let response;
    let data;
    try {
        const credentials = `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`;
        response = await fetch(`${API_URL}${path}`, {
            method,
            headers: {
                Authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...headers
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(10000)
        });
        data = await response.json();
    } catch (error) {
        console.error(`Razorpay ${method} ${path} failed:`, error.message);
        throw createHttpError(502, 'The payment service could not be reached. Please try again.');
    }
    if (!response.ok) {
        console.error(`Razorpay ${method} ${path} returned ${response.status}:`, data?.error?.description);
        throw createHttpError(502, 'The payment service could not complete this request. Please try again.');
    }
    return data;
};

export const createRazorpayOrder = (amount, receipt) => request('POST', '/orders', { amount, currency: 'INR', receipt });
export const fetchPayment = (paymentId) => request('GET', `/payments/${encodeURIComponent(paymentId)}`);
export const fetchOrderPayments = async (razorpayOrderId) => (
    (await request('GET', `/orders/${encodeURIComponent(razorpayOrderId)}/payments`)).items || []
);
export const capturePayment = ({ id, amount, currency }) => request('POST', `/payments/${encodeURIComponent(id)}/capture`, { amount, currency });
export const fetchRefund = (refundId) => request('GET', `/refunds/${encodeURIComponent(refundId)}`);
export const createFullRefund = (paymentId, idempotencyKey) => request(
    'POST',
    `/payments/${encodeURIComponent(paymentId)}/refund`,
    { speed: 'normal' },
    { 'X-Refund-Idempotency': idempotencyKey }
);

const isValidSignature = (message, signature, secret) => {
    if (!secret || typeof signature !== 'string') return false;
    const expected = Buffer.from(crypto.createHmac('sha256', secret).update(message).digest('hex'));
    const received = Buffer.from(signature);
    return expected.length === received.length && crypto.timingSafeEqual(expected, received);
};

export const isValidPaymentSignature = (razorpayOrderId, paymentId, signature) => (
    isValidSignature(`${razorpayOrderId}|${paymentId}`, signature, process.env.RAZORPAY_KEY_SECRET)
);
export const isValidWebhookSignature = (rawBody, signature) => (
    isValidSignature(rawBody, signature, process.env.RAZORPAY_WEBHOOK_SECRET)
);
