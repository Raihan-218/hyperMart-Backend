import mongoose from 'mongoose';
import { Order } from '../db/orders.model.js';
import { recordRefund, settlePayment, syncPayment } from '../services/payment.service.js';
import { isValidPaymentSignature, isValidWebhookSignature } from '../utils/razorpay.utils.js';

const sendError = (res, error, context) => {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error(`${context} failed:`, error);
    return res.status(500).json({ message: 'Unable to confirm the payment right now.' });
};

const findOwnOrder = (req, orderId) => (
    mongoose.Types.ObjectId.isValid(orderId) ? Order.findOne({ _id: orderId, user: req.user._id }) : null
);

export const verifyPayment = async (req, res) => {
    try {
        const { orderId, paymentId, signature } = req.body || {};
        const order = await findOwnOrder(req, orderId);
        if (!order?.razorpayOrderId) return res.status(404).json({ message: 'Order not found.' });

        // Checked against the order ID we stored, never the one the browser returns.
        if (typeof paymentId !== 'string' || !isValidPaymentSignature(order.razorpayOrderId, paymentId, signature)) {
            return res.status(400).json({ message: 'The payment could not be verified.' });
        }
        return res.status(200).json({ order: await settlePayment(order, paymentId) });
    } catch (error) {
        return sendError(res, error, 'Verifying payment');
    }
};

export const syncOrderPayment = async (req, res) => {
    try {
        const order = await findOwnOrder(req, req.params.orderId);
        if (!order) return res.status(404).json({ message: 'Order not found.' });
        return res.status(200).json({ order: await syncPayment(order) });
    } catch (error) {
        return sendError(res, error, 'Checking payment');
    }
};

// Called by Razorpay. An error status makes Razorpay send the event again later.
export const handleWebhook = async (req, res) => {
    try {
        if (!Buffer.isBuffer(req.body) || !isValidWebhookSignature(req.body, req.get('X-Razorpay-Signature'))) {
            return res.status(400).json({ message: 'Invalid signature.' });
        }
        const { event, payload } = JSON.parse(req.body.toString('utf8'));

        if (['payment.authorized', 'payment.captured'].includes(event)) {
            const payment = payload.payment.entity;
            const order = payment.order_id ? await Order.findOne({ razorpayOrderId: payment.order_id }) : null;
            if (order) await settlePayment(order, payment.id);
        } else if (['refund.processed', 'refund.failed'].includes(event)) {
            const refund = payload.refund.entity;
            await recordRefund({ paymentId: refund.payment_id }, refund);
        }
        return res.status(200).json({ received: true });
    } catch (error) {
        // 400 and 402 mean this payment can never complete the order, so another delivery would not help.
        if ([400, 402].includes(error.status)) return res.status(200).json({ received: true });
        console.error('Payment webhook failed:', error);
        return res.status(500).json({ message: 'Webhook processing failed.' });
    }
};
