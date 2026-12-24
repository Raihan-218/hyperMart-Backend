import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import {
    addToCart, api, Cart, checkout, createProduct, createUser, mails, Order, Product, razorpay, stockOf
} from './helpers/shop.js';

let customer;
let product;
beforeEach(async () => {
    customer = await createUser();
    product = await createProduct();
});
afterEach(() => Object.assign(razorpay, { isDown: false, refundResult: 'processed' }));

const startPayment = async (qty = 1) => {
    await addToCart(customer, product, qty);
    const { status, body } = await checkout(customer, { paymentMethod: 'razorpay' });
    assert.equal(status, 201);
    return { id: body.orderDetails._id, razorpayId: body.payment.razorpayOrderId, body };
};
const verify = (order, payment, { user = customer, signature = razorpay.signPayment(order.razorpayId, payment.id) } = {}) => (
    api('POST', '/payments/verify', { orderId: order.id, paymentId: payment.id, signature }, user.token)
);
const sendEvent = (...event) => {
    const { body, headers } = razorpay.createEvent(...event);
    return api('POST', '/payments/webhook', body, null, { ...headers, 'Content-Type': 'application/json' });
};
const cancel = (order) => api('POST', `/users/orders/${order.id}/cancel`, {}, customer.token);
const retryRefund = (order, user) => api('POST', `/admin/orders/${order.id}/refund`, null, user.token);

test('starting a payment changes nothing and stays out of order lists', async () => {
    const { body } = await startPayment();
    assert.equal(body.payment.amount, 105000);
    assert.doesNotMatch(JSON.stringify(body), /test-key-secret/);
    assert.equal(await stockOf(product), 5);
    assert.equal(await Cart.countDocuments({ user: customer.id }), 1);

    const admin = await createUser('admin');
    assert.equal((await api('GET', '/users/orders', null, customer.token)).body.orders.length, 0);
    assert.ok((await api('GET', '/admin/orders', null, admin.token)).body.orders.every(({ status }) => status !== 'Awaiting Payment'));
});

test('forged, borrowed and underpaid payments are refused', async () => {
    const order = await startPayment();
    const payment = razorpay.pay(order.razorpayId);
    assert.equal((await verify(order, payment, { signature: '0'.repeat(64) })).status, 400);
    assert.equal((await verify(order, payment, { signature: null })).status, 400);
    assert.equal((await verify(order, payment, { user: await createUser() })).status, 404);
    assert.equal((await sendEvent('payment.captured', 'payment', payment, 'wrong-secret')).status, 400);

    razorpay.payments.delete(payment.id);
    const underpaid = razorpay.pay(order.razorpayId, { amount: 100 });
    assert.equal((await verify(order, underpaid)).status, 400);
    assert.equal((await sendEvent('payment.captured', 'payment', underpaid)).status, 200, 'Razorpay need not resend it');
    assert.equal((await Order.findById(order.id)).status, 'Awaiting Payment');
    assert.equal(await stockOf(product), 5);
});

test('a payment reported three times at once is captured and counted once', async () => {
    await createUser('admin');
    const order = await startPayment();
    await addToCart(customer, product, 1, 'M'); // Added while paying.
    const payment = razorpay.pay(order.razorpayId, { status: 'authorized' });
    const mailCount = mails.length;

    const reports = await Promise.all([
        verify(order, payment),
        sendEvent('payment.authorized', 'payment', { ...payment }),
        sendEvent('payment.captured', 'payment', { ...payment })
    ]);
    assert.deepEqual(reports.map(({ status }) => status), [200, 200, 200]);

    const saved = await Order.findById(order.id);
    assert.deepEqual([saved.status, saved.paymentStatus, saved.trackingHistory.length], ['Pending', 'paid', 1]);
    assert.equal(payment.status, 'captured');
    assert.equal(await stockOf(product), 4);
    const number = order.id.slice(-8).toUpperCase();
    assert.deepEqual(
        mails.slice(mailCount).map(({ subject }) => subject).sort(),
        [`HyperMart order #${number} confirmed`, `New order #${number}`],
        'one email to the customer and one to the shop'
    );
    assert.deepEqual((await Cart.find({ user: customer.id })).map(({ size }) => size), ['M'], 'only bought items leave the cart');
});

test('a customer who paid but closed the window is not charged again', async () => {
    const order = await startPayment();
    const sync = () => api('POST', `/payments/${order.id}/sync`, null, customer.token);
    assert.equal((await sync()).body.order.status, 'Awaiting Payment');

    razorpay.pay(order.razorpayId);
    const again = await checkout(customer, { paymentMethod: 'razorpay' });
    assert.equal(again.body.alreadyPaid, true);
    assert.equal(again.body.payment, undefined);
    assert.deepEqual([again.body.orderDetails._id, again.body.orderDetails.status], [order.id, 'Pending']);
});

test('an abandoned or failed payment does not block a cash order', async () => {
    const order = await startPayment();
    razorpay.pay(order.razorpayId, { status: 'failed' });
    const { status, body } = await checkout(customer);
    assert.equal(status, 200);
    assert.equal(body.orderDetails.paymentMethod, 'cod');
});

test('cancelling a paid order refunds it once', async () => {
    const order = await startPayment();
    await verify(order, razorpay.pay(order.razorpayId));
    const refundCount = razorpay.refunds.size;

    const { body } = await cancel(order);
    assert.deepEqual([body.order.refundStatus, body.order.paymentStatus], ['processed', 'refunded']);
    assert.equal(await stockOf(product), 5);
    assert.equal((await retryRefund(order, await createUser('admin'))).status, 409);
    assert.equal(razorpay.refunds.size, refundCount + 1);
});

test('selling out during payment cancels the order, and an admin can retry a failed refund', async () => {
    const order = await startPayment(2);
    await Product.updateOne({ _id: product._id }, { 'inventory.0.stock': 1 });
    const payment = razorpay.pay(order.razorpayId);
    const refundCount = razorpay.refunds.size;

    razorpay.refundResult = 'error';
    const { body } = await verify(order, payment);
    assert.deepEqual([body.order.status, body.order.refundStatus], ['Cancelled', 'pending']);
    assert.match(body.order.cancellationReason, /sold out/);
    assert.match(mails.at(-1).subject, /refund started/);
    assert.equal(await stockOf(product), 1);

    const admin = await createUser('admin');
    assert.equal((await retryRefund(order, customer)).status, 403);
    razorpay.refundResult = 'pending';
    await retryRefund(order, admin);
    await retryRefund(order, admin);
    assert.equal(razorpay.refunds.size, refundCount + 1, 'checking again does not refund twice');

    const refund = [...razorpay.refunds.values()].at(-1);
    await sendEvent('refund.processed', 'refund', { ...refund, status: 'processed' });
    const saved = await Order.findById(order.id);
    assert.deepEqual([saved.refundStatus, saved.paymentStatus], ['processed', 'refunded']);
});

test('online payment is refused cleanly when Razorpay is down or not set up', async (t) => {
    await addToCart(customer, product);
    razorpay.isDown = true;
    assert.equal((await checkout(customer, { paymentMethod: 'razorpay' })).status, 502);

    const key = process.env.RAZORPAY_KEY_ID;
    t.after(() => { process.env.RAZORPAY_KEY_ID = key; });
    delete process.env.RAZORPAY_KEY_ID;
    assert.deepEqual((await api('GET', '/carts', null, customer.token)).body.paymentMethods, ['cod']);
    assert.equal((await checkout(customer, { paymentMethod: 'razorpay' })).status, 503);
    assert.equal((await checkout(customer)).status, 200);
});
