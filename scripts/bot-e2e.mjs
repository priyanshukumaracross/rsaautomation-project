/**
 * End-to-end test: WhatsApp bot ⇄ RSA API ⇄ Vendor app ⇄ CRM inbox.
 *   node scripts/bot-e2e.mjs
 * Starts the API on an in-memory database and the bot in DRY-RUN (nothing is sent to WhatsApp, Neon is never touched),
 * then drives the journey through the bot's Tata webhook exactly as WhatsApp would.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const API_PORT = 4610;
const BOT_PORT = 4611;
const API = `http://127.0.0.1:${API_PORT}`;
const BOT = `http://127.0.0.1:${BOT_PORT}`;
const KEY = 'e2e-shared-secret';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let step = 0;
const ok = (m) => console.log(`  ✓ ${String(++step).padStart(2, '0')} ${m}`);

const botOut = [];
const apiOut = [];
const procs = [];
function start(name, cwd, env, sink) {
  const p = spawn(process.execPath, ['src/' + (name === 'api' ? 'server.js' : 'index.js')], {
    cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.on('error', (e) => sink.push(`spawn error: ${e.message}`));
  p.stdout.on('data', (d) => sink.push(d.toString()));
  p.stderr.on('data', (d) => sink.push(d.toString()));
  procs.push(p);
  return p;
}
const cleanup = () => procs.forEach((p) => p.pid && p.exitCode === null && p.kill());
process.on('exit', cleanup);

async function waitFor(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}${last ? ` (${last.message})` : ''}`);
}

async function call(base, method, p, body, headers = {}) {
  const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = new Error(`${method} ${p} → ${res.status} ${JSON.stringify(data)}`);
    e.status = res.status;
    throw e;
  }
  return data;
}
const api = (m, p, b, token) => call(API, m, p, b, token ? { authorization: `Bearer ${token}` } : {});
const botApi = (m, p, b) => call(API, m, p, b, { authorization: `Bearer ${KEY}` });

// Inbound WhatsApp message in Meta Cloud envelope (what Tata forwards to the webhook).
let n = 0;
async function wa(from, m) {
  const msg = { from: `91${from}`, id: `wamid.e2e${++n}`, ...m };
  const res = await fetch(`${BOT}/webhooks/tatatele`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: msg.from, profile: { name: 'E2E' } }], messages: [msg] } }] }] }),
  });
  assert.equal(res.status, 200);
}
const text = (from, body) => wa(from, { type: 'text', text: { body } });
const tap = (from, id, title = '') => wa(from, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });
const location = (from, lat, lng, address) => wa(from, { type: 'location', location: { latitude: lat, longitude: lng, address } });
/** Waits for the bot to send a WhatsApp message (dry-run log) matching re, after the given log offset. */
const botSaid = (re, from = 0) => waitFor(() => botOut.slice(from).join('').match(re), `bot message ${re}`);
const mark = () => botOut.length;

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsa-bot-e2e-'));
  start('api', path.join(root, 'backend'), {
    NODE_ENV: 'development', PORT: String(API_PORT), DATABASE_URL: '', PGLITE_DIR: 'memory://', JWT_SECRET: 'e2e',
    OTP_MODE: 'dev', TATA_WA_URL: '', TATA_WA_API_KEY: '', ROUTING: 'off', GEOCODER: 'off',
    BOT_URL: BOT, BOT_API_KEY: KEY,
  }, apiOut);
  start('bot', path.join(root, 'whatsapp-bot'), {
    NODE_ENV: 'development', PORT: String(BOT_PORT), DATA_DIR: dataDir, AI_MODE: 'offline', WHATSAPP_DRY_RUN: 'true',
    INTEGRATION_API_KEY: KEY, RSA_API_URL: API,
    CRM_BASE_URL: `${API}/api/bot`, CRM_API_KEY: KEY,
    LIVECHAT_WEBHOOK_URL: `${API}/api/bot/livechat`, LIVECHAT_API_KEY: KEY,
    SMS_API_URL: `${API}/api/bot/otp`, SMS_API_KEY: KEY,
  }, botOut);

  await waitFor(() => api('GET', '/api/health'), 'API', 60000);
  await waitFor(() => call(BOT, 'GET', '/health'), 'bot');
  ok('API (in-memory DB) and bot (dry run) running');

  // Auth is enforced on the bot API.
  await assert.rejects(call(API, 'GET', '/api/bot/customers?phone=9876543210', null, { authorization: 'Bearer wrong' }), (e) => e.status === 401);
  const priya = await botApi('GET', '/api/bot/customers?phone=919876543210');
  assert.equal(priya.vehicles[0].registration, 'HR 26 BQ 7781');
  ok(`bot API: customer by phone → ${priya.name}, ${priya.vehicles[0].makeModel}, plan ${priya.vehicles[0].policy.status}; wrong key → 401`);

  // Partner online near the customer; keep the other Gurugram partner out of the way.
  const v = await api('POST', '/api/auth/vendor/login', { id: 'VND-1042', password: 'Balaji@123' });
  await api('POST', '/api/vendor/online', { online: true }, v.token);
  await api('POST', '/api/vendor/location', { lat: 28.4268, lng: 77.035 }, v.token);
  const crm = await api('POST', '/api/auth/crm/login', { email: 'admin@acrossassist.com', password: 'Admin@123' });
  await api('PATCH', '/api/crm/vendors/VND-1107', { online: false }, crm.token).catch(() => {});
  ok('vendor VND-1042 online; CRM admin logged in');

  // ── Customer books on WhatsApp ──
  const PRIYA = '9876543210';
  let at = mark();
  await text(PRIYA, 'my front tyre burst near cyber hub, no spare');
  await botSaid(/LANG:hi/, at); // language picker comes first; the message is held until a language is chosen
  at = mark();
  await tap(PRIYA, 'LANG:en');
  await botSaid(/ANS:customer_safe/, at);
  at = mark();
  await tap(PRIYA, 'ANS:customer_safe:yes');
  await botSaid(/ANS:vehicle_drivable/, at);
  at = mark();
  await tap(PRIYA, 'ANS:vehicle_drivable:not_drivable');
  await botSaid(/location_request/, at);
  at = mark();
  await location(PRIYA, 28.495, 77.0895, 'DLF Cyber Hub, Gurugram');
  await botSaid(/CONFIRM_YES/, at);
  at = mark();
  await tap(PRIYA, 'CONFIRM_YES');
  const [caseId] = await botSaid(/SRN\d{12}/, at);
  ok(`WhatsApp conversation → case ${caseId} created in the API`);

  let c = await api('GET', `/api/crm/cases/${caseId}`, null, crm.token);
  assert.equal(c.source, 'whatsapp');
  assert.equal(c.whatsapp, PRIYA);
  assert.equal(c.issue, 'tyre');
  assert.match(c.remarks, /Booked on WhatsApp/);
  ok(`CRM sees it: source=${c.source}, issue=${c.issue}, WhatsApp ${c.whatsapp}, incident "${c.incident?.line1 || c.loc?.line1 || ''}"`);

  // Same Idempotency-Key again → same case, no duplicate.
  at = mark();
  await tap(PRIYA, 'CONFIRM_YES');
  await sleep(800);
  const open = await botApi('GET', `/api/bot/cases?customerId=${priya.id}&open=true`);
  assert.equal(open.length, 1);
  ok(`duplicate confirm tap → still 1 open case (${open[0].status})`);

  // ── Vendor app actions → WhatsApp updates ──
  const vc = await waitFor(async () => {
    const x = await api('GET', `/api/vendor/cases/${caseId}`, null, v.token);
    return x.status === 'offered' && x;
  }, 'engine offer');
  assert.equal(vc.channel, 'whatsapp');
  assert.equal(vc.waUpdates, true);
  ok(`engine offered it to VND-1042 (vendor app shows channel=${vc.channel})`);

  at = mark();
  await api('POST', `/api/vendor/cases/${caseId}/accept`, {}, v.token);
  await botSaid(/Shree Balaji/i, at);
  c = await api('GET', `/api/crm/cases/${caseId}`, null, crm.token);
  assert.equal(c.waStatus, 'DEALER_ASSIGNED');
  ok('vendor accepted → customer got "partner assigned" on WhatsApp');

  await api('POST', `/api/vendor/cases/${caseId}/dispatch`, { vtype: 'RSR', plate: 'hr55ab2291', name: 'Ramesh Kumar', phone: '9811140412' }, v.token);
  at = mark();
  await api('POST', `/api/vendor/cases/${caseId}/advance`, {}, v.token);
  await waitFor(async () => (await api('GET', `/api/crm/cases/${caseId}`, null, crm.token)).waStatus === 'ON_THE_WAY', 'ON_THE_WAY');
  ok('dispatched + en route → "on the way" sent');

  await api('POST', '/api/vendor/location', { lat: 28.495, lng: 77.0895 }, v.token);
  await api('POST', `/api/vendor/cases/${caseId}/advance`, {}, v.token);
  await waitFor(async () => (await api('GET', `/api/crm/cases/${caseId}`, null, crm.token)).waStatus === 'REACHED', 'REACHED');
  const sends = botOut.join('').match(new RegExp(`case event ${caseId}`, 'g')) || [];
  ok(`reached → "reached" sent (${sends.length} WhatsApp case events so far, no duplicates)`);
  assert.equal(sends.length, 3);

  // ── Hand-off to a CRM agent ──
  at = mark();
  await text(PRIYA, 'I want to talk to an agent');
  const chat = await waitFor(async () => (await api('GET', '/api/crm/whatsapp/chats', null, crm.token)).find((x) => x.phone === PRIYA), 'hand-off in CRM');
  assert.equal(chat.status, 'waiting');
  ok(`hand-off reached the CRM inbox (${chat.reason}; summary: ${chat.summary ? 'yes' : 'no'})`);

  // Journey: the open case is escalated too — owner human, task in the human queue, AI summary card.
  const esc = await waitFor(async () => {
    const x = await api('GET', `/api/crm/cases/${caseId}`, null, crm.token);
    return x.journey?.owner === 'human' && x.journey.summary && x;
  }, 'case escalated');
  const tasks = await api('GET', '/api/crm/journey/tasks', null, crm.token);
  const task = tasks.find((t) => t.caseId === caseId && t.kind === 'escalation');
  assert.ok(task, 'escalation task');
  assert.match(esc.journey.summary.text, /Escalated: Customer asked for a person/);
  ok(`journey: open case escalated (owner=human, task #${task.id} "${task.triggerLabel}", AI summary ${esc.journey.summary.engine}); promised ETA ${esc.journey.promisedEtaMin} min`);

  await api('POST', `/api/crm/whatsapp/chats/${PRIYA}/join`, {}, crm.token);
  at = mark();
  await api('POST', `/api/crm/whatsapp/chats/${PRIYA}/messages`, { text: 'Hi Priya, the technician is with you now.' }, crm.token);
  await botSaid(/technician is with you now/, at);
  ok('agent joined and replied → delivered on WhatsApp');

  await text(PRIYA, 'thank you, he is here');
  await waitFor(async () => (await api('GET', `/api/crm/whatsapp/chats/${PRIYA}`, null, crm.token)).messages.some((m) => m.sender === 'customer' && /he is here/.test(m.text)), 'customer reply in CRM');
  ok('customer reply while with agent → shown in CRM chat');

  const assist = await api('GET', `/api/crm/whatsapp/chats/${PRIYA}/assist`, null, crm.token);
  assert.ok(assist.suggestedReply);
  ok(`AI assist → suggested reply (${assist.engine})`);

  at = mark();
  await api('POST', `/api/crm/whatsapp/chats/${PRIYA}/release`, { returnToBot: true }, crm.token);
  await botSaid(/MENU_REGISTER/, at);
  await waitFor(async () => (await api('GET', `/api/crm/cases/${caseId}`, null, crm.token)).journey?.owner === 'bot', 'owner back to bot');
  ok('agent handed the chat back to the bot (case owner → bot, escalation task closed)');

  // ── Journey APIs: repeat-caller context, location link, live tracking page, KPIs ──
  const ctx = await botApi('GET', `/api/bot/context?phone=${PRIYA}`);
  assert.equal(ctx.openCases[0].caseId, caseId);
  assert.match(ctx.opening.en, /has reached you|reached/);
  const lr = await botApi('POST', '/api/bot/location-requests', { phone: PRIYA });
  const sent = await fetch(`${API}/api/public/location/${lr.token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat: 28.4951, lng: 77.0893, accuracy: 12 }) }).then((r) => r.json());
  assert.ok(sent.ok && sent.address);
  assert.equal((await botApi('GET', `/api/bot/location-requests/${lr.token}`)).status, 'received');
  const page = await fetch(ctx.openCases[0].trackingUrl.replace(/^https?:\/\/[^/]+/, API));
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') || '', /nonce-/);
  const forged = await fetch(`${API}/api/public/track/${Buffer.from(caseId).toString('base64url')}.AAAAAAAAAAAAAAAA`);
  assert.equal(forged.status, 404);
  const kp = await api('GET', '/api/crm/journey/kpis', null, crm.token);
  assert.ok(kp.escalationsByTrigger.length >= 1);
  ok(`journey: repeat-caller context + opening line, location link (${lr.sent ? 'sent on WhatsApp' : 'created'}) → "${sent.address.slice(0, 30)}…", tracking page (CSP), forged link refused, KPIs`);

  // ── OTP for a different WhatsApp number → our API ──
  const NEWNUM = '9000012345';
  at = mark();
  await tap(NEWNUM, 'MENU_REGISTER');
  await botSaid(/LANG:hi/, at);
  at = mark();
  await tap(NEWNUM, 'LANG:en');
  await botSaid(/registered/i, at);
  at = mark();
  await text(NEWNUM, '9811166320');
  await botSaid(/OTP sent|otp/i, at);
  assert.match(apiOut.join(''), /OTP for demo\/dev number 98XXXXXX20 not sent/);
  ok('different number → OTP routed through the API (demo number: not sent, as configured)');

  // ── In-house AI chat app (web channel): customer → assistant → case → CRM → vendor → back to the chat ──
  const ROHAN = '9123456780';
  await api('POST', '/api/auth/customer/otp', { mobile: ROHAN });
  const cust = await api('POST', '/api/auth/customer/verify', { mobile: ROHAN, code: '123456' });
  const chatIn = [];
  const caseUpd = [];
  const so = io(API, { auth: { token: cust.token }, transports: ['websocket'] });
  so.on('chat:message', (m) => chatIn.push(m));
  so.on('case:update', (c) => caseUpd.push(c));
  await waitFor(() => so.connected, 'customer socket');
  const chatSend = (body) => api('POST', '/api/chat/messages', body, cust.token);
  const reply = (re, from) => waitFor(() => chatIn.slice(from).find((m) => re.test(JSON.stringify(m.msg))), `chat reply ${re}`);

  const v2 = await api('POST', '/api/auth/vendor/login', { id: 'VND-2087', password: 'Quick@123' });
  await api('POST', '/api/vendor/online', { online: true }, v2.token);
  await api('POST', '/api/vendor/location', { lat: 28.627, lng: 77.378 }, v2.token);
  await api('PATCH', '/api/crm/vendors/VND-1215', { online: false }, crm.token).catch(() => {});

  let k = chatIn.length;
  await chatSend({ type: 'reply', replyId: 'LANG:hi', text: 'हिंदी (Hindi)' });
  await reply(/हिंदी/, k);
  k = chatIn.length;
  await chatSend({ type: 'text', text: 'my tyre is punctured near sector 62 noida, no spare' });
  await reply(/ANS:customer_safe/, k);
  assert.match(JSON.stringify(chatIn.at(-1).msg), /[\u0900-\u097F]/, 'assistant must keep replying in the chosen language (Hindi)');
  ok('chat app: Hindi chosen at start → English message still answered in Hindi, with quick-reply buttons over the socket');
  // Answer whatever the assistant asks (the order depends on what it already understood) until it asks for the location.
  const PREFER = { 'ANS:customer_safe': 'yes', 'ANS:vehicle_drivable': 'not_drivable' };
  const settled = async () => {
    let n = -1;
    while (n !== chatIn.length) {
      n = chatIn.length;
      await sleep(400);
    }
    return chatIn.at(-1)?.msg;
  };
  for (let i = 0; i < 10; i++) {
    const q = await settled();
    if (q?.type === 'location_request') break;
    const opts = q?.buttons || q?.rows;
    assert.ok(opts?.length, `assistant stopped without a question: ${JSON.stringify(q)}`);
    const pick = opts.find((o) => Object.entries(PREFER).some(([p, v]) => o.id === `${p}:${v}`)) || opts[0];
    await chatSend({ type: 'reply', replyId: pick.id, text: pick.title });
  }
  k = chatIn.length;
  await chatSend({ type: 'location', location: { lat: 28.6273, lng: 77.3725, address: 'Sector 62, Noida' } });
  await reply(/CONFIRM_YES/, k);
  k = chatIn.length;
  await chatSend({ type: 'reply', replyId: 'CONFIRM_YES', text: 'Confirm' });
  const created = await reply(/SRN\d{12}/, k);
  const webCase = JSON.stringify(created.msg).match(/SRN\d{12}/)[0];
  ok(`chat app: confirmation → case ${webCase} created; case number delivered in the chat`);

  let wc = await api('GET', `/api/crm/cases/${webCase}`, null, crm.token);
  assert.equal(wc.source, 'chat');
  assert.equal(wc.intake.channel, 'chat');
  assert.ok(wc.intake.answers.length >= 1);
  const conv = await api('GET', `/api/crm/whatsapp/conversation/${ROHAN}`, null, crm.token);
  assert.ok(conv.history.length >= 8);
  ok(`CRM: source=chat, AI summary "${wc.intake.summary}", ${wc.intake.answers.length} answers, full conversation (${conv.history.length} messages)`);

  const off = await waitFor(async () => {
    const x = await api('GET', `/api/vendor/cases/${webCase}`, null, v2.token).catch(() => null);
    return x?.status === 'offered' && x;
  }, 'offer to VND-2087', 20000);
  assert.equal(off.channel, 'chat');
  assert.ok(off.intake?.answers?.length >= 1);
  ok(`vendor app (VND-2087): offer shows "Booked via AI chat" + the customer's report (${off.intake.answers.length} answers)`);

  k = chatIn.length;
  await api('POST', `/api/vendor/cases/${webCase}/accept`, {}, v2.token);
  await reply(/QuickFix/i, k);
  await waitFor(() => caseUpd.some((c) => c.id === webCase && c.status === 'assigned'), 'case:update assigned');
  ok('vendor accepted → "partner assigned" in the chat + live case banner update');
  so.disconnect();

  const status = await api('GET', '/api/crm/whatsapp/status', null, crm.token);
  assert.equal(status.connected, true);
  ok(`CRM bot status: connected, AI ${status.ai}, WhatsApp ${status.whatsapp}`);

  console.log('\nWhatsApp bot integration: all checks passed ✅');
}

main()
  .then(() => {
    cleanup();
    process.exit(0);
  })
  .catch((e) => {
    console.error('\n✗', e.message);
    console.error('\n--- bot (tail) ---\n' + botOut.join('').slice(-3000));
    console.error('\n--- api (tail) ---\n' + apiOut.join('').slice(-3000));
    cleanup();
    process.exit(1);
  });
