import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// A fake Tata endpoint that records what we send.
const seen = [];
let status = 200;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    seen.push({ headers: req.headers, body: JSON.parse(body) });
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(status === 200 ? { id: 'bf07a16a-79ed-4e11-8aaa-b2025c2f57a2' } : { status: 'ERROR', status_code: 401, error: 'UNAUTHORIZED', error_code: 'AUTH_FAILED', description: 'JWT - Auth-Token not valid' }));
  });
});
await new Promise((r) => server.listen(0, r));
process.env.TATA_WA_URL = `http://127.0.0.1:${server.address().port}/whatsapp-cloud/messages`;
process.env.TATA_WA_API_KEY = 'secret-key';
// Pin every setting so the developer's real backend/.env (loaded by dotenv, which never overrides) can't leak in.
Object.assign(process.env, { TATA_WA_AUTH: 'raw', WA_OTP_TEMPLATE: 'otprsa 191026', WA_OTP_LANG: 'en', WA_OTP_BUTTON: 'true', WA_OTP_KIND: 'template', TATA_WA_BODY: '' });
process.env.TATA_WA_FROM = '+91 98765 00000';
const wa = await import('../src/services/whatsappService.js');

test('sends the OTP template in Tata Omni format (raw token, +91 number, source external)', async () => {
  const r = await wa.sendOtpWhatsApp('9811140412', '482913');
  assert.equal(r.id, 'bf07a16a-79ed-4e11-8aaa-b2025c2f57a2');
  const { headers, body } = seen.at(-1);
  assert.equal(headers.authorization, 'secret-key');
  assert.equal(body.to, '+919811140412');
  assert.equal(body.source, 'external');
  assert.equal(body.type, 'template');
  assert.equal(body.template.name, 'otprsa 191026');
  assert.equal(body.template.language.code, 'en');
  assert.deepEqual(body.template.components[0], { type: 'body', parameters: [{ type: 'text', text: '482913' }] });
  assert.equal(body.template.components[1].type, 'button');
});

test('custom header auth and a custom body template', async () => {
  process.env.TATA_WA_AUTH = 'header:x-api-key';
  process.env.TATA_WA_BODY = '{"mobile":"{{to_plus}}","templateName":"{{template}}","params":["{{code}}"]}';
  await wa.sendOtpWhatsApp('9811140412', '111222');
  const { headers, body } = seen.at(-1);
  assert.equal(headers['x-api-key'], 'secret-key');
  assert.deepEqual(body, { mobile: '+919811140412', templateName: 'otprsa 191026', params: ['111222'] });
  process.env.TATA_WA_AUTH = 'raw';
  process.env.TATA_WA_BODY = '';
});

test('session (plain text) mode and bearer auth', async () => {
  process.env.WA_OTP_KIND = 'session';
  process.env.TATA_WA_AUTH = 'bearer';
  await wa.sendOtpWhatsApp('9811140412', '333444');
  const { headers, body } = seen.at(-1);
  assert.equal(headers.authorization, 'Bearer secret-key');
  assert.equal(body.type, 'text');
  assert.match(body.text.body, /^333444 is your Across Assist login code/);
  process.env.WA_OTP_KIND = 'template';
  process.env.TATA_WA_AUTH = 'raw';
});

test('a 401 from Tata surfaces as a 502 the app can show, without leaking the code', async () => {
  status = 400;
  await assert.rejects(wa.sendOtpWhatsApp('9811140412', '999999'), (e) => e.status === 502 && e.code === 'whatsapp_failed');
  status = 200;
  server.close();
});
