import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ADDRESS, api, createUser, mails, PASSWORD, User } from './helpers/shop.js';

const NEW_PASSWORD = 'battery staple';
const PRIVATE_FIELD = /"(password|refreshToken|emailVerificationToken|passwordResetToken|tokenVersion)"/;
const assertNoPrivateFields = (body) => assert.doesNotMatch(JSON.stringify(body), PRIVATE_FIELD);

const login = (email, password) => api('POST', '/users/login', { email, password });
const getToken = (mail, page) => mail.html.match(new RegExp(`http://shop\\.test/${page}\\?token=([0-9a-f]+)`))[1];
const requestReset = async (user) => {
    const response = await api('POST', '/users/forgot-password', { email: user.email });
    assert.equal(response.status, 200);
    return getToken(mails.at(-1), 'reset-password');
};

test('signing up, logging in and reading user data never exposes private fields', async () => {
    const created = await api('POST', '/users/register', { fullName: 'New', email: 'New@Example.com', password: PASSWORD });
    assert.equal(created.status, 201);
    assertNoPrivateFields(created.body);

    const loggedIn = await login('new@example.com', PASSWORD);
    assert.equal(loggedIn.status, 200);
    assertNoPrivateFields(loggedIn.body.user);
    assert.equal(loggedIn.headers.getSetCookie().length, 2);
    assert.ok(loggedIn.headers.getSetCookie().every((cookie) => /HttpOnly/.test(cookie) && /Secure/.test(cookie)));

    const token = loggedIn.body.accessToken;
    const admin = await createUser('admin');
    for (const response of [
        await api('GET', '/users/me', null, token),
        await api('POST', '/users/address', ADDRESS, token),
        await api('PUT', '/users/profile', { fullName: 'Newer' }, token),
        await api('GET', '/admin/users', null, admin.token)
    ]) {
        assert.equal(response.status, 200);
        assertNoPrivateFields(response.body);
    }
});

test('short and overlong passwords are rejected at sign-up', async () => {
    for (const password of ['1234567', 'x'.repeat(73), 12345678]) {
        const response = await api('POST', '/users/register', { fullName: 'A', email: 'short@example.com', password });
        assert.equal(response.status, 400);
        assert.match(response.body.message, /Password must be/);
    }
    assert.equal(await User.countDocuments({ email: 'short@example.com' }), 0);
});

test('login gives the same answer for a wrong password and an unknown email', async () => {
    const user = await createUser();
    const wrongPassword = await login(user.email, 'not the password');
    const unknownEmail = await login('nobody@example.com', PASSWORD);
    assert.equal(wrongPassword.status, 401);
    assert.deepEqual([unknownEmail.status, unknownEmail.body], [wrongPassword.status, wrongPassword.body]);
});

test('customers cannot use admin routes', async () => {
    const user = await createUser();
    assert.equal((await api('GET', '/admin/users', null, user.token)).status, 403);
    assert.equal((await api('GET', '/admin/users')).status, 401);
});

test('a reset link changes the password once and ends every session', async () => {
    const user = await createUser();
    const token = await requestReset(user);
    assert.equal(mails.at(-1).to, user.email);
    assert.notEqual((await User.findOne({ email: user.email })).passwordResetToken, token, 'only a hash is stored');

    const tooShort = await api('POST', '/users/reset-password', { token, password: 'short' });
    assert.match(tooShort.body.message, /at least 8/);

    const attempts = await Promise.all([1, 2].map(() => api('POST', '/users/reset-password', { token, password: NEW_PASSWORD })));
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 400]);

    assert.equal((await api('GET', '/users/me', null, user.token)).status, 401);
    assert.equal((await login(user.email, PASSWORD)).status, 401);
    assert.equal((await login(user.email, NEW_PASSWORD)).status, 200);
});

test('expired, replaced and made-up reset links do not work', async () => {
    const user = await createUser();
    const replaced = await requestReset(user);
    const expired = await requestReset(user);
    await User.updateOne({ email: user.email }, { passwordResetExpires: new Date(Date.now() - 1000) });

    for (const token of [replaced, expired, 'made-up', '', undefined, { $ne: null }]) {
        const response = await api('POST', '/users/reset-password', { token, password: NEW_PASSWORD });
        assert.equal(response.status, 400);
        assert.match(response.body.message, /invalid or has expired/);
    }
    assert.equal((await login(user.email, PASSWORD)).status, 200);
});

test('asking for a reset does not reveal whether an account exists', async () => {
    const user = await createUser();
    const known = await api('POST', '/users/forgot-password', { email: user.email });
    const sent = mails.length;
    const unknown = await api('POST', '/users/forgot-password', { email: 'nobody@example.com' });
    assert.deepEqual([unknown.status, unknown.body], [known.status, known.body]);
    assert.equal(mails.length, sent);
});

test('changing the password keeps this device signed in and signs out the others', async () => {
    const user = await createUser();
    const change = (currentPassword, newPassword) => (
        api('POST', '/users/change-password', { currentPassword, newPassword }, user.token)
    );
    assert.match((await change('wrong password', NEW_PASSWORD)).body.message, /current password is incorrect/);
    assert.match((await change(PASSWORD, 'short')).body.message, /at least 8/);

    const changed = await change(PASSWORD, NEW_PASSWORD);
    assert.equal(changed.status, 200);
    const cookie = changed.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    assert.equal((await api('GET', '/users/me', null, null, { Cookie: cookie })).status, 200);
    assert.equal((await api('GET', '/users/me', null, user.token)).status, 401);
    assert.equal((await login(user.email, NEW_PASSWORD)).status, 200);
});

test('sessions from before this feature stay valid until the password changes', async () => {
    const user = await createUser();
    await User.collection.updateOne({ email: user.email }, { $unset: { tokenVersion: 1 } });
    assert.equal((await api('GET', '/users/me', null, user.token)).status, 200);
});

test('email verification works, and a reset link also verifies the address', async (t) => {
    process.env.EMAIL_VERIFICATION_ENABLED = 'true';
    t.after(() => { process.env.EMAIL_VERIFICATION_ENABLED = 'false'; });
    const signUp = (email) => api('POST', '/users/register', { fullName: '<i>N</i>', email, password: PASSWORD });

    await signUp('verify@example.com');
    assert.doesNotMatch(mails.at(-1).html, /<i>N/);
    assert.equal((await login('verify@example.com', PASSWORD)).status, 403);
    assert.equal((await api('GET', `/users/verify-email?token=${getToken(mails.at(-1), 'verify-email')}`)).status, 200);
    assert.equal((await login('verify@example.com', PASSWORD)).status, 200);

    await signUp('forgot@example.com');
    const token = await requestReset({ email: 'forgot@example.com' });
    await api('POST', '/users/reset-password', { token, password: NEW_PASSWORD });
    assert.equal((await login('forgot@example.com', NEW_PASSWORD)).status, 200);
});

test('common phone number formats are accepted', async () => {
    const user = await createUser();
    const save = (phoneNumber) => api('PUT', '/users/profile', { phoneNumber }, user.token);
    assert.equal((await save('+91 98765 43210')).body.user.phoneNumber, '+919876543210');
    assert.equal((await save('098765 43210')).body.user.phoneNumber, '9876543210');
    assert.equal((await save('0091-98765-43210')).body.user.phoneNumber, '+919876543210');
    const invalid = await save('abc');
    assert.equal(invalid.status, 400);
    assert.match(invalid.body.message, /valid phone number/);
});
