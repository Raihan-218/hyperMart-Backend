import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, test } from 'node:test';
import { addToCart, api, checkout, createProduct, createUser, Order, Product, stockOf, uploads } from './helpers/shop.js';

let admin;
let customer;
before(async () => {
    admin = await createUser('admin');
    customer = await createUser();
});

const productForm = (fields, withImage = true) => {
    const form = new FormData();
    const all = { name: 'Shirt', description: 'A shirt', price: '100', category: 'men', type: 'Shirt', ...fields };
    Object.entries(all).forEach(([key, value]) => form.append(key, typeof value === 'string' ? value : JSON.stringify(value)));
    if (withImage) form.append('images', new Blob(['x'], { type: 'image/png' }), 'shirt.png');
    return form;
};
const addProduct = (fields) => api('POST', '/products/addproducts', productForm(fields), admin.token);
const editProduct = (product, body) => api('PUT', `/products/updateProduct/${product._id}`, body, admin.token);
const changeStock = (product, changes, user = admin) => api('PATCH', `/products/${product._id}/stock`, { changes }, user.token);
const buy = async (product, qty) => {
    await addToCart(customer, product, qty);
    assert.equal((await checkout(customer)).status, 200);
};

test('new products need stock for a color and size', async () => {
    const rejected = await addProduct({ colors: [{ name: 'Red' }], sizes: [] });
    assert.equal(rejected.status, 400);
    assert.match(rejected.body.message, /at least one color and one size/);

    const inventory = [{ color: 'Red', size: 'S', stock: 5 }];
    const added = await addProduct({ colors: [{ name: 'Red' }], sizes: ['S'], inventory });
    assert.equal(added.status, 201);
    assert.equal(path.dirname(uploads.files.at(-1)), os.tmpdir());
    assert.equal(fs.existsSync(uploads.files.at(-1)), false, 'the temporary image is removed');
});

test('images over 4 MB are refused and leave no files behind', async () => {
    const temporaryFiles = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('hypermart-')).length;
    const before = temporaryFiles();
    const send = async (bytes) => {
        const form = productForm({ colors: [{ name: 'Red' }], sizes: ['S'], inventory: [{ color: 'Red', size: 'S', stock: 5 }] });
        form.append('images', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'large.png');
        return api('POST', '/products/addproducts', form, admin.token);
    };
    const limit = 4 * 1024 * 1024;
    const refused = await send(limit + 1);
    assert.deepEqual([refused.status, refused.body.message], [413, 'Each image must be 4 MB or smaller.']);
    assert.equal((await send(limit - 1)).status, 201);
    assert.equal(temporaryFiles(), before);
});

test('search treats special characters as plain text', async () => {
    await createProduct({ name: 'Polo (blue)' });
    const search = async (text) => (await api('GET', `/products?search=${encodeURIComponent(text)}`)).body.products?.length;
    assert.equal(await search('(blue)'), 1);
    assert.equal(await search('('), 1);
    for (const text of ['.*', '[', '\\']) assert.equal(await search(text), 0);
});

test('a stock edit made before an order arrived is refused completely', async () => {
    const product = await createProduct();
    await buy(product, 2);
    const response = await changeStock(product, [
        { color: 'Red', size: 'M', from: 5, to: 50 },
        { color: 'Red', size: 'S', from: 5, to: 50 }
    ]);
    assert.equal(response.status, 409);
    assert.equal(response.body.product.inventory[0].stock, 3, 'the latest stock is returned');
    assert.deepEqual([await stockOf(product, 'S'), await stockOf(product, 'M')], [3, 5]);
});

test('editing one size leaves a sale of another size alone', async () => {
    const product = await createProduct();
    await buy(product, 2);
    assert.equal((await changeStock(product, [{ color: 'Red', size: 'M', from: 5, to: 9 }])).status, 200);
    assert.deepEqual([await stockOf(product, 'S'), await stockOf(product, 'M')], [3, 9]);
});

test('stock edits must be valid and made by an admin', async () => {
    const product = await createProduct();
    for (const to of [-1, 1.5, '7', null]) {
        assert.equal((await changeStock(product, [{ color: 'Red', size: 'S', from: 5, to }])).status, 400);
    }
    assert.equal((await changeStock(product, [{ color: 'Red', size: 'S', from: 5, to: 7 }], customer)).status, 403);
    assert.equal(await stockOf(product), 5);
});

test('the product form cannot undo an order, even one placed during the image upload', async () => {
    const product = await createProduct();
    const expectedInventory = [{ color: 'Red', size: 'S', stock: 5 }, { color: 'Red', size: 'M', stock: 5 }];
    const inventory = [{ color: 'Red', size: 'S', stock: 5 }, { color: 'Red', size: 'M', stock: 6 }];

    uploads.during = async () => {
        uploads.during = async () => {};
        await buy(product, 1);
    };
    const duringUpload = await editProduct(product, productForm({ inventory, expectedInventory }));
    assert.equal(duringUpload.status, 409);
    const afterOrder = await editProduct(product, productForm({ inventory, expectedInventory }, false));
    assert.equal(afterOrder.status, 409);
    assert.deepEqual([await stockOf(product, 'S'), await stockOf(product, 'M')], [4, 5]);
});

test('editing other product details keeps the current stock', async () => {
    const product = await createProduct();
    await buy(product, 1);
    const response = await editProduct(product, productForm({ price: '120' }, false));
    assert.equal(response.status, 200);
    assert.equal(response.body.updatedProduct.price, 120);
    assert.equal(await stockOf(product), 4);
});

const deliver = (user, product, status = 'Delivered') => Order.create({
    user: user.id, status, totalAmount: 1050, items: [{ product: product._id, name: product.name, price: 1050, quantity: 1 }]
});

test('only customers who received the product can review it', async () => {
    const [product, other] = [await createProduct(), await createProduct()];
    const buyer = await createUser();
    const path = `/reviews/${product._id}`;
    const canReview = async () => (await api('GET', `${path}/can-review`, null, buyer.token)).body.canReview;
    const review = () => api('POST', path, { rating: 1, comment: 'Hello' }, buyer.token);

    await deliver(await createUser(), product); // Somebody else bought it.
    await deliver(buyer, other); // The buyer received something else.
    for (const status of ['Awaiting Payment', 'Out for Delivery', 'Cancelled']) await deliver(buyer, product, status);
    assert.equal(await canReview(), false);
    const refused = await review();
    assert.equal(refused.status, 403);
    assert.match(refused.body.message, /has been delivered/);
    assert.equal((await Product.findById(product._id)).numReviews, 0);

    await deliver(buyer, product);
    assert.equal(await canReview(), true);
    assert.equal((await review()).status, 201);
    assert.equal((await api('GET', `${path}/can-review`)).status, 401);
    assert.equal((await api('GET', path)).body.reviews.length, 1, 'anyone can read reviews');
});

test('a review average follows new and deleted reviews', async () => {
    const product = await createProduct();
    const other = await createUser();
    const review = (user, rating) => api('POST', `/reviews/${product._id}`, { rating, comment: 'Hello' }, user.token);
    const summary = async () => {
        const { averageRating, numReviews } = await Product.findById(product._id);
        return [averageRating, numReviews];
    };
    await Promise.all([customer, other].map((user) => deliver(user, product)));
    await review(customer, 5);
    const { body } = await review(other, 1);
    assert.deepEqual(await summary(), [3, 2]);

    const commentPath = `/reviews/comment/${body.review.comments[0]._id}`;
    assert.equal((await api('DELETE', commentPath, null, customer.token)).status, 404, 'only the author can delete it');
    assert.equal((await api('DELETE', commentPath, null, other.token)).status, 200);
    assert.deepEqual(await summary(), [5, 1]);
});
