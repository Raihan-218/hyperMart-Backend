import mongoose from 'mongoose';
import { Order } from '../db/orders.model.js';
import { Product } from '../db/products.model.js';
import { createHttpError } from '../utils/http.utils.js';
import { tryRefundOrder } from './payment.service.js';

const CANCELLABLE_STATUSES = ['Pending', 'Confirmed', 'Processing'];
const FULFILLMENT_STATUSES = ['Shipped', 'Out for Delivery', 'Delivered'];

const returnStock = async (order, session) => {
    for (const item of order.items) {
        // Bought before the product had stock records, so no stock was taken.
        if (!item.color || !item.size) continue;

        const result = await Product.updateOne(
            { _id: item.product, inventory: { $elemMatch: { color: item.color, size: item.size } } },
            { $inc: { 'inventory.$.stock': item.quantity } },
            { session }
        );
        // The product, color or size may be gone by now. That must not stop a customer's refund.
        if (result.modifiedCount !== 1) {
            console.warn(`Order ${order._id}: no stock record to return ${item.quantity} x ${item.name} (${item.color} / ${item.size}) to.`);
        }
    }
};

// filter picks the order. For a customer it must include their user ID.
export const cancelOrder = async (filter, reasonInput) => {
    if (!mongoose.Types.ObjectId.isValid(filter._id)) throw createHttpError(400, 'Invalid order ID.');
    if (reasonInput !== undefined && typeof reasonInput !== 'string') throw createHttpError(400, 'Cancellation reason must be text.');
    const reason = (reasonInput || '').trim();
    if (reason.length > 500) throw createHttpError(400, 'Cancellation reason must be 500 characters or fewer.');

    const session = await mongoose.startSession();
    try {
        const cancelled = await session.withTransaction(async () => {
            const order = await Order.findOne(filter).session(session);
            if (!order) throw createHttpError(404, 'Order not found.');
            if (order.trackingHistory.some((entry) => FULFILLMENT_STATUSES.includes(entry.status))) {
                throw createHttpError(409, 'Orders that have entered shipping cannot be cancelled.');
            }
            if (!CANCELLABLE_STATUSES.includes(order.status)) {
                throw createHttpError(409, `Orders with status "${order.status}" cannot be cancelled.`);
            }

            const cancelledAt = new Date();
            const updated = await Order.findOneAndUpdate(
                { _id: order._id, status: order.status },
                {
                    $set: {
                        status: 'Cancelled',
                        cancelledAt,
                        ...(reason && { cancellationReason: reason }),
                        refundStatus: order.paymentId && order.paymentId !== 'pending' ? 'pending' : 'not_required'
                    },
                    $push: { trackingHistory: { status: 'Cancelled', timestamp: cancelledAt } }
                },
                { returnDocument: 'after', session, runValidators: true }
            );
            if (!updated) throw createHttpError(409, 'This order can no longer be cancelled.');
            await returnStock(order, session);
            return updated;
        });
        return await tryRefundOrder(cancelled);
    } finally {
        await session.endSession();
    }
};
