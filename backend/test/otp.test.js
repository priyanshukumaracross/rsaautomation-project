import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Isolated environment: in-memory Postgres, WhatsApp mode, a fake Tata endpoint that captures the code.
process.env.DATABASE_URL = '';
process.env.PGLITE_DIR = 'memory://';
process.env.OTP_MODE = 'whatsapp';
process.env.DEMO_OTP_MOBILES = '9999999999';
let lastCode = null;
const tata = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', () => {
    lastCode = JSON.parse(b).template.components[0].parameters[0].text;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"test-message-id"}');
  });
});
await new Promise((r) => tata.listen(0, r));
process.env.TATA_WA_URL = `http://127.0.0.1:${tata.address().port}/whatsapp-cloud/messages`;
process.env.TATA_WA_API_KEY = 'test-token';

const { getDb } = await import('../src/db/index.js');
const { migrate } = await import('../src/db/migrate.js');
const db = await getDb();
await migrate();
const otp = await import('../src/services/otpService.js');
after(async () => {
  tata.close();
  await db.close();
});

test('real customers get a WhatsApp code and only that code logs them in', async () => {
  const r = await otp.sendOtp('7851848680');
  assert.equal(r.channel, 'whatsapp');
  assert.match(lastCode, /^\d{6}$/);
  const wrong = lastCode === '123456' ? '654321' : '123456';
  await assert.rejects(otp.verifyOtp('7851848680', wrong), (e) => e.code === 'wrong_code');
  assert.deepEqual(await otp.verifyOtp('7851848680', lastCode), { ok: true });
  // single use
  await assert.rejects(otp.verifyOtp('7851848680', lastCode), (e) => e.code === 'expired');
});

test('the demo shortcut codes do not work for real customers', async () => {
  await otp.sendOtp('9811140412');
  await assert.rejects(otp.verifyOtp('9811140412', '111111'), (e) => e.code === 'wrong_code'); // not "expired"
  await assert.rejects(otp.verifyOtp('9811140412', '000001'), (e) => e.code === 'wrong_code');
  await assert.rejects(otp.verifyOtp('9811140412', '424242'), (e) => e.code === 'locked'); // 3 strikes
});

test('demo numbers keep the test login and receive no message', async () => {
  lastCode = null;
  const r = await otp.sendOtp('9999999999');
  assert.equal(r.channel, 'dev');
  assert.equal(lastCode, null, 'nothing must be sent to Tata for demo numbers');
  assert.deepEqual(await otp.verifyOtp('9999999999', '482913'), { ok: true });
});
