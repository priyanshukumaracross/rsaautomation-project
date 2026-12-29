// End-to-end test of the bot against a throw-away stand-in for your CRM, SMS gateway and live-chat
// webhook (defined only in this file). Run: npm run test:flow
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

// ── Stand-in external systems ────────────────────────────────────────────────
const customers = [
  { id: 'C1', name: 'Rahul Sharma', phone: '9876543210', vehicles: [{ registration: 'DL01AB1234', makeModel: 'Maruti Swift', fuel: 'Petrol', policy: { number: 'P1', plan: 'RSA Gold', status: 'active', validTill: '2027-03-31' } }] },
  {
    id: 'C2', name: 'Priya Verma', phone: '9123456780',
    vehicles: [
      { registration: 'HR26CD5678', makeModel: 'Hyundai Creta', fuel: 'Diesel', policy: { number: 'P2', plan: 'RSA Platinum', status: 'active', validTill: '2027-08-15' } },
      { registration: 'DL8CAF9012', makeModel: 'Honda Activa', fuel: 'Petrol', policy: { number: 'P3', plan: 'RSA Basic', status: 'active', validTill: '2027-01-10' } },
    ],
  },
  { id: 'C4', name: 'Ravi Singh', phone: '9000077777', vehicles: [{ registration: 'DL3SBX4321', makeModel: 'Honda Activa 6G', fuel: 'Petrol', policy: { number: 'P5', plan: 'RSA Basic', status: 'active', validTill: '2027-05-31' } }] },
  { id: 'C3', name: 'Amit Kumar', phone: '9988776655', vehicles: [{ registration: 'UP16EF3456', makeModel: 'Tata Nexon EV', fuel: 'Electric', policy: { number: 'P4', plan: 'RSA Gold', status: 'expired', validTill: '2026-06-30' } }] },
];
const cases = [];
const sms = [];
const liveChat = [];
const idem = new Map();
const escalations = [];
const interactions = [];
const pins = [];

const ext = http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const json = body ? JSON.parse(body) : null;
  const url = new URL(req.url, 'http://x');
  const send = (status, data) => res.writeHead(status, { 'content-type': 'application/json' }).end(data === undefined ? '' : JSON.stringify(data));
  if (url.pathname === '/sms') return sms.push(json), send(200, {});
  if (url.pathname === '/livechat') return liveChat.push(json), send(200, {});
  if (req.method === 'GET' && url.pathname === '/crm/customers') {
    const c = customers.find((x) => x.phone === url.searchParams.get('phone'));
    return c ? send(200, c) : send(404);
  }
  if (req.method === 'GET' && url.pathname.startsWith('/crm/customers/')) {
    const c = customers.find((x) => x.id === url.pathname.split('/').pop());
    return c ? send(200, c) : send(404);
  }
  if (req.method === 'POST' && url.pathname === '/crm/cases') {
    const key = req.headers['idempotency-key'];
    if (idem.has(key)) return send(200, idem.get(key));
    const c = { id: `CASE${cases.length + 1}`, status: 'REGISTERED', ...json };
    cases.push(c);
    idem.set(key, c);
    return send(201, c);
  }
  // Automation journey endpoints (RSA API)
  if (req.method === 'POST' && url.pathname === '/crm/escalations') return escalations.push(json), send(200, { ok: true });
  if (req.method === 'POST' && url.pathname === '/crm/interactions') return interactions.push(json), send(201, { id: interactions.length });
  if (req.method === 'POST' && /^\/crm\/location-requests\/[^/]+\/location$/.test(url.pathname)) return pins.push({ token: url.pathname.split('/')[3], ...json }), send(200, { address: 'Sohna Road, Gurugram' });
  if (req.method === 'GET' && url.pathname === '/crm/context') {
    const open = cases.find((c) => c.customer.whatsapp === url.searchParams.get('phone') && !['COMPLETED', 'CANCELLED'].includes(c.status));
    return send(200, { opening: open ? { en: `Rahul, your request ${open.id} is active — Vikram is about 12 minutes away. How else can I help?`, hi: `Rahul जी, आपका केस ${open.id} चल रहा है।` } : null, multipleOpen: false });
  }
  if (req.method === 'GET' && url.pathname === '/crm/cases') return send(200, cases.filter((c) => c.customer.id === url.searchParams.get('customerId')));
  if (req.method === 'PATCH' && url.pathname.startsWith('/crm/cases/')) {
    const c = cases.find((x) => x.id === url.pathname.split('/').pop());
    Object.assign(c, json);
    return send(200, c);
  }
  send(404);
});
await new Promise((r) => ext.listen(0, r));
const base = `http://127.0.0.1:${ext.address().port}`;

process.env.NODE_ENV = 'test';
process.env.AI_MODE = process.env.TEST_AI_MODE || 'offline';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-wa-test-'));
process.env.CRM_BASE_URL = `${base}/crm`;
process.env.SMS_API_URL = `${base}/sms`;
process.env.LIVECHAT_WEBHOOK_URL = `${base}/livechat`;
process.env.INTEGRATION_API_KEY = 'test-key';
process.env.WHATSAPP_DRY_RUN = 'true';
console.log = () => {}; // silence structured logs

const { app } = await import('../src/index.js');
const { handleInbound } = await import('../src/bot/engine.js');
const { getDb } = await import('../src/lib/store.js');
const api = app.listen(0);
const apiBase = `http://127.0.0.1:${api.address().port}`;
const call = (method, p, body, key = 'test-key') =>
  fetch(`${apiBase}${p}`, { method, headers: { 'content-type': 'application/json', 'x-api-key': key }, body: body && JSON.stringify(body) });

let n = 0;
const say = (from, body) => handleInbound({ from, msgId: `t${++n}`, ...(typeof body === 'string' ? { type: 'text', text: body } : body) });
const tap = (from, replyId, text = '') => say(from, { type: 'reply', replyId, text });
const out = (p) => getDb().sessions[p].history.filter((h) => h.direction === 'out');
const last = (p) => out(p).at(-1).msg;
const sess = (p) => getDb().sessions[p];
const ok = (name) => process.stdout.write(`  ✔ ${name}\n`);

// Playbook probing: tap the answer for each question the bot asks (defaults: safe, city road, manual, someone stays).
const DEFAULTS = { 'U-01': 'U-01-A1', 'U-02': 'U-02-A2', 'U-05B': 'U-05B-A1', 'U-07': 'U-07-A1' };
const pending = (p) => (sess(p).stage === 'await_probe' ? sess(p).pendingProbe?.id : null);
const probeLog = (p) => sess(p).draft.probe?.answers || [];
async function probe(p, answers = {}, { first = false } = {}) {
  const asked = [];
  for (let i = 0; i < 30 && pending(p); i++) {
    const q = pending(p);
    asked.push(q);
    const m = last(p);
    const a = answers[q] || DEFAULTS[q] || (first ? (m.buttons || m.rows)[0].id.split(':')[2] : null);
    if (!a) throw new Error(`unexpected playbook question ${q}: ${m.text}`);
    if (a.startsWith('say:')) await say(p, a.slice(4));
    else await tap(p, `PB:${q}:${a}`);
  }
  return asked;
}

const RAHUL = '9876543210';
const NEW = '9000012345';
const AMIT = '9988776655';
process.stdout.write(`\nAI mode: ${process.env.AI_MODE}\n\n`);

// 1. Problem in first message → identified via CRM → questions → location → CRM case
await say(RAHUL, 'my front tyre burst near cyber hub, no spare');
assert.equal(last(RAHUL).type, 'buttons');
assert.deepEqual(last(RAHUL).buttons.map((b) => b.id), ['LANG:en', 'LANG:hi']);
await tap(RAHUL, 'LANG:en', 'English');
assert.equal(sess(RAHUL).customerId, 'C1');
assert.equal(sess(RAHUL).draft.categoryCode, 'FLAT_TYRE');
ok('language picked first; held message then understood; customer found in CRM by WhatsApp number');
// Playbook universal opening: safety first (U-01), then where, gearbox (not on record), location, someone stays.
assert.equal(pending(RAHUL), 'U-01');
assert.match(last(RAHUL).text, /is everyone safe/);
const opening = await probe(RAHUL);
assert.deepEqual(opening, ['U-01', 'U-02', 'U-05B']);
assert.equal(last(RAHUL).type, 'location_request');
await say(RAHUL, { type: 'location', location: { lat: 28.495, lng: 77.0895, address: 'DLF Cyber Hub, Gurugram' } });
// "tyre burst" → complaint C03 → router R-TY → the car tyre tree (TY-4).
const tree = await probe(RAHUL, { 'TY-4-01': 'TY-4-01-A1', 'TY-4-02': 'TY-4-02-A1', 'TY-4-03': 'TY-4-03-A3', 'TY-4-05': 'TY-4-05-A2' });
assert.deepEqual(tree, ['U-07', 'TY-4-01', 'TY-4-02', 'TY-4-03', 'TY-4-05']);
assert.equal(sess(RAHUL).stage, 'await_confirm');
assert.match(last(RAHUL).text, /Towing – method by vehicle rules/);
await tap(RAHUL, 'CONFIRM_YES');
assert.equal(cases.length, 1);
// Playbook O-TY-BURST-TOW: a burst car tyre with no usable stepney goes on a tow (the API replays the probe).
assert.equal(cases[0].service.code, 'BREAKDOWN');
assert.deepEqual(cases[0].probe.answers.map((x) => x.a).slice(-4), ['TY-4-01-A1', 'TY-4-02-A1', 'TY-4-03-A3', 'TY-4-05-A2']);
assert.equal(cases[0].probe.complaint, 'C03');
assert.equal(cases[0].customer.whatsapp, RAHUL);
assert.ok(cases[0].location.lat && cases[0].answers['TY-4-05']);
assert.match(last(RAHUL).text, /CASE1/);
await tap(RAHUL, 'CONFIRM_YES');
assert.equal(cases.length, 1);
ok('case created in CRM (POST /cases, idempotent) and case number sent');

// 2. CRM / vendor app pushes status → WhatsApp updates; rating goes back to CRM
assert.equal((await call('POST', '/api/case-events', { caseId: 'CASE1', phone: RAHUL, status: 'DEALER_ASSIGNED', dealer: { name: 'Highway Auto Care', contact: 'Vikram', phone: '9000000201', etaMinutes: 25 } })).status, 200);
assert.match(last(RAHUL).text, /Highway Auto Care/);
await call('POST', '/api/case-events', { caseId: 'CASE1', phone: RAHUL, status: 'DEALER_ASSIGNED', dealer: { name: 'Highway Auto Care', contact: 'Vikram', phone: '9000000201', etaMinutes: 25 }, promisedEtaMin: 31, vehicleNo: 'HR55AB1234', trackingUrl: 'https://api.example/t/abc' });
assert.match(last(RAHUL).text, /31 minutes[\s\S]*HR55AB1234[\s\S]*https:\/\/api\.example\/t\/abc/);
await call('POST', '/api/case-events', { caseId: 'CASE1', phone: RAHUL, status: 'ON_THE_WAY', trackingUrl: 'https://api.example/t/abc' });
assert.match(last(RAHUL).text, /track your partner live/);
await call('POST', '/api/case-events', { caseId: 'CASE1', phone: RAHUL, status: 'ETA_BREACH', etaMinutes: 14, reassigned: true });
assert.match(last(RAHUL).text, /sorry for the delay[\s\S]*14 minutes/);
await call('POST', '/api/case-events', { caseId: 'CASE1', phone: RAHUL, status: 'REACHED' });
assert.equal(last(RAHUL).type, 'buttons');
await tap(RAHUL, 'ARRIVED:CASE1:no');
assert.equal(cases[0].arrived, false);
assert.match(last(RAHUL).text, /alerted the partner/);
await call('POST', '/api/case-events', { caseId: 'CASE1', phone: RAHUL, status: 'COMPLETED', askFeedback: false });
assert.equal(last(RAHUL).type, 'text'); // the closing call asks: the chat only informs
await call('POST', '/api/case-events', { caseId: 'CASE1', phone: RAHUL, status: 'COMPLETED' });
assert.equal(last(RAHUL).type, 'buttons'); // closure confirmation first
await tap(RAHUL, 'RESOLVED:CASE1:yes');
assert.equal(cases[0].resolved, true);
assert.equal(last(RAHUL).type, 'list'); // then the rating
await tap(RAHUL, 'RATE:CASE1:5');
assert.equal(cases[0].rating, 5);
assert.match(last(RAHUL).text, /anything we could have done better/);
await say(RAHUL, 'The technician was very polite');
assert.equal(cases[0].comment, 'The technician was very polite');
assert.match(last(RAHUL).text, /feedback goes straight/);
ok('journey: one ETA + vehicle no. + tracking link, breach apology, arrival + closure confirmation, CSAT + open question');

// 2b. Journey: call-drop recovery, location link answered by a WhatsApp pin, repeat greeting, escalation on hand-off
assert.ok(interactions.some((i) => i.caseId === 'CASE1' && i.channel === 'whatsapp'), 'chat logged on the case timeline');
await call('POST', '/api/notify', { phone: RAHUL, kind: 'call_dropped', caseId: 'CASE1' });
assert.match(last(RAHUL).text, /call got cut[\s\S]*CASE1/);
await call('POST', '/api/location-request', { phone: RAHUL, token: 'tok1', url: 'https://api.example/l/tok1' });
assert.match(last(RAHUL).text, /share your exact location[\s\S]*\/l\/tok1/);
await say(RAHUL, { type: 'location', location: { lat: 28.42, lng: 77.04 } });
assert.equal(pins[0]?.token, 'tok1');
assert.match(last(RAHUL).text, /received your location: \*Sohna Road/);
assert.equal(sess(RAHUL).stage, 'idle', 'pin for the call does not start a new registration');
await say(RAHUL, 'hi');
assert.match(last(RAHUL).text, /your request CASE1 is active — Vikram is about 12 minutes away/);
await tap(RAHUL, 'MENU_AGENT');
assert.deepEqual({ caseId: escalations.at(-1)?.caseId, trigger: escalations.at(-1)?.trigger, notify: escalations.at(-1)?.notify }, { caseId: 'CASE1', trigger: 'customer_request', notify: false });
await call('POST', '/api/agent/release', { phone: RAHUL, returnToBot: true });
ok('journey: drop recovery message, call location via WhatsApp pin, repeat customer opened with live state, hand-off escalates the open case');
assert.equal((await call('POST', '/api/case-events', { caseId: 'CASE1', phone: RAHUL, status: 'ON_THE_WAY' }, 'wrong')).status, 401);
ok('case events → WhatsApp; rating saved to CRM; API key enforced');

// 3. Tracking, knowledge Q&A, domain restriction
cases[0].status = 'COMPLETED';
await say(RAHUL, 'track my case');
assert.ok(out(RAHUL).at(-1).msg.text);
await say(RAHUL, 'Is towing included in my plan?');
assert.ok(out(RAHUL).at(-2).msg.text.length > 20);
await say(RAHUL, 'who won the cricket world cup?');
assert.match(out(RAHUL).at(-2).msg.text, /I'm here to help with/);
ok('tracking, service Q&A from knowledge base, off-domain declined');

// 3b. Service explanations and objections (knowledge base)
const said = (p, re) => out(p).slice(-4).some((h) => re.test(h.msg.text || ''));
await say(RAHUL, 'what is RSA');
assert.ok(said(RAHUL, /Roadside Assistance/));
await say(RAHUL, 'battery change kaise hota hai');
assert.ok(said(RAHUL, /Battery replacement/));
await say(RAHUL, 'kitna paisa lagega');
assert.ok(said(RAHUL, /free of charge/));
await say(RAHUL, 'my car battery is dead'); // own problem → registration, not Q&A
assert.notEqual(sess(RAHUL).stage, 'idle');
await probe(RAHUL);
assert.equal(sess(RAHUL).stage, 'await_location');
await say(RAHUL, 'why do you need my location?');
assert.ok(said(RAHUL, /reaches you precisely/));
assert.equal(sess(RAHUL).stage, 'await_location', 'objection answered, then the request continues');
assert.equal(last(RAHUL).type, 'location_request');
const { resetFlow: reset3b } = await import('../src/bot/sessions.js');
reset3b(sess(RAHUL));
ok('explains RSA / battery change / charges; objection mid-request answered and the request resumes');

// 4. Different WhatsApp number → registered number + SMS OTP → vehicle choice
await tap(NEW, 'MENU_REGISTER');
await tap(NEW, 'LANG:en', 'English');
assert.equal(sess(NEW).stage, 'await_registered_phone');
await say(NEW, '9123456780');
assert.equal(sms.length, 1);
await say(NEW, '000000');
await say(NEW, sms[0].text.match(/\d{6}/)[0]);
assert.equal(sess(NEW).verified, true);
assert.equal(last(NEW).type, 'list');
await tap(NEW, 'VEH:HR26CD5678');
await say(NEW, 'battery dead, car not starting at all');
await probe(NEW);
await say(NEW, 'Sector 29, near Leisure Valley, Gurgaon');
// NS tree: lights bright, engine turns slowly -> O-NS-BATW (weak battery -> jump start).
await probe(NEW, { 'NS-01': 'NS-01-A1', 'NS-03': 'NS-03-A3' });
assert.equal(sess(NEW).stage, 'await_confirm');
await tap(NEW, 'CONFIRM_YES');
assert.equal(cases[1].customer.id, 'C2');
assert.equal(cases[1].customer.whatsapp, NEW);
ok('OTP via SMS gateway for a different number; typed address; second case created');

// 5. Expired plan → live chat hand-off with AI summary; agent join / reply / release
await say(AMIT, 'my car broke down');
await tap(AMIT, 'LANG:en', 'English');
assert.equal(sess(AMIT).mode, 'agent');
const ho = liveChat.find((e) => e.event === 'handoff.created' && e.phone === AMIT);
assert.match(ho.reason, /expired/);
assert.ok(ho.summary && ho.transcript);
await say(AMIT, 'hello? anyone there');
assert.ok(liveChat.some((e) => e.event === 'customer.message' && e.message.text === 'hello? anyone there'));
await call('POST', '/api/agent/join', { phone: AMIT, agentName: 'Neha' });
await call('POST', '/api/agent/messages', { phone: AMIT, text: 'Hi Amit, I can help you renew.', agentName: 'Neha' });
assert.equal(out(AMIT).at(-1).sender, 'agent');
const assist = await (await call('GET', `/api/agent/assist/${AMIT}`)).json();
assert.ok(assist.summary && assist.suggestedReply);
await call('POST', '/api/agent/release', { phone: AMIT, returnToBot: true });
assert.equal(sess(AMIT).mode, 'bot');
ok('expired plan → live chat hand-off (+AI summary) → agent reply → back to bot');

// 6. Hindi
const PRIYA = '9811122233';
await say(PRIYA, 'Hi');
assert.equal(last(PRIYA).type, 'buttons');
await tap(PRIYA, 'LANG:hi', 'हिंदी');
assert.equal(sess(PRIYA).lang, 'hi');
assert.match(last(PRIYA).text, /[\u0900-\u097F]/);
await say(PRIYA, 'my tyre is flat'); // English text must NOT switch the language back
assert.equal(sess(PRIYA).lang, 'hi');
assert.match(last(PRIYA).text, /[\u0900-\u097F]/);
await say(PRIYA, 'speak in English');
assert.equal(sess(PRIYA).lang, 'en');
await say(PRIYA, 'hindi me baat karo');
assert.equal(sess(PRIYA).lang, 'hi');
assert.ok(out(PRIYA).slice(-4).some((h) => /\*हिंदी\*/.test(h.msg.text || '')));
ok('language chosen once and kept; "hindi me baat karo" / "speak in English" switch it');

// 6b. A symptom answer containing "stop" must not cancel; a typed cancel is confirmed first
const { resetFlow } = await import('../src/bot/sessions.js');
resetFlow(sess(RAHUL));
await say(RAHUL, 'my car broke down on the highway');
assert.equal(pending(RAHUL), 'U-01');
await tap(RAHUL, 'PB:U-01:U-01-A1');
assert.ok(pending(RAHUL), 'a playbook question is pending');
await say(RAHUL, 'Stopped suddenly');
assert.notEqual(sess(RAHUL).stage, 'idle', 'answer "Stopped suddenly" must not cancel the request');
assert.ok(!out(RAHUL).slice(-6).some((h) => /cancelled that/.test(h.msg.text || '')));
const stageBefore = sess(RAHUL).stage;
await say(RAHUL, 'cancel');
assert.deepEqual(last(RAHUL).buttons.map((b) => b.id), ['CANCEL_YES', 'CANCEL_NO']);
await tap(RAHUL, 'CANCEL_NO');
assert.equal(sess(RAHUL).stage, stageBefore);
await say(RAHUL, 'cancel my request');
await tap(RAHUL, 'CANCEL_YES');
assert.equal(sess(RAHUL).stage, 'idle');
await say(RAHUL, 'Case register karo radd kyun kiya');
assert.equal(sess(RAHUL).stage, 'await_problem');
ok('"Stopped suddenly" kept as an answer; cancel needs confirmation; "register karo" restarts registration');

// 6c. Replay of a real chat: "vehicle is not moving" → Breakdown; typed "no" answers; "ok" confirms
resetFlow(sess(RAHUL));
const casesBefore = cases.length;
await say(RAHUL, 'VEhicle is not moving');
assert.equal(pending(RAHUL), 'U-01');
// Typed answers are matched to the playbook options.
await say(RAHUL, 'yes everyone is fine');
assert.equal(probeLog(RAHUL).at(-1).a, 'U-01-A1');
await say(RAHUL, 'on a city road, on the side');
assert.equal(probeLog(RAHUL).at(-1).a, 'U-02-A2');
await say(RAHUL, 'manual');
assert.equal(sess(RAHUL).stage, 'await_location');
await say(RAHUL, { type: 'location', location: { lat: 28.45, lng: 77.07, address: 'Sector 44, Gurgaon' } });
await say(RAHUL, 'yes I will stay with the car');
// "not moving" is ambiguous (C06 vs C11) → the playbook asks U-09 in the customer's words.
assert.equal(pending(RAHUL), 'U-09');
await tap(RAHUL, 'PB:U-09:U-09-A11');
await probe(RAHUL, {}, { first: true });
assert.equal(sess(RAHUL).stage, 'await_confirm');
await say(RAHUL, 'ok');
assert.equal(cases.length, casesBefore + 1);
assert.equal(cases.at(-1).probe.complaint, 'C11');
ok('"vehicle is not moving" → typed playbook answers matched, U-09 asked for the ambiguous complaint; "ok" confirms');

// 6d. Typed replies and objections handled like a human agent would
resetFlow(sess(RAHUL));
const lastTexts = (n) => out(RAHUL).slice(-n).map((h) => h.msg.text || '').join(' || ');
const mark6d = out(RAHUL).length;
await say(RAHUL, 'my car broke down');
assert.equal(pending(RAHUL), 'U-01');
await say(RAHUL, 'we are on the highway, please hurry');
assert.match(lastTexts(4), /crash barrier/, 'highway → playbook SAF-09 advice first');
assert.equal(pending(RAHUL), 'U-01', 'highway alone does not answer "is everyone safe?"');
assert.doesNotMatch(last(RAHUL).text, /couldn't quite follow/, 'after the empathy line the question is re-asked plainly');
await say(RAHUL, 'yes we are safe on the side now');
assert.equal(probeLog(RAHUL).at(-1).a, 'U-01-A1');
assert.ok(probeLog(RAHUL).some((x) => x.q === 'U-02' && x.a === 'U-02-A3'), 'highway mentioned earlier answers U-02');
assert.equal(pending(RAHUL), 'U-05B', 'U-02 not asked again');
assert.equal(out(RAHUL).slice(mark6d).filter((h) => /crash barrier/.test(h.msg.text || '')).length, 1, 'SAF-09 said once');
await say(RAHUL, 'who won the cricket match yesterday');
assert.match(last(RAHUL).text, /^I'm sorry, I couldn't quite follow that\./);
assert.equal(pending(RAHUL), 'U-05B');
await say(RAHUL, 'automatic');
assert.equal(sess(RAHUL).stage, 'await_location');
await say(RAHUL, 'sent'); // the location never arrived — "sent" must not become the address
assert.equal(sess(RAHUL).draft.location, null);
assert.equal(last(RAHUL).type, 'location_request');
assert.match(last(RAHUL).text, /haven't received your location/);
resetFlow(sess(RAHUL));
ok('typed replies understood + thanked; highway safety tip; unclear reply re-asked naturally');

// 6e. Call-script scenarios ("Voice Bot with script and 40 scenarios"), adapted to chat
const fresh = () => {
  const x = sess(RAHUL);
  resetFlow(x);
  Object.assign(x, { mode: 'bot', handoff: null, angerCount: 0, abuseCount: 0 });
};
const recent = (n = 4) => out(RAHUL).slice(-n).map((h) => h.msg.text || '').join(' || ');
const handedOver = (reasonRe) => sess(RAHUL).mode === 'agent' && reasonRe.test(sess(RAHUL).handoff.reason);

fresh(); // A3 safety interrupt
await say(RAHUL, 'we had an accident, my wife is hurt');
assert.match(recent(), /call \*112\* immediately/);
assert.ok(handedOver(/Safety interrupt/));
assert.ok(liveChat.at(-1).priority, 'safety hand-over is priority');
fresh(); // accident, nobody hurt → relief line, flow continues
await say(RAHUL, 'small accident near the toll, car damaged');
assert.equal(pending(RAHUL), 'U-01', 'accident: safety question first');
await tap(RAHUL, 'PB:U-01:U-01-A1');
assert.equal(sess(RAHUL).mode, 'bot');
assert.ok(probeLog(RAHUL).length >= 1);
fresh(); // U-02 highway → SAF-09 hazard lights + triangle before the next question
await say(RAHUL, 'my car broke down');
await tap(RAHUL, 'PB:U-01:U-01-A1');
await tap(RAHUL, 'PB:U-02:U-02-A3');
assert.match(recent(), /Hazard lights/i);
assert.match(recent(), /triangle/i);
assert.match(recent(), /1033/);
fresh(); // U-02 live lane → SAF-10, flood → SAF-13, alone at night → SAF-16
await say(RAHUL, 'my car broke down');
await tap(RAHUL, 'PB:U-01:U-01-A1');
await tap(RAHUL, 'PB:U-02:U-02-A6');
assert.match(recent(), /lit place|locked vehicle/i);
ok('script A3 safety interrupt (112 + priority hand-over); accident asks U-01 first; SAF-09 / SAF-16 advice from U-02');

fresh(); // Scenario 11: anger → L-A-S-T once, rising again → senior colleague
await say(RAHUL, 'my car broke down');
await say(RAHUL, 'this is pathetic, worst service');
assert.match(recent(), /really sorry about this/);
assert.equal(sess(RAHUL).mode, 'bot');
await say(RAHUL, 'useless, worst service ever');
assert.ok(handedOver(/L-A-S-T/));
fresh(); // Scenario 12: abuse — ignore, boundary, hand over
await say(RAHUL, 'gaadi start nahi ho rahi saale');
assert.doesNotMatch(recent(), /respectfully/);
assert.equal(sess(RAHUL).draft.categoryCode !== null, true, '1st abuse: the problem is still handled');
await say(RAHUL, 'jaldi bolo saale');
assert.match(recent(), /speak respectfully/);
await say(RAHUL, 'saale kuch nahi hota tumse');
assert.ok(handedOver(/Abusive/));
ok('scenario 11 anger: L-A-S-T then senior colleague; scenario 12 abuse: ignore → boundary → hand-over');

for (const [msg, re, reason] of [
  ['I will post this on twitter and go to consumer court', /every right to share your experience/, /legal action/],
  ['I want compensation for this delay', /not authorised to decide on compensation/, /compensation/],
  ['the mechanic is asking for extra 500 rs', /don't make any extra payment/, /extra money/],
  ['the technician is drunk and misbehaving, I feel unsafe', /call \*112\* right now/, /unsafe with the service partner/],
  ['mujhe chakkar aa raha hai, bahut garmi hai', /call \*112\* now/, /unwell/],
  ['எனக்கு உதவி வேண்டும்', /English or Hindi/, /does not support/],
]) {
  fresh();
  await say(RAHUL, msg);
  assert.match(recent(), re, msg);
  assert.ok(handedOver(reason), `${msg} → hand-over`);
}
ok('scenarios 13/34/8/18/19/23: threat, compensation, extra money, unsafe partner, unwell, unsupported language → senior colleague');

fresh(); // Scenario 27: honest about being a virtual assistant; the conversation continues
await say(RAHUL, 'wait, are you a robot?');
assert.match(recent(), /virtual assistant/);
await say(RAHUL, 'is this chat recorded?');
assert.match(recent(), /stored for quality/);
assert.equal(sess(RAHUL).mode, 'bot');
fresh(); // Scenario 30: minimum-details path — only "can it move?" then the location
await say(RAHUL, 'itne sawaal mat poochho, bas kisi ko bhejo');
assert.match(recent(), /quick questions|छोटे सवाल/);
assert.ok(pending(RAHUL), 'still the playbook questions that decide what is sent');
fresh(); // Scenario 36: typing while driving
await say(RAHUL, 'main abhi gaadi chala raha hoon, awaaz aa rahi hai');
assert.match(recent(), /stop the vehicle at a safe spot/);
fresh(); // Scenario 31 + 39: guaranteed time, insurance claim
await say(RAHUL, 'promise me your mechanic will be here in 15 minutes');
assert.match(recent(), /honest/);
await say(RAHUL, 'insurance claim kaise karte hain?');
assert.match(recent(), /insurance company/);
fresh(); // two failed attempts at the same step → senior colleague
await say(RAHUL, 'my car broke down');
assert.equal(pending(RAHUL), 'U-01');
await say(RAHUL, 'banana');
assert.match(last(RAHUL).text, /couldn't quite follow/);
await say(RAHUL, 'purple');
assert.ok(handedOver(/twice/));
fresh();
ok('scenarios 27/30/36/31/39 + two misses: honest bot, minimum path, stop driving, no guarantees, redirect, hand-over');

// 6b. Playbook tyre trees: a two-wheeler is never asked about a stepney and a puncture is fixed on the spot.
{
  const { tyreOutcome, vehicleClassOf } = await import('../src/data/catalogue.js');
  const RAVI = '9000077777';
  await say(RAVI, 'scooty ka pichla tyre puncture ho gaya');
  await tap(RAVI, 'LANG:en', 'English');
  assert.equal(sess(RAVI).vehicleCls, '2w');
  assert.equal(sess(RAVI).draft.answers.tyre_condition, 'puncture');
  const asked = await probe(RAVI, { 'U-02': 'U-02-A2' }, { first: true });
  assert.equal(last(RAVI).type, 'location_request');
  await say(RAVI, { type: 'location', location: { lat: 28.61, lng: 77.2, address: 'Connaught Place, New Delhi' } });
  asked.push(...(await probe(RAVI, { 'TY-2-01': 'TY-2-01-A1', 'TY-2-02': 'TY-2-02-A1' })));
  assert.ok(asked.includes('TY-2-01') && asked.includes('TY-2-02'), 'two-wheeler tyre tree TY-2');
  assert.ok(!asked.includes('U-05B'), 'no manual/automatic question on a two-wheeler');
  assert.ok(!out(RAVI).some((h) => /stepney|spare/i.test(h.msg.text || '')), 'never asks a two-wheeler about a stepney');
  assert.equal(sess(RAVI).stage, 'await_confirm');
  assert.match(last(RAVI).text, /puncture/i);
  await tap(RAVI, 'CONFIRM_YES');
  const c = cases.at(-1);
  assert.equal(c.vehicle.registration, 'DL3SBX4321');
  assert.equal(c.service.code, 'FLAT_TYRE');
  assert.equal(c.probe.complaint, 'C03');
  assert.ok(c.answers['TY-2-02']);

  // "Phone guidance, then RSR check": stuck scooter → push-out guidance first; it did not help → the playbook's
  // other service (winch) is sent.
  await tap(RAVI, 'MENU_REGISTER');
  await say(RAVI, 'scooty keechad me phas gayi hai');
  const stuck = { 'U-09': 'U-09-A11', 'ST-01': 'ST-01-A1', 'ST-02': 'ST-02-A1', FIX: 'FIX-A2' };
  const askedStuck = await probe(RAVI, stuck, { first: true });
  if (last(RAVI).type === 'location_request') {
    await say(RAVI, { type: 'location', location: { lat: 28.61, lng: 77.2, address: 'Connaught Place, New Delhi' } });
    askedStuck.push(...(await probe(RAVI, stuck, { first: true })));
  }
  assert.ok(askedStuck.includes('FIX'), 'asked whether the guidance worked');
  assert.ok(out(RAVI).some((h) => /push the vehicle out/.test(h.msg.text || '')), 'push-out guidance given first');
  assert.equal(sess(RAVI).stage, 'await_confirm');
  assert.match(last(RAVI).text, /Winching/i);
  await tap(RAVI, 'CONFIRM_YES');
  assert.equal(cases.at(-1).service.code, 'BREAKDOWN');
  assert.ok(cases.at(-1).probe.answers.some((x) => x.q === 'FIX' && x.a === 'FIX-A2'));
  ok('stuck scooter: push-out guidance, "did that help?", not solved → winch (phone guidance then the other service)');

  // The outcome table itself (TY-2 / TY-3 / TY-4).
  assert.equal(vehicleClassOf({ makeModel: 'TVS Jupiter' }), '2w');
  assert.equal(vehicleClassOf({ makeModel: 'Bajaj RE Compact' }), '3w');
  assert.equal(vehicleClassOf({ makeModel: 'Maruti Swift' }), '4w');
  assert.equal(tyreOutcome('2w', { tyre_type: 'tube' }).tow, false);
  assert.equal(tyreOutcome('2w', { tyre_type: 'not_sure', tyre_condition: 'puncture' }).tow, false);
  assert.equal(tyreOutcome('2w', { tyre_type: 'tubeless', tyre_condition: 'cut_burst' }).tow, true);
  assert.equal(tyreOutcome('2w', { tyre_type: 'tubeless', tyre_condition: 'rim_bent' }).wheelsRoll, false);
  assert.equal(tyreOutcome('4w', { tyre_condition: 'puncture', spare_available: 'no', tyre_type: 'tubeless' }).tow, false);
  assert.equal(tyreOutcome('4w', { tyre_condition: 'puncture', spare_available: 'no', tyre_type: 'tube' }).tow, true);
  assert.equal(tyreOutcome('4w', { tyre_condition: 'cut_burst', spare_available: 'no_tools' }).tow, false);
  assert.equal(tyreOutcome('4w', { tyre_condition: 'rim_bent', spare_available: 'no' }).tow, true);
  assert.equal(tyreOutcome('3w', { spare_available: 'yes' }).en, 'Spare wheel change on the spot');
  assert.equal(tyreOutcome('3w', { spare_available: 'no', tyre_condition: 'puncture', tyre_type: 'not_sure' }).tow, false);
  ok('two-wheeler flat tyre: no stepney question, tubeless puncture repaired on the spot (playbook R-TY)');
}

// 7. Tata Tele webhook end to end (Meta-style envelope) + de-duplication
const hook = (body) => fetch(`${apiBase}/webhooks/tatatele`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const envelope = { entry: [{ changes: [{ value: { contacts: [{ wa_id: '919876543210', profile: { name: 'Rahul' } }], messages: [{ from: '919876543210', id: 'wamid.X', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'MENU_TRACK', title: 'Track' } } }] } }] }] };
// History is capped, so count replies after the last known message instead of comparing lengths.
const mark = out(RAHUL).at(-1);
const newReplies = () => out(RAHUL).length - 1 - out(RAHUL).lastIndexOf(mark);
await hook(envelope);
await hook(envelope);
for (let i = 0; i < 40 && newReplies() < 1; i++) await new Promise((r) => setTimeout(r, 50));
await new Promise((r) => setTimeout(r, 200)); // a duplicate would have replied by now
assert.equal(newReplies(), 1);
ok('Tata Tele webhook parsed; duplicate delivery ignored');

process.stdout.write(`\nAll flows passed ✅\n\n`);
process.exit(0);
