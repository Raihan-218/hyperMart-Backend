import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { addToCart, api, Cart, checkout, createProduct, createUser, fetchPage, mails, Order, Product, razorpay, stockOf, User } from './helpers/shop.js';

let admin;
let customer;
before(async () => {
    admin = await createUser('admin');
    customer = await createUser();
});

const asAdmin = (method, path, body) => api(method, `/admin${path}`, body, admin.token);
const buy = async (user, product, qty = 1, details) => {
    await addToCart(user, product, qty);
    const { status, body } = await checkout(user, details);
    assert.ok(status < 300);
    return body.orderDetails;
};
const orderIds = async (query) => (await asAdmin('GET', `/orders?${new URLSearchParams(query)}`)).body.orders.map(({ _id }) => _id);

test('admin pages are closed to customers', async () => {
    const id = customer.id;
    const requests = [
        ['GET', '/stats'], ['GET', '/users'], ['GET', '/orders'],
        ['PATCH', `/users/${id}/role`, { role: 'admin' }], ['POST', `/orders/${id}/cancel`, { reason: 'x' }]
    ];
    for (const [method, path, body] of requests) {
        assert.equal((await api(method, `/admin${path}`, body, customer.token)).status, 403, path);
        assert.equal((await api(method, `/admin${path}`, body)).status, 401, path);
    }
});

test('statistics count placed orders by Indian day and ignore cancelled ones', async () => {
    await Order.deleteMany({});
    await Product.deleteMany({});
    const product = await createProduct({ price: 100, inventory: [{ color: 'Red', size: 'S', stock: 9 }, { color: 'Red', size: 'M', stock: 2 }] });
    const orders = [];
    for (const qty of [1, 2, 3, 1]) orders.push(await buy(customer, product, qty));
    await asAdmin('POST', `/orders/${orders[3]._id}/cancel`, { reason: 'Test' });

    const DAY = 24 * 60 * 60 * 1000;
    const indianDate = (time) => new Date(time + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const move = (order, createdAt) => Order.collection.updateOne({ _id: new Order({ _id: order._id })._id }, { $set: { createdAt } });
    // 00:30 in India two days ago, which is still the day before in UTC.
    const early = new Date(`${indianDate(Date.now() - 2 * DAY)}T00:30:00+05:30`);
    await move(orders[1], early);
    await move(orders[2], new Date(Date.now() - 8 * DAY));

    const { body } = await asAdmin('GET', '/stats?days=7');
    assert.deepEqual([body.sales, body.orders, body.averageOrder], [300, 2, 150]);
    assert.deepEqual([body.previous.sales, body.previous.orders], [300, 1]);
    assert.equal(body.daily.length, 7);
    assert.deepEqual(body.daily.at(-1), { date: indianDate(Date.now()), sales: 100, orders: 1 });
    assert.deepEqual(body.daily.at(-3), { date: indianDate(early.getTime()), sales: 200, orders: 1 });
    assert.deepEqual(body.topProducts.map(({ name, quantity, sales }) => [name, quantity, sales]), [['Tee', 3, 300]]);
    assert.deepEqual([body.lowStock.total, body.toConfirm, body.refundsDue], [2, 3, 0]);
    assert.deepEqual(body.lowStock.items.map(({ size, stock }) => [size, stock]), [['M', 2], ['S', 3]]);
});

test('orders can be searched, filtered and paged', async () => {
    await Order.deleteMany({});
    const product = await createProduct({ inventory: [{ color: 'Red', size: 'S', stock: 50 }] });
    const other = await createUser();
    await User.updateOne({ _id: other.id }, { fullName: 'Asha (VIP)' });
    const first = await buy(customer, product, 1, { phone: '9123456780' });
    const second = await buy(other, product);
    await asAdmin('PUT', `/orders/${second._id}/status`, { status: 'Confirmed' });

    const cases = [
        [{}, [second, first]],
        [{ status: 'Confirmed' }, [second]],
        [{ search: `#${String(first._id).slice(-8).toUpperCase()}` }, [first]],
        [{ search: 'asha (vip)' }, [second]],
        [{ search: other.email }, [second]],
        [{ search: '91234 56780' }, [first]],
        [{ search: 'nobody' }, []],
        [{ limit: 1, page: 2 }, [first]],
        [{ refund: 'due' }, []]
    ];
    for (const [query, expected] of cases) {
        assert.deepEqual(await orderIds(query), expected.map(({ _id }) => _id), JSON.stringify(query));
    }
});

test('an admin can cancel an order, and the customer is told why', async () => {
    const product = await createProduct();
    const order = await buy(customer, product, 2);
    assert.equal((await asAdmin('POST', `/orders/${order._id}/cancel`, { reason: ' ' })).status, 400);

    const { status, body } = await asAdmin('POST', `/orders/${order._id}/cancel`, { reason: 'We cannot deliver to <this> area.' });
    assert.equal(status, 200);
    assert.deepEqual([body.order.status, body.order.refundStatus], ['Cancelled', 'not_required']);
    assert.equal(await stockOf(product), 5);
    assert.equal(mails.at(-1).to, customer.email);
    assert.match(mails.at(-1).html, /cannot deliver to &lt;this&gt; area\..*not been charged/s);
    assert.equal((await asAdmin('POST', `/orders/${order._id}/cancel`, { reason: 'Again' })).status, 409);
    assert.equal(await stockOf(product), 5);
});

test('admins hear about new orders, and customers about shipping and delivery', async (t) => {
    t.after(() => { delete process.env.ORDER_ALERT_EMAIL; });
    const product = await createProduct();
    const alertsFor = (order) => mails.filter(({ subject }) => subject === `New order #${String(order._id).slice(-8).toUpperCase()}`);

    const order = await buy(customer, product, 2);
    const [alert, ...others] = alertsFor(order);
    assert.equal(others.length, 0);
    assert.ok(alert.to.includes(admin.email) && !alert.to.includes(customer.email));
    assert.match(alert.html, new RegExp(`${customer.email}.*Cash on delivery.*919876543210.*http://shop.test/admin/orders/${order._id}`, 's'));

    const before = mails.length;
    for (const status of ['Confirmed', 'Processing', 'Shipped', 'Out for Delivery', 'Delivered']) {
        assert.equal((await asAdmin('PUT', `/orders/${order._id}/status`, { status })).status, 200);
    }
    const sent = mails.slice(before);
    assert.deepEqual(sent.map(({ to }) => to), [customer.email, customer.email]);
    assert.match(sent[0].subject, /has shipped$/);
    assert.match(sent[0].html, /2,100\.00 ready to pay on delivery/);
    assert.match(sent[1].subject, /delivered$/);
    assert.doesNotMatch(sent[1].html, /ready to pay/);

    process.env.ORDER_ALERT_EMAIL = 'orders@shop.test';
    assert.deepEqual(alertsFor(await buy(customer, product)).map(({ to }) => to), ['orders@shop.test']);
});

test('admins hear when a customer cancels, and whether the refund is done', async (t) => {
    t.after(() => Object.assign(razorpay, { isDown: false, refundResult: 'processed' }));
    const product = await createProduct();
    const cancel = async (order, body) => {
        const before = mails.length;
        const path = `/users/orders/${order._id}/cancel`;
        assert.equal((await api('POST', path, body, customer.token)).status, 200);
        assert.equal((await api('POST', path, body, customer.token)).status, 409);
        const sent = mails.slice(before);
        assert.equal(sent.length, 1, 'one alert, even when cancelled twice');
        assert.ok(sent[0].to.includes(admin.email) && !sent[0].to.includes(customer.email));
        assert.equal(sent[0].subject, `Cancelled by customer: order #${String(order._id).slice(-8).toUpperCase()}`);
        return sent[0].html;
    };

    assert.match(await cancel(await buy(customer, product), { reason: 'Wrong <size>' }), /Nothing was paid.*Reason: Wrong &lt;size&gt;/s);

    const cases = [
        [{ refundResult: 'processed' }, /has been refunded/],
        [{ refundResult: 'failed' }, /refund failed/],
        [{ isDown: true }, /not finished yet/]
    ];
    for (const [razorpayState, note] of cases) {
        await addToCart(customer, product);
        const { body } = await checkout(customer, { paymentMethod: 'razorpay' });
        const payment = razorpay.pay(body.payment.razorpayOrderId);
        const signature = razorpay.signPayment(body.payment.razorpayOrderId, payment.id);
        await api('POST', '/payments/verify', { orderId: body.orderDetails._id, paymentId: payment.id, signature }, customer.token);
        Object.assign(razorpay, razorpayState);
        assert.match(await cancel(body.orderDetails), note);
    }
});

test('orders can still be cancelled after the stock records of a product change', async () => {
    const untracked = await createProduct({ colors: [], sizes: [], inventory: [] });
    await api('POST', '/carts/add', { product_id: untracked._id, qty: 1 }, customer.token);
    const early = (await checkout(customer)).body.orderDetails;
    await Product.updateOne({ _id: untracked._id }, { inventory: [{ color: 'Red', size: 'S', stock: 5 }] });

    const renamed = await createProduct();
    const old = await buy(customer, renamed, 2);
    await Product.updateOne({ _id: renamed._id }, { inventory: [{ color: 'Red', size: 'Small', stock: 3 }] });

    for (const order of [early, old]) assert.equal((await asAdmin('POST', `/orders/${order._id}/cancel`, { reason: 'Test' })).status, 200);
    assert.deepEqual([await stockOf(untracked, 'S'), await stockOf(renamed, 'Small')], [5, 3]);
});

test('a paid order cancelled by an admin is refunded', async () => {
    const product = await createProduct();
    await addToCart(customer, product);
    const { body } = await checkout(customer, { paymentMethod: 'razorpay' });
    const payment = razorpay.pay(body.payment.razorpayOrderId);
    const signature = razorpay.signPayment(body.payment.razorpayOrderId, payment.id);
    await api('POST', '/payments/verify', { orderId: body.orderDetails._id, paymentId: payment.id, signature }, customer.token);

    const refundCount = razorpay.refunds.size;
    const cancelled = await asAdmin('POST', `/orders/${body.orderDetails._id}/cancel`, { reason: 'Damaged.' });
    assert.deepEqual([cancelled.body.order.status, cancelled.body.order.refundStatus], ['Cancelled', 'processed']);
    assert.equal(razorpay.refunds.size, refundCount + 1);
    assert.match(mails.at(-1).html, /Damaged\. Your full payment is being refunded/);
});

test('roles can be changed, but not your own', async () => {
    const person = await createUser();
    const setRole = (id, role) => asAdmin('PATCH', `/users/${id}/role`, { role });
    assert.equal((await setRole(person.id, 'employee')).body.user.role, 'employee');
    const { body } = await asAdmin('GET', '/delivery-people');
    assert.ok(body.deliveryPeople.some(({ email }) => email === person.email));
    assert.equal((await setRole(person.id, 'owner')).status, 400);
    assert.equal((await setRole(admin.id, 'user')).status, 409);

    const users = await asAdmin('GET', `/users?${new URLSearchParams({ search: person.email, role: 'employee' })}`);
    assert.equal(users.body.pagination.total, 1);
    assert.deepEqual(Object.keys(users.body.users[0]).sort(), ['_id', 'createdAt', 'email', 'fullName', 'phoneNumber', 'role']);
});

test('deleting a product clears carts and wishlists but keeps past orders', async () => {
    const product = await createProduct();
    const order = await buy(customer, product);
    await addToCart(customer, product);
    await api('POST', `/users/wishlist/${product._id}`, null, customer.token);

    const remove = (user) => api('DELETE', `/products/delete/${product._id}`, null, user.token);
    assert.equal((await remove(customer)).status, 403);
    assert.equal((await remove(admin)).status, 200);
    assert.equal((await remove(admin)).status, 404);
    assert.equal(await Cart.countDocuments({ product: product._id }), 0);
    assert.equal((await User.findById(customer.id)).wishlist.length, 0);
    assert.equal((await Order.findById(order._id)).items[0].name, 'Tee');
});

test('the sitemap lists every product on the shop address', async () => {
    const product = await createProduct();
    const response = await fetchPage('/sitemap.xml');
    assert.match(response.headers.get('content-type'), /application\/xml/);
    const xml = await response.text();
    assert.ok(xml.includes('<loc>http://shop.test/women</loc>'));
    assert.ok(xml.includes(`<loc>http://shop.test/product/${product._id}</loc><lastmod>`));
});
