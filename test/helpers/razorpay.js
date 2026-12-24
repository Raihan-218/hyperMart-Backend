import crypto from 'node:crypto';

const API_URL = 'https://api.razorpay.com/v1';
const json = (status, body) => new Response(JSON.stringify(body), { status });
const sign = (message, secret) => crypto.createHmac('sha256', secret).update(message).digest('hex');

// Follows the documented behaviour of the few Razorpay endpoints the shop uses.
export const createFakeRazorpay = () => {
    const orders = new Map();
    const payments = new Map();
    const refunds = new Map();
    const refundsByKey = new Map();
    let count = 0;
    const nextId = (prefix) => `${prefix}_${++count}`;

    const fake = {
        payments,
        refunds,
        isDown: false,
        refundResult: 'processed', // or 'pending', 'failed', 'error'

        // Acts as a customer paying in Razorpay's window.
        pay(orderId, { status = 'captured', amount = orders.get(orderId).amount } = {}) {
            const payment = { id: nextId('pay'), order_id: orderId, amount, currency: 'INR', status };
            payments.set(payment.id, payment);
            return payment;
        },
        signPayment: (orderId, paymentId) => sign(`${orderId}|${paymentId}`, process.env.RAZORPAY_KEY_SECRET),
        createEvent(event, name, entity, secret = process.env.RAZORPAY_WEBHOOK_SECRET) {
            const body = JSON.stringify({ event, payload: { [name]: { entity } } });
            return { body, headers: { 'X-Razorpay-Signature': sign(body, secret) } };
        },

        async handle(url, { method = 'GET', headers = {}, body } = {}) {
            if (!url.startsWith(API_URL)) throw new Error(`Tests may not contact ${url}`);
            if (fake.isDown) throw new Error('Razorpay is unreachable');
            const credentials = `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`;
            if (headers.Authorization !== `Basic ${Buffer.from(credentials).toString('base64')}`) return json(401, {});

            const data = body ? JSON.parse(body) : {};
            const [resource, id, action] = url.slice(API_URL.length + 1).split('/');
            const refuse = (description) => json(400, { error: { description } });

            if (resource === 'orders' && method === 'POST') {
                if (!Number.isInteger(data.amount) || data.amount < 100 || data.receipt.length > 40) return refuse('Invalid order');
                const order = { id: nextId('order'), ...data };
                orders.set(order.id, order);
                return json(200, order);
            }
            if (resource === 'orders' && action === 'payments') {
                return json(200, { items: [...payments.values()].filter((payment) => payment.order_id === id) });
            }
            if (resource === 'refunds') return json(200, refunds.get(id));

            const payment = payments.get(id);
            if (resource !== 'payments' || !payment) return refuse('Not found');
            if (!action) return json(200, payment);
            if (action === 'capture') {
                if (payment.status !== 'authorized') return refuse('This payment has already been captured.');
                payment.status = 'captured';
                return json(200, payment);
            }
            const key = headers['X-Refund-Idempotency'];
            if (!/^[\w-]{10,}$/.test(key)) return refuse('Invalid idempotency key');
            if (fake.refundResult === 'error') return refuse('Not enough balance');
            if (!refundsByKey.has(key)) {
                const refund = { id: nextId('rfnd'), payment_id: id, status: fake.refundResult };
                refunds.set(refund.id, refund);
                refundsByKey.set(key, refund);
            }
            return json(200, refundsByKey.get(key));
        }
    };
    return fake;
};
