import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = await mkdtemp(path.join(os.tmpdir(), 'docpilot-'));
process.env.DB_PATH = path.join(dir, 'db.json');

const { buildSeed } = await import('../src/seedData.js');
const { createApp } = await import('../src/app.js');
const { config } = await import('../src/config.js');

let server;
let base;

before(async () => {
  await writeFile(process.env.DB_PATH, JSON.stringify(buildSeed()));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function call(method, url, { token, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

async function login(email) {
  const r = await call('POST', '/api/auth/login', { body: { email, password: 'test1234' } });
  assert.equal(r.status, 200);
  return r.body.token;
}

test('login works with the right password', async () => {
  const r = await call('POST', '/api/auth/login', { body: { email: 'asha@test.com', password: 'test1234' } });
  assert.equal(r.status, 200);
  assert.ok(r.body.token);
  assert.equal(r.body.user.passwordHash, undefined);
});

test('login fails with a wrong password', async () => {
  const r = await call('POST', '/api/auth/login', { body: { email: 'asha@test.com', password: 'nope123' } });
  assert.equal(r.status, 401);
});

test('file list shows only my files', async () => {
  const token = await login('asha@test.com');
  const r = await call('GET', '/api/files', { token });
  assert.equal(r.status, 200);
  assert.ok(r.body.items.every((f) => f.ownerId === 'u_asha'));
});

test('running a tool uses one credit', async () => {
  const token = await login('asha@test.com');
  const before = (await call('GET', '/api/me', { token })).body.user.credits;
  const r = await call('POST', '/api/tools/run', { token, body: { tool: 'compress', fileId: 'f_1001' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.credits, before - 1);
});

test('a user with 0 credits cannot run a tool', async () => {
  const token = await login('ravi@test.com');
  const r = await call('POST', '/api/tools/run', { token, body: { tool: 'compress', fileId: 'f_1003' } });
  assert.equal(r.status, 402);
  assert.equal(r.body.error, 'NO_CREDITS');

  const me = await call('GET', '/api/me', { token });
  assert.equal(me.body.user.credits, 0);
});

test('an expired plan does not count as active', async () => {
  const token = await login('neha@test.com');
  const me = await call('GET', '/api/me', { token });
  assert.equal(me.body.user.planActive, false);

  // neha also has 0 credits, so with the plan correctly expired, tool runs must be blocked
  const r = await call('POST', '/api/tools/run', { token, body: { tool: 'compress', fileId: 'f_1004' } });
  assert.equal(r.status, 402);
  assert.equal(r.body.error, 'NO_CREDITS');
});

test('a resent webhook does not credit the user twice', async () => {
  const token = await login('kiran@test.com');
  const before = (await call('GET', '/api/me', { token })).body.user.credits;

  const order = (await call('POST', '/api/payments/create-order', { token, body: { pack: 'pack10' } })).body.order;

  const eventBody = JSON.stringify({
    type: 'payment.captured',
    data: { orderId: order.id, paymentId: 'pay_test_1' },
  });
  const signature = crypto.createHmac('sha256', config.webhookSecret).update(eventBody).digest('hex');

  async function sendWebhook() {
    const res = await fetch(base + '/api/payments/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': signature },
      body: eventBody,
    });
    return { status: res.status, body: await res.json() };
  }

  const first = await sendWebhook();
  assert.equal(first.status, 200);
  const second = await sendWebhook();
  assert.equal(second.status, 200);
  assert.equal(second.body.alreadyProcessed, true);

  const after = (await call('GET', '/api/me', { token })).body.user.credits;
  assert.equal(after, before + 10);
});

test('history page 1 shows the newest runs first', async () => {
  const token = await login('asha@test.com');
  const all = (await call('GET', '/api/jobs?page=1&limit=50', { token })).body.items;

  const page1 = await call('GET', '/api/jobs?page=1&limit=10', { token });
  assert.equal(page1.status, 200);
  assert.deepEqual(page1.body.items.map((j) => j.id), all.slice(0, 10).map((j) => j.id));

  const page2 = await call('GET', '/api/jobs?page=2&limit=10', { token });
  assert.deepEqual(page2.body.items.map((j) => j.id), all.slice(10, 20).map((j) => j.id));
});

function signup(body) {
  return call('POST', '/api/auth/signup', { body });
}

function uniqueEmail(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}@test.com`;
}

test('existing seeded users get a referral code', async () => {
  const token = await login('asha@test.com');
  const me = await call('GET', '/api/me', { token });
  assert.match(me.body.user.referralCode, /^[A-Z0-9]{6}$/);
});

test('signup without a referral code works normally', async () => {
  const r = await signup({ name: 'No Ref', email: uniqueEmail('noref'), password: 'test1234' });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.credits, 3);
  assert.match(r.body.user.referralCode, /^[A-Z0-9]{6}$/);
});

test('signup with a valid referralCode (new web app field) credits both sides', async () => {
  const referrerToken = await login('kiran@test.com');
  const referrerBefore = (await call('GET', '/api/me', { token: referrerToken })).body.user;

  const r = await signup({
    name: 'Referred Web',
    email: uniqueEmail('refweb'),
    password: 'test1234',
    referralCode: referrerBefore.referralCode,
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.credits, 3 + 5);

  const referrerAfter = (await call('GET', '/api/me', { token: referrerToken })).body.user;
  assert.equal(referrerAfter.credits, referrerBefore.credits + 5);
});

test('signup with "ref" (old Android app field) also works', async () => {
  const referrerToken = await login('neha@test.com');
  const referrerBefore = (await call('GET', '/api/me', { token: referrerToken })).body.user;

  const r = await signup({
    name: 'Referred Android',
    email: uniqueEmail('refandroid'),
    password: 'test1234',
    ref: referrerBefore.referralCode,
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.credits, 3 + 5);

  const referrerAfter = (await call('GET', '/api/me', { token: referrerToken })).body.user;
  assert.equal(referrerAfter.credits, referrerBefore.credits + 5);
});

test('signup with an unknown referral code fails and creates no user', async () => {
  const email = uniqueEmail('badref');
  const r = await signup({ name: 'Bad Ref', email, password: 'test1234', referralCode: 'ZZZZZZ' });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'INVALID_REFERRAL_CODE');

  const loginAttempt = await call('POST', '/api/auth/login', { body: { email, password: 'test1234' } });
  assert.equal(loginAttempt.status, 401); // confirms no user was created
});

test('a referrer stops earning credits after 20 rewarded signups, but new users still get their bonus', async () => {
  const base = await signup({ name: 'Referrer Base', email: uniqueEmail('refbase'), password: 'test1234' });
  const code = base.body.user.referralCode;
  const referrerEmail = base.body.user.email;

  let lastReferrerCredits;
  for (let i = 0; i < 21; i++) {
    const r = await signup({
      name: `Ref Child ${i}`,
      email: uniqueEmail(`refchild${i}`),
      password: 'test1234',
      referralCode: code,
    });
    assert.equal(r.status, 201);
    assert.equal(r.body.user.credits, 3 + 5);

    const check = await call('POST', '/api/auth/login', { body: { email: referrerEmail, password: 'test1234' } });
    lastReferrerCredits = check.body.user.credits;
  }

  // referrer started with 3 credits, rewarded for at most 20 of the 21 signups: 3 + 20*5 = 103
  assert.equal(lastReferrerCredits, 3 + 20 * 5);
});

test('a forged (unsigned) token is rejected', async () => {
  const forged = Buffer.from('u_asha').toString('base64'); // the old, broken token format
  const r = await call('GET', '/api/me', { token: forged });
  assert.equal(r.status, 401);
});

test('a tampered token is rejected', async () => {
  const token = await login('asha@test.com');
  const [payload, signature] = token.split('.');
  const tampered = `${payload}.${signature.slice(0, -1)}${signature.slice(-1) === 'a' ? 'b' : 'a'}`;
  const r = await call('GET', '/api/me', { token: tampered });
  assert.equal(r.status, 401);
});

test('an expired token is rejected', async () => {
  function signExpired(uid) {
    const payload = Buffer.from(JSON.stringify({ uid, exp: Date.now() - 1000 })).toString('base64url');
    const signature = crypto.createHmac('sha256', config.authSecret).update(payload).digest('base64url');
    return `${payload}.${signature}`;
  }
  const r = await call('GET', '/api/me', { token: signExpired('u_asha') });
  assert.equal(r.status, 401);
});

test('payment webhook without a signature header is rejected and grants nothing', async () => {
  const token = await login('ravi@test.com');
  const order = (await call('POST', '/api/payments/create-order', { token, body: { pack: 'monthly' } })).body.order;

  const res = await fetch(base + '/api/payments/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json' }, // no x-signature
    body: JSON.stringify({ type: 'payment.captured', data: { orderId: order.id, paymentId: 'pay_no_sig' } }),
  });
  assert.equal(res.status, 401);

  const me = await call('GET', '/api/me', { token });
  assert.equal(me.body.user.planActive, false);
});

test("a user cannot read another user's file by id", async () => {
  const token = await login('ravi@test.com');
  const r = await call('GET', '/api/files/f_1001', { token }); // belongs to asha
  assert.equal(r.status, 404);
});
