// Starts the real API against a temporary database, a local mail server and a stand-in for Razorpay.
// Nothing here can reach the real database, send real email or move real money.
import { after } from 'node:test';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { startMailServer } from './mail.js';
import { createFakeRazorpay } from './razorpay.js';

const database = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
const mailServer = await startMailServer();

// Set before the app loads. dotenv never replaces values that already exist.
Object.assign(process.env, {
    NODE_ENV: 'test',
    VERCEL: '1', // Stops main.js from opening its own port.
    DB_URI: database.getUri('hypermart-test'),
    CORS_ORIGIN: 'https://other.test, http://shop.test/',
    AccessTokenSecret: 'test-access-secret',
    AccessTokenExpiry: '1d',
    RefreshTokenSecret: 'test-refresh-secret',
    RefreshTokenExpiry: '2d',
    CLOUDINARY_CLOUD_NAME: 'test',
    CLOUDINARY_API_KEY: 'test',
    CLOUDINARY_API_SECRET: 'test',
    EMAIL_HOST: '127.0.0.1',
    EMAIL_PORT: String(mailServer.port),
    EMAIL_USER: 'test',
    EMAIL_PASSWORD: 'test',
    EMAIL_FROM: 'shop@example.com',
    EMAIL_VERIFICATION_ENABLED: 'false',
    FRONTEND_URL: 'http://shop.test',
    RAZORPAY_KEY_ID: 'rzp_test_key',
    RAZORPAY_KEY_SECRET: 'test-key-secret',
    RAZORPAY_WEBHOOK_SECRET: 'test-webhook-secret'
});

const realFetch = globalThis.fetch;
export const razorpay = createFakeRazorpay();
globalThis.fetch = (url, options) => razorpay.handle(String(url), options);

const { default: cloudinary } = await import('../../src/config/cloudinary.config.js');
export const uploads = { files: [], during: async () => {} };
cloudinary.uploader.upload = async (file) => {
    uploads.files.push(file);
    await uploads.during();
    const id = `image-${uploads.files.length}`;
    return { public_id: id, secure_url: `http://images.test/${id}` };
};
cloudinary.uploader.destroy = async () => ({});

const { default: app } = await import('../../src/main.js');
const { default: mongoose } = await import('mongoose');
if (mongoose.connection.host !== '127.0.0.1') throw new Error('Tests must use the temporary database.');

export const { User } = await import('../../src/db/users.models.js');
export const { Product } = await import('../../src/db/products.model.js');
export const { Order } = await import('../../src/db/orders.model.js');
export const { Cart } = await import('../../src/db/carts.model.js');
export const { RateLimit } = await import('../../src/db/rateLimits.model.js');
await Promise.all(Object.values(mongoose.models).map((model) => model.init()));

const server = app.listen(0);
export const mails = mailServer.mails;

after(async () => {
    server.close();
    await mongoose.disconnect();
    await database.stop();
    mailServer.close();
});

export const api = async (method, path, body, token, headers = {}) => {
    const isForm = body instanceof FormData;
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
            ...headers
        },
        body: isForm || typeof body === 'string' ? body : body && JSON.stringify(body)
    });
    return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
};

export const fetchPage = (path) => realFetch(`http://127.0.0.1:${server.address().port}${path}`);

export const PASSWORD = 'correct horse';
let userCount = 0;

export const createUser = async (role = 'user') => {
    const email = `${role}${++userCount}@example.com`;
    const user = await User.create({ fullName: 'Test User', email, password: PASSWORD, role, isEmailVerified: true });
    return { id: String(user._id), email, token: user.generateAccessToken() };
};

export const createProduct = (fields = {}) => Product.create({
    name: 'Tee',
    description: 'A plain tee',
    price: 1050,
    category: 'men',
    type: 'T-Shirt',
    colors: [{ name: 'Red' }],
    sizes: ['S', 'M'],
    inventory: [{ color: 'Red', size: 'S', stock: 5 }, { color: 'Red', size: 'M', stock: 5 }],
    ...fields
});

export const stockOf = async (product, size = 'S') => (
    (await Product.findById(product._id)).inventory.find((item) => item.size === size).stock
);

export const addToCart = (user, product, qty = 1, size = 'S') => (
    api('POST', '/carts/add', { product_id: product._id, qty, color: 'Red', size }, user.token)
);

export const ADDRESS = { street: '1 Main Road', city: 'Kochi', state: 'Kerala', postalCode: '682001', country: 'India' };

export const checkout = (user, details = {}) => (
    api('POST', '/carts/checkout', { shippingAddress: ADDRESS, phone: '+91 98765 43210', ...details }, user.token)
);
