import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { addToCart, ADDRESS, api, Cart, checkout, createProduct, createUser, mails, Order, Product, stockOf, User } from './helpers/shop.js';
import { priceLines } from '../src/utils/pricing.utils.js';

let customer;
let product;
beforeEach(async () => {
    customer = await createUser();
    product = await createProduct();
});

test('GST is included in prices and depends on the price of each piece', () => {
    const cases = [
        // price, quantity, rate, tax, total
        [1050, 1, 5, 50, 1050],
        [1050, 3, 5, 150, 3150],
        [2625, 1, 5, 125, 2625], // Rs 2,500 before tax
        [2625.01, 1, 18, 400.43, 2625.01],
        [2950, 1, 18, 450, 2950],
        [499.99, 3, 5, 71.43, 1499.97]
    ];
    for (const [price, quantity, rate, tax, total] of cases) {
        const { totals, lineTaxes } = priceLines([{ price, quantity }]);
        assert.deepEqual([lineTaxes[0].gstRate, totals.taxAmount, totals.totalAmount], [rate, tax, total]);
    }
});

test('a cash order takes stock, empties the cart and sends an email', async () => {
    await User.updateOne({ _id: customer.id }, { fullName: '<b>Asha</b>' });
    await addToCart(customer, product, 2);
    const { body: cart } = await api('GET', '/carts', null, customer.token);
    assert.deepEqual([cart.totals.totalAmount, cart.totals.taxAmount], [2100, 100]);

    const { status, body } = await checkout(customer, { expectedTotal: 2100 });
    assert.equal(status, 200);
    const order = body.orderDetails;
    assert.deepEqual(
        [order.status, order.paymentMethod, order.paymentStatus, order.contactPhone, order.items[0].gstRate],
        ['Pending', 'cod', 'pending', '+919876543210', 5]
    );
    assert.equal(await stockOf(product), 3);
    assert.equal(await Cart.countDocuments({ user: customer.id }), 0);

    const mail = mails.findLast(({ to }) => to === customer.email);
    assert.match(mail.subject, /confirmed/);
    assert.match(mail.html, new RegExp(`http://shop.test/orders/${order._id}`));
    assert.doesNotMatch(mail.html, /<b>Asha/);
});

test('clicking twice places one order', async () => {
    await addToCart(customer, product, 2);
    const results = await Promise.all([checkout(customer), checkout(customer)]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 400]);
    assert.equal(await Order.countDocuments({ user: customer.id }), 1);
    assert.equal(await stockOf(product), 3);
});

test('two customers cannot buy the same last item', async () => {
    const last = await createProduct({ inventory: [{ color: 'Red', size: 'S', stock: 1 }] });
    const rival = await createUser();
    await Promise.all([addToCart(customer, last), addToCart(rival, last)]);
    const results = await Promise.all([checkout(customer), checkout(rival)]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
    assert.equal(await stockOf(last), 0);
});

test('checkout stops when something is missing or has changed', async () => {
    assert.equal((await checkout(customer)).status, 400, 'empty cart');
    await addToCart(customer, product, 5);

    const problems = [
        [{ phone: '' }, 400, /phone/],
        [{ shippingAddress: { ...ADDRESS, city: '' } }, 400, /address/],
        [{ paymentMethod: 'free' }, 400, /payment method/],
        [{ expectedTotal: 1 }, 409, /Prices in your cart have changed/]
    ];
    for (const [details, status, message] of problems) {
        const response = await checkout(customer, details);
        assert.equal(response.status, status);
        assert.match(response.body.message, message);
    }

    await createUser().then(async (rival) => { await addToCart(rival, product); await checkout(rival); });
    const soldOut = await checkout(customer);
    assert.equal(soldOut.status, 409);
    assert.equal(await stockOf(product), 4);
    assert.equal((await Cart.findOne({ user: customer.id })).qty, 5, 'the cart is kept');
});

test('cancelling a cash order returns the stock and needs no refund', async () => {
    await addToCart(customer, product, 2);
    const { orderDetails } = (await checkout(customer)).body;
    const cancelled = await api('POST', `/users/orders/${orderDetails._id}/cancel`, {}, customer.token);
    assert.equal(cancelled.body.order.refundStatus, 'not_required');
    assert.equal(await stockOf(product), 5);
    assert.equal((await api('POST', `/users/orders/${orderDetails._id}/cancel`, {}, customer.token)).status, 409);
    assert.equal(await stockOf(product), 5);
});

test('orders are private, and a delivered cash order counts as paid', async () => {
    await addToCart(customer, product);
    const { orderDetails } = (await checkout(customer)).body;
    const [stranger, admin] = [await createUser(), await createUser('admin')];
    assert.equal((await api('GET', `/users/orders/${orderDetails._id}`, null, stranger.token)).status, 404);
    assert.equal((await api('GET', `/users/orders/${orderDetails._id}`, null, customer.token)).status, 200);

    const setStatus = (status) => api('PUT', `/admin/orders/${orderDetails._id}/status`, { status }, admin.token);
    assert.equal((await setStatus('Delivered')).status, 409, 'steps cannot be skipped');
    let response;
    for (const status of ['Confirmed', 'Processing', 'Shipped', 'Out for Delivery', 'Delivered']) response = await setStatus(status);
    assert.equal(response.body.order.paymentStatus, 'paid');
});

test('a product without sizes and stock cannot be ordered, even when it is already in a cart', async () => {
    const old = await createProduct({ name: 'Old Tee', colors: [{ name: 'Red' }], sizes: ['S'], inventory: [] });
    const refused = await addToCart(customer, old);
    assert.deepEqual([refused.status, refused.body.message], [409, 'This product is out of stock.']);

    // Added before this rule, when such products could be bought without a size.
    const line = await Cart.create({ user: customer.id, product: old._id, qty: 1, price: old.price });
    for (const paymentMethod of ['cod', 'razorpay']) {
        const { status, body } = await checkout(customer, { paymentMethod });
        assert.deepEqual([status, body.message], [409, 'Old Tee: This product is out of stock.']);
    }
    assert.equal((await api('PATCH', `/carts/update/${line._id}`, { qty: 2 }, customer.token)).status, 409);

    await Product.updateOne({ _id: old._id }, { inventory: [{ color: 'Red', size: 'S', stock: 3 }] });
    assert.match((await checkout(customer)).body.message, /^Old Tee: Choose a color and size/);
    assert.equal(await Order.countDocuments({ user: customer.id }), 0);

    await Cart.deleteOne({ _id: line._id });
    await addToCart(customer, old, 2);
    assert.match((await addToCart(customer, old, 2)).body.message, /^Only 3 left/, 'counts what is already in the cart');
    assert.equal((await checkout(customer)).status, 200);
    assert.equal(await stockOf(old), 1);
});
