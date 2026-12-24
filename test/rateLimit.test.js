import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { api, createUser, mails, PASSWORD, RateLimit } from './helpers/shop.js';

const login = (email, password) => api('POST', '/users/login', { email, password });
const countStatus = (responses, status) => responses.filter((response) => response.status === status).length;
const repeat = (times, work) => Promise.all(Array.from({ length: times }, work));

// Limits use fixed time windows, so wait out the end of one rather than letting a test cross it.
beforeEach(async () => {
    const window = 15 * 60 * 1000;
    const left = window - (Date.now() % window);
    if (left < 15000) await new Promise((resolve) => setTimeout(resolve, left + 100));
    await RateLimit.deleteMany({});
});

test('guessing one password is stopped after 10 tries, even when they arrive together', async () => {
    const user = await createUser();
    const guesses = await repeat(15, () => login(user.email, 'wrong password'));
    assert.equal(countStatus(guesses, 401), 10);
    assert.equal(countStatus(guesses, 429), 5);

    const blocked = await login(user.email.toUpperCase(), PASSWORD);
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.message, /Too many attempts. Please try again in \d+ minutes?\./);
    assert.ok(Number(blocked.headers.get('Retry-After')) > 0);

    const other = await createUser();
    assert.equal((await login(other.email, PASSWORD)).status, 200, 'other customers are not affected');
});

test('one address cannot try a long list of accounts', async () => {
    let number = 0;
    const guesses = await repeat(105, () => login(`target${++number}@example.com`, 'wrong password'));
    assert.equal(countStatus(guesses, 429), 5);
});

test('one inbox receives at most 5 reset emails an hour', async () => {
    const user = await createUser();
    const before = mails.length;
    const requests = await repeat(7, () => api('POST', '/users/forgot-password', { email: user.email }));
    assert.equal(countStatus(requests, 200), 5);
    assert.equal(mails.length - before, 5);
});

test('counters expire and do not store emails', async () => {
    await login('private@example.com', 'wrong password');
    const records = await RateLimit.find().lean();
    assert.equal(records.length, 2);
    assert.ok(records.every(({ _id, expiresAt }) => /^[0-9a-f]{64}$/.test(_id) && expiresAt > new Date()));
    const indexes = await RateLimit.collection.indexes();
    assert.ok(indexes.some((index) => index.key.expiresAt === 1 && index.expireAfterSeconds === 0));
});
