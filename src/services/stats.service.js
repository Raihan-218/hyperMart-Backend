import { AWAITING_PAYMENT, Order } from '../db/orders.model.js';
import { Product } from '../db/products.model.js';
import { User } from '../db/users.models.js';

export const REFUND_DUE = { status: 'Cancelled', refundStatus: { $in: ['pending', 'failed'] } };

const LOW_STOCK = 5;
const DAY = 24 * 60 * 60 * 1000;
const TIME_ZONE = 'Asia/Kolkata';
const TIME_ZONE_OFFSET = 5.5 * 60 * 60 * 1000;

const roundMoney = (amount) => Math.round(amount * 100) / 100;
const startOfToday = () => Math.floor((Date.now() + TIME_ZONE_OFFSET) / DAY) * DAY - TIME_ZONE_OFFSET;
const dateKey = (time) => new Date(time + TIME_ZONE_OFFSET).toISOString().slice(0, 10);

const summarize = (days) => {
    const sales = roundMoney(days.reduce((sum, day) => sum + day.sales, 0));
    const orders = days.reduce((sum, day) => sum + day.orders, 0);
    return { sales, orders, averageOrder: orders ? roundMoney(sales / orders) : 0 };
};

// Sales are placed orders that were not cancelled. Days follow Indian time.
export const getShopStats = async (days) => {
    const start = startOfToday() - (days - 1) * DAY;
    const isSale = { status: { $nin: [AWAITING_PAYMENT, 'Cancelled'] } };

    const [salesByDay, topProducts, [lowStock], toConfirm, refundsDue, customers] = await Promise.all([
        Order.aggregate([
            { $match: { ...isSale, createdAt: { $gte: new Date(start - days * DAY) } } },
            {
                $group: {
                    _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: TIME_ZONE } },
                    sales: { $sum: '$totalAmount' },
                    orders: { $sum: 1 }
                }
            }
        ]),
        Order.aggregate([
            { $match: { ...isSale, createdAt: { $gte: new Date(start) } } },
            { $unwind: '$items' },
            {
                $group: {
                    _id: '$items.product',
                    name: { $last: '$items.name' },
                    quantity: { $sum: '$items.quantity' },
                    sales: { $sum: { $multiply: ['$items.price', '$items.quantity'] } }
                }
            },
            { $sort: { quantity: -1, sales: -1, _id: 1 } },
            { $limit: 5 }
        ]),
        Product.aggregate([
            { $match: { 'inventory.stock': { $lte: LOW_STOCK } } },
            { $project: { name: 1, inventory: 1 } },
            { $unwind: '$inventory' },
            { $match: { 'inventory.stock': { $lte: LOW_STOCK } } },
            { $sort: { 'inventory.stock': 1, name: 1, _id: 1 } },
            {
                $facet: {
                    total: [{ $count: 'count' }],
                    items: [
                        { $limit: 8 },
                        { $project: { name: 1, color: '$inventory.color', size: '$inventory.size', stock: '$inventory.stock' } }
                    ]
                }
            }
        ]),
        Order.countDocuments({ status: 'Pending' }),
        Order.countDocuments(REFUND_DUE),
        User.countDocuments({ role: 'user' })
    ]);

    const found = new Map(salesByDay.map((day) => [day._id, day]));
    const daysFrom = (first) => Array.from({ length: days }, (_, index) => {
        const date = dateKey(first + index * DAY);
        return { date, sales: roundMoney(found.get(date)?.sales || 0), orders: found.get(date)?.orders || 0 };
    });
    const daily = daysFrom(start);

    return {
        days,
        ...summarize(daily),
        previous: summarize(daysFrom(start - days * DAY)),
        daily,
        topProducts: topProducts.map((product) => ({ ...product, sales: roundMoney(product.sales) })),
        lowStock: { limit: LOW_STOCK, total: lowStock.total[0]?.count || 0, items: lowStock.items },
        toConfirm,
        refundsDue,
        customers
    };
};
