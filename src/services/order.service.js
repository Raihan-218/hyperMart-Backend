import { Cart } from '../db/carts.model.js';
import { Product } from '../db/products.model.js';
import { User } from '../db/users.models.js';
import { priceLines } from '../utils/pricing.utils.js';
import { createHttpError } from '../utils/http.utils.js';
import { isCallablePhoneNumber, normalizePhoneNumber } from '../utils/phone.utils.js';
import { escapeHtml, frontendUrl, isEmailConfigured, sendMail } from '../utils/email.utils.js';

const ADDRESS_FIELDS = ['street', 'city', 'state', 'postalCode', 'country'];

// Turns the customer's cart into order fields, using current prices and checking current stock.
export const buildOrderFromCart = async (userId, { shippingAddress, phone, expectedTotal } = {}, session = null) => {
    const cartItems = await Cart.find({ user: userId }).populate('product').session(session);
    if (cartItems.length === 0) throw createHttpError(400, 'Your cart is empty.');

    const user = await User.findById(userId).session(session);
    const givenAddress = shippingAddress && typeof shippingAddress === 'object' ? shippingAddress : {};
    const address = Object.fromEntries(ADDRESS_FIELDS.map((field) => [
        field,
        String(givenAddress[field] || user?.address?.[field] || (field === 'country' ? 'India' : '')).trim()
    ]));
    if (ADDRESS_FIELDS.some((field) => !address[field])) {
        throw createHttpError(400, 'Please provide a complete shipping address before checkout.');
    }

    const contactPhone = normalizePhoneNumber(phone || user?.phoneNumber || '');
    if (!isCallablePhoneNumber(contactPhone)) {
        throw createHttpError(400, 'Please provide a valid phone number for delivery.');
    }

    const items = cartItems.map((cartItem) => {
        const { product, color, size, qty } = cartItem;
        if (!product) throw createHttpError(404, 'An item in your cart is no longer available. Remove it to continue.');

        if (product.inventory?.length) {
            const variant = product.inventory.find((item) => item.color === color && item.size === size);
            if (!variant) throw createHttpError(400, `This color and size combination is unavailable for ${product.name}`);
            if (qty > variant.stock) throw createHttpError(409, `Requested quantity exceeds available stock for ${product.name}`);
        }
        return {
            product: product._id,
            name: product.name,
            price: product.price,
            quantity: qty,
            ...(color ? { color } : {}),
            ...(size ? { size } : {})
        };
    });

    const { totals, lineTaxes } = priceLines(items);
    if (expectedTotal !== undefined && Number(expectedTotal) !== totals.totalAmount) {
        throw createHttpError(409, 'Prices in your cart have changed. Please review the new total and try again.');
    }

    return {
        user: userId,
        items: items.map((item, index) => ({ ...item, ...lineTaxes[index] })),
        ...totals,
        shippingAddress: address,
        contactPhone
    };
};

// Must run inside a transaction: if any item is short, everything is rolled back.
export const takeStock = async (items, session) => {
    for (const item of items) {
        const result = await Product.updateOne(
            {
                _id: item.product,
                inventory: { $elemMatch: { color: item.color, size: item.size, stock: { $gte: item.quantity } } }
            },
            { $inc: { 'inventory.$.stock': -item.quantity } },
            { session }
        );
        if (result.modifiedCount === 1) continue;

        // Older products without stock records are sold without a limit.
        const product = await Product.findById(item.product).select('inventory').session(session).lean();
        if (!product || product.inventory?.length) {
            throw Object.assign(createHttpError(409, `${item.name} sold out before the order was completed.`), { soldOut: true });
        }
    }
};

// Removes only what was bought, because the cart may have changed while the customer was paying.
export const removePurchasedItems = async (order, session) => {
    for (const item of order.items) {
        const line = { user: order.user, product: item.product, color: item.color ?? null, size: item.size ?? null };
        const removed = await Cart.deleteOne({ ...line, qty: { $lte: item.quantity } }, { session });
        if (removed.deletedCount === 0) {
            await Cart.updateOne(line, { $inc: { qty: -item.quantity } }, { session });
        }
    }
};

const money = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Never throws: a mail problem must not make a placed order look like a failed one.
export const sendOrderEmail = async (order, { cancelledByShop = false } = {}) => {
    if (!isEmailConfigured()) {
        console.warn(`Order email skipped for ${order._id}: SMTP is not configured.`);
        return;
    }
    try {
        const user = await User.findById(order.user).select('fullName email').lean();
        if (!user) return;

        const number = String(order._id).slice(-8).toUpperCase();
        const cancelled = order.status === 'Cancelled';
        const refunded = order.paymentStatus !== 'pending';
        const intro = cancelledByShop
            ? `Sorry, we had to cancel your order. ${escapeHtml(order.cancellationReason)}${refunded ? ' Your full payment is being refunded.' : ' You have not been charged.'}`
            : cancelled
            ? 'Sorry, an item in your order sold out before your payment completed, so we cancelled the order. Your full payment is being refunded.'
            : `Thanks for shopping with HyperMart. Your order is placed${order.paymentMethod === 'cod' ? `. Please keep ${money(order.totalAmount)} ready to pay on delivery` : ' and your payment was received'}.`;
        const rows = order.items.map((item) => `
          <tr>
            <td style="padding: 6px 0;">${escapeHtml(item.name)} × ${item.quantity}${item.color || item.size ? `<br><small>${escapeHtml([item.color, item.size].filter(Boolean).join(' / '))}</small>` : ''}</td>
            <td style="padding: 6px 0; text-align: right;">${money(item.price * item.quantity)}</td>
          </tr>`).join('');

        await sendMail({
            to: user.email,
            subject: cancelled ? `HyperMart order #${number} cancelled${refunded ? ', refund started' : ''}` : `HyperMart order #${number} confirmed`,
            html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1f2937; max-width: 560px;">
        <h2>Hello ${escapeHtml(user.fullName)},</h2>
        <p>${intro}</p>
        <table style="width: 100%; border-collapse: collapse;">${rows}
          <tr style="border-top: 1px solid #e5e7eb; font-weight: bold;">
            <td style="padding: 10px 0;">Total (includes GST ${money(order.taxAmount)})</td>
            <td style="padding: 10px 0; text-align: right;">${money(order.totalAmount)}</td>
          </tr>
        </table>
        ${cancelled ? '' : `<p>Delivering to: ${escapeHtml(ADDRESS_FIELDS.map((field) => order.shippingAddress?.[field]).filter(Boolean).join(', '))}</p>`}
        <p><a href="${frontendUrl(`/orders/${order._id}`)}">View your order</a></p>
      </div>`
        });
    } catch (error) {
        console.error(`Order email failed for ${order._id}:`, error.message);
    }
};
