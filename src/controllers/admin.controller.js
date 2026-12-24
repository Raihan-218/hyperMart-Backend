import { User } from '../db/users.models.js';
import { AWAITING_PAYMENT, Order } from '../db/orders.model.js';
import { cancelOrder } from '../services/cancel.service.js';
import { sendOrderEmail } from '../services/order.service.js';
import { refundOrder } from '../services/payment.service.js';
import { getShopStats, REFUND_DUE } from '../services/stats.service.js';
import { escapeRegex, pageInfo, queryText, readPage } from '../utils/query.utils.js';
import mongoose from 'mongoose';

const ROLES = ['user', 'employee', 'admin'];
const ORDER_STATUSES = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Out for Delivery', 'Delivered'];
const NEXT_ORDER_STATUS = {
    Pending: 'Confirmed',
    Confirmed: 'Processing',
    Processing: 'Shipped',
    Shipped: 'Out for Delivery',
    'Out for Delivery': 'Delivered'
};

export const getStats = async (req, res) => {
    try {
        const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
        return res.status(200).json(await getShopStats(days));
    } catch (error) {
        console.error('Fetching shop statistics failed:', error);
        return res.status(500).json({ message: 'Unable to load shop statistics.' });
    }
};

const usersMatching = (search) => {
    const matches = new RegExp(escapeRegex(search), 'i');
    return { $or: [{ fullName: matches }, { email: matches }, { phoneNumber: matches }] };
};

export const getUsers = async (req, res) => {
    try {
        const paging = readPage(req.query, { limit: 20, maxLimit: 100 });
        const search = queryText(req.query.search);
        const query = {
            ...(ROLES.includes(req.query.role) && { role: req.query.role }),
            ...(search && usersMatching(search))
        };
        const [users, total] = await Promise.all([
            User.find(query).select('fullName email phoneNumber role createdAt').sort({ createdAt: -1, _id: -1 }).skip(paging.skip).limit(paging.limit).lean(),
            User.countDocuments(query)
        ]);
        return res.status(200).json({ users, pagination: pageInfo(paging, total) });
    } catch (error) {
        console.error('Fetching users failed:', error);
        return res.status(500).json({ message: 'Unable to fetch users.' });
    }
};

export const updateUserRole = async (req, res) => {
    try {
        const { userId } = req.params;
        const { role } = req.body || {};
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user ID.' });
        if (!ROLES.includes(role)) return res.status(400).json({ message: 'Choose a valid role.' });
        // This also means the shop always keeps at least one admin.
        if (String(req.user._id) === userId) return res.status(409).json({ message: 'You cannot change your own role.' });

        const user = await User.findByIdAndUpdate(userId, { $set: { role } }, { returnDocument: 'after' })
            .select('fullName email phoneNumber role createdAt')
            .lean();
        if (!user) return res.status(404).json({ message: 'User not found.' });
        return res.status(200).json({ message: 'Role updated.', user });
    } catch (error) {
        console.error('Changing a role failed:', error);
        return res.status(500).json({ message: 'Unable to change this role.' });
    }
};

export const getDeliveryPeople = async (req, res) => {
    try {
        const deliveryPeople = await User.find({ role: 'employee' })
            .select('fullName email phoneNumber')
            .sort({ fullName: 1 })
            .lean();
        return res.status(200).json({ deliveryPeople });
    } catch (error) {
        console.error('Fetching delivery people failed:', error);
        return res.status(500).json({ message: 'Unable to fetch delivery people.' });
    }
};

const ordersMatching = async (search) => {
    const text = search.replace(/^#/, '');
    const users = await User.find(usersMatching(text)).select('_id').limit(500).lean();
    const digits = text.replace(/[\s()+-]/g, '');
    return {
        $or: [
            { user: { $in: users.map(({ _id }) => _id) } },
            // The order number customers see is the end of the ID.
            ...(/^[0-9a-f]{4,24}$/i.test(text) ? [{ $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${text}$`, options: 'i' } } }] : []),
            ...(/^\d{4,}$/.test(digits) ? [{ contactPhone: new RegExp(digits) }] : [])
        ]
    };
};

export const getAllOrders = async (req, res) => {
    try {
        const paging = readPage(req.query, { limit: 20, maxLimit: 100 });
        const { status, refund } = req.query;
        const search = queryText(req.query.search);
        const query = {
            $and: [
                { status: { $ne: AWAITING_PAYMENT } },
                ...([...ORDER_STATUSES, 'Cancelled'].includes(status) ? [{ status }] : []),
                ...(refund === 'due' ? [REFUND_DUE] : []),
                ...(search ? [await ordersMatching(search)] : [])
            ]
        };
        const [orders, total] = await Promise.all([
            Order.find(query)
                .select('user status totalAmount paymentMethod paymentStatus refundStatus contactPhone createdAt')
                .sort({ createdAt: -1, _id: -1 }).skip(paging.skip).limit(paging.limit)
                .populate('user', 'fullName email')
                .lean(),
            Order.countDocuments(query)
        ]);
        return res.status(200).json({ orders, pagination: pageInfo(paging, total) });
    } catch (error) {
        console.error('Fetching orders failed:', error);
        return res.status(500).json({ message: 'Unable to fetch orders.' });
    }
};

export const cancelOrderAsAdmin = async (req, res) => {
    try {
        const reason = req.body?.reason;
        if (typeof reason !== 'string' || !reason.trim()) {
            return res.status(400).json({ message: 'Give a reason. The customer will see it.' });
        }
        const order = await cancelOrder({ _id: req.params.orderId }, reason);
        await sendOrderEmail(order, { cancelledByShop: true });
        const { status, cancelledAt, cancellationReason, paymentStatus, refundStatus, refundId, trackingHistory } = order;
        return res.status(200).json({
            message: 'Order cancelled.',
            order: { status, cancelledAt, cancellationReason, paymentStatus, refundStatus, refundId, trackingHistory }
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        console.error('Admin order cancellation failed:', error);
        return res.status(500).json({ message: 'Unable to cancel this order.' });
    }
};

export const getOrderDetails = async (req, res) => {
    try {
        const { orderId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(orderId)) {
            return res.status(400).json({ message: 'Invalid order ID.' });
        }

        const order = await Order.findById(orderId)
            .populate('user', 'fullName email phoneNumber')
            .populate('items.product', 'name images category type')
            .populate('deliveryPerson', 'fullName email phoneNumber role')
            .lean();

        if (!order) {
            return res.status(404).json({ message: 'Order not found.' });
        }

        return res.status(200).json({ order });
    } catch (error) {
        console.error('Fetching admin order details failed:', error);
        return res.status(500).json({ message: 'Unable to fetch order details.' });
    }
};

export const retryRefund = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = mongoose.Types.ObjectId.isValid(orderId) ? await Order.findById(orderId) : null;
        if (!order) return res.status(404).json({ message: 'Order not found.' });
        if (order.status !== 'Cancelled' || !['pending', 'failed'].includes(order.refundStatus)) {
            return res.status(409).json({ message: 'This order has no refund to process.' });
        }

        const { refundStatus } = await refundOrder(order);
        return res.status(200).json({ refundStatus });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        console.error('Refunding order failed:', error);
        return res.status(500).json({ message: 'Unable to refund this order.' });
    }
};

export const updateOrderStatus = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { status, deliveryPerson } = req.body || {};
        const hasStatus = Object.hasOwn(req.body || {}, 'status');
        const hasDeliveryPerson = Object.hasOwn(req.body || {}, 'deliveryPerson');

        if (!mongoose.Types.ObjectId.isValid(orderId)) {
            return res.status(400).json({ message: 'Invalid order ID.' });
        }
        if (!hasStatus && !hasDeliveryPerson) {
            return res.status(400).json({ message: 'Provide a status or delivery person update.' });
        }

        if (status === 'Cancelled') {
            return res.status(400).json({ message: "Use the cancel action to cancel an order." });
        }
        if (hasStatus && !ORDER_STATUSES.includes(status)) {
            return res.status(400).json({ message: 'Invalid order status.' });
        }

        const order = await Order.findById(orderId);
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (order.status === 'Cancelled') {
            return res.status(409).json({ message: "Cancelled orders cannot be reopened or changed." });
        }
        if (order.status === 'Delivered') {
            return res.status(409).json({ message: "Delivered orders cannot be changed." });
        }
        if (!ORDER_STATUSES.includes(order.status)) {
            return res.status(409).json({ message: "Order has an unsupported status and cannot be changed." });
        }

        const statusChanged = hasStatus && status !== order.status;
        if (statusChanged && NEXT_ORDER_STATUS[order.status] !== status) {
            return res.status(409).json({
                message: order.status === 'Delivered'
                    ? 'Delivered orders cannot be moved to another status.'
                    : `Order status can only move from ${order.status} to ${NEXT_ORDER_STATUS[order.status] || 'a valid next status'}.`
            });
        }

        let nextDeliveryPerson = order.deliveryPerson;
        if (hasDeliveryPerson && deliveryPerson !== null && deliveryPerson !== '') {
            if (!mongoose.Types.ObjectId.isValid(deliveryPerson)) {
                return res.status(400).json({ message: 'Invalid delivery person.' });
            }
            const employee = await User.findOne({ _id: deliveryPerson, role: 'employee' }).select('_id');
            if (!employee) {
                return res.status(400).json({ message: 'Delivery person must be an existing employee.' });
            }
            nextDeliveryPerson = employee._id;
        } else if (hasDeliveryPerson) {
            nextDeliveryPerson = null;
        }

        const update = { $set: { deliveryPerson: nextDeliveryPerson } };
        if (statusChanged) {
            const timestamp = new Date();
            update.$set.status = status;
            if (status === 'Delivered' && order.paymentMethod === 'cod') {
                Object.assign(update.$set, { paymentStatus: 'paid', paidAt: timestamp });
            }
            update.$push = { trackingHistory: { status, timestamp } };
        }

        const updatedOrder = await Order.findOneAndUpdate(
            { _id: orderId, status: order.status },
            update,
            { returnDocument: 'after', runValidators: true }
        )
            .populate('user', 'fullName email phoneNumber')
            .populate('items.product', 'name images category type')
            .populate('deliveryPerson', 'fullName email phoneNumber role')
            .lean();

        if (!updatedOrder) {
            return res.status(409).json({ message: 'Order changed while you were updating it. Refresh and try again.' });
        }

        if (statusChanged && ['Shipped', 'Delivered'].includes(status)) await sendOrderEmail(updatedOrder);
        return res.status(200).json({ success: true, message: "Order updated successfully", order: updatedOrder });
    } catch (error) {
        console.error('Updating admin order failed:', error);
        return res.status(500).json({ message: "Error updating order" });
    }
};