import mongoose from 'mongoose';
import { AWAITING_PAYMENT, Order } from '../db/orders.model.js';
import { createHttpError } from '../utils/http.utils.js';
import { toPaise } from '../utils/pricing.utils.js';
import {
    capturePayment,
    createFullRefund,
    createRazorpayOrder,
    fetchOrderPayments,
    fetchPayment,
    fetchRefund
} from '../utils/razorpay.utils.js';
import { buildOrderFromCart, removePurchasedItems, sendPlacedOrderEmails, takeStock } from './order.service.js';

const DAY = 24 * 60 * 60 * 1000;

const inTransaction = async (work) => {
    const session = await mongoose.startSession();
    try {
        return await session.withTransaction(() => work(session));
    } finally {
        await session.endSession();
    }
};

export const placeCodOrder = async (userId, details) => {
    const order = await inTransaction(async (session) => {
        const draft = await buildOrderFromCart(userId, details, session);
        await takeStock(draft.items, session);
        const [created] = await Order.create([{
            ...draft,
            paymentMethod: 'cod',
            trackingHistory: [{ status: 'Order Placed' }]
        }], { session });
        await removePurchasedItems(created, session);
        return created;
    });
    await sendPlacedOrderEmails(order);
    return order;
};

// Stock and cart stay untouched until the payment is confirmed, so an abandoned payment changes nothing.
export const startOnlineOrder = async (userId, details) => {
    const draft = await buildOrderFromCart(userId, details);
    const _id = new mongoose.Types.ObjectId();
    const amount = toPaise(draft.totalAmount);
    const razorpayOrder = await createRazorpayOrder(amount, String(_id));
    const order = await Order.create({
        ...draft,
        _id,
        status: AWAITING_PAYMENT,
        paymentMethod: 'razorpay',
        razorpayOrderId: razorpayOrder.id
    });
    return {
        order,
        payment: { keyId: process.env.RAZORPAY_KEY_ID, razorpayOrderId: razorpayOrder.id, amount, currency: 'INR' }
    };
};

const REFUND_STATUS = { processed: 'processed', failed: 'failed' };

export const recordRefund = (filter, refund) => {
    const refundStatus = REFUND_STATUS[refund.status] || 'pending';
    return Order.findOneAndUpdate(
        { ...filter, status: 'Cancelled', refundStatus: { $ne: 'processed' } },
        { $set: { refundId: refund.id, refundStatus, ...(refundStatus === 'processed' ? { paymentStatus: 'refunded' } : {}) } },
        { returnDocument: 'after' }
    );
};

// Safe to repeat: a refund that already exists is looked up instead of being created again.
export const refundOrder = async (order) => {
    if (order.status !== 'Cancelled' || order.paymentStatus !== 'paid' || order.refundStatus === 'processed') return order;

    let refund;
    if (order.refundId && order.refundStatus === 'pending') {
        refund = await fetchRefund(order.refundId);
    } else {
        // The key changes only after a refund has definitely failed, so retries cannot pay out twice.
        const key = `refund-${order._id}${order.refundId ? `-${order.refundId}` : ''}`;
        refund = await createFullRefund(order.paymentId, key);
    }
    return (await recordRefund({ _id: order._id }, refund)) || Order.findById(order._id);
};

// The order stays marked "refund pending" on failure, and an admin can retry it.
export const tryRefundOrder = async (order) => {
    try {
        return await refundOrder(order);
    } catch (error) {
        console.error(`Refund needs attention for order ${order._id}:`, error.message);
        return order;
    }
};

// The browser and the webhook can both report the same payment. Only the first one changes the order.
export const settlePayment = async (order, paymentId) => {
    if (order.status !== AWAITING_PAYMENT) return order;

    let payment = await fetchPayment(paymentId);
    if (
        payment.order_id !== order.razorpayOrderId ||
        payment.currency !== 'INR' ||
        payment.amount < toPaise(order.totalAmount)
    ) {
        throw createHttpError(400, 'This payment does not match the order.');
    }
    if (payment.status === 'authorized') {
        try {
            payment = await capturePayment(payment);
        } catch {
            payment = await fetchPayment(paymentId); // It may have been captured by a parallel request.
        }
    }
    if (payment.status !== 'captured') throw createHttpError(402, 'The payment has not been completed.');

    const paid = { paymentStatus: 'paid', paymentId: payment.id, paidAt: new Date() };
    const filter = { _id: order._id, status: AWAITING_PAYMENT };
    let settled;
    try {
        settled = await inTransaction(async (session) => {
            const confirmed = await Order.findOneAndUpdate(
                filter,
                { $set: { ...paid, status: 'Pending' }, $push: { trackingHistory: { status: 'Order Placed', timestamp: new Date() } } },
                { returnDocument: 'after', session }
            );
            if (!confirmed) return null;
            await takeStock(confirmed.items, session);
            await removePurchasedItems(confirmed, session);
            return confirmed;
        });
    } catch (error) {
        if (!error.soldOut) throw error;
        const cancelledAt = new Date();
        settled = await Order.findOneAndUpdate(
            filter,
            {
                $set: { ...paid, status: 'Cancelled', cancelledAt, cancellationReason: error.message, refundStatus: 'pending' },
                $push: { trackingHistory: { status: 'Cancelled', timestamp: cancelledAt } }
            },
            { returnDocument: 'after' }
        );
        if (settled) settled = await tryRefundOrder(settled);
    }

    if (!settled) return Order.findById(order._id);
    await sendPlacedOrderEmails(settled);
    return settled;
};

// Asks Razorpay directly, for when neither the browser nor the webhook has told us the result.
export const syncPayment = async (order) => {
    if (order.status !== AWAITING_PAYMENT) return order;
    const payments = await fetchOrderPayments(order.razorpayOrderId);
    const payment = payments.find(({ status }) => status === 'captured') || payments.find(({ status }) => status === 'authorized');
    return payment ? settlePayment(order, payment.id) : order;
};

// Prevents paying twice: finds a recent payment that went through without the customer seeing it.
export const findUnseenPayment = async (userId) => {
    const waiting = await Order.find({
        user: userId,
        status: AWAITING_PAYMENT,
        createdAt: { $gt: new Date(Date.now() - DAY) }
    }).sort({ createdAt: -1 }).limit(3);

    for (const order of waiting) {
        try {
            const settled = await syncPayment(order);
            if (settled.status !== AWAITING_PAYMENT) return settled;
        } catch (error) {
            if (![400, 402].includes(error.status)) throw error; // That payment never completed, so carry on.
        }
    }
    return null;
};
