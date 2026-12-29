// Automation journey: ETA promise, breach → reassignment → escalation, safety, CSAT, context, tokens, events.
// Runs on an in-memory database only (never Neon).
process.env.DATABASE_URL = '';
process.env.PGLITE_DIR = 'memory://';
process.env.ROUTING = 'off';
process.env.GEOCODER = 'off';
process.env.BOT_URL = '';
process.env.EVENT_WEBHOOK_URLS = '';
process.env.AUTO_SEED = 'false';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

let db, journey, cases, bus, config, voice;
let customerId, vehicleId;

before(async () => {
  ({ config } = await import('../src/config.js'));
  assert.equal(config.databaseUrl, '', 'refusing to run against a real database');
  const dbm = await import('../src/db/index.js');
  await dbm.getDb();
  db = dbm.db;
  await (await import('../src/db/migrate.js')).migrate();
  await (await import('../src/db/seed.js')).seedIfEmpty();
  journey = await import('../src/services/journeyService.js');
  cases = await import('../src/services/caseService.js');
  bus = await import('../src/services/eventBus.js');
  voice = await import('../src/services/voiceService.js');
  journey.wireJourney();
  const cu = await db.one(`SELECT id FROM customers WHERE mobile = '9999999999'`);
  customerId = cu.id;
  const v = await db.one(`SELECT v.id FROM vehicles v JOIN plans p ON p.id = v.current_plan_id WHERE v.customer_id = $1 AND p.end_date > now() LIMIT 1`, [customerId]);
  vehicleId = v.id;
});

after(async () => {
  const { stopEngine } = await import('../src/services/dispatchEngine.js');
  await stopEngine();
});

async function newCase(extra = {}) {
  // Close any open case on the vehicle first (one open case per vehicle).
  await db.query(`UPDATE cases SET status = 'cancelled' WHERE vehicle_id = $1 AND status NOT IN ('completed','cancelled')`, [vehicleId]);
  const c = await cases.createCase(customerId, { vehicleId, issue: 'tyre', loc: { line1: 'Sohna Road, Gurugram', lat: 28.42, lng: 77.04 }, ...extra }, { source: 'voice', actor: 'test' });
  return c.id;
}

test('case creation promises system ETA + buffer, once', async () => {
  const id = await newCase();
  const p = await journey.promiseEta(id);
  assert.ok(p.promisedEtaMin >= p.baseEtaMin + config.journey.bufferOnSpotMin - 0);
  assert.equal(p.promisedEtaMin, p.baseEtaMin + config.journey.bufferOnSpotMin);
  const again = await journey.promiseEta(id);
  assert.equal(again.promisedEtaMin, p.promisedEtaMin, 'idempotent');
  const ev = await db.one(`SELECT count(*)::int AS n FROM case_events WHERE case_id = $1 AND type = 'eta.promised'`, [id]);
  assert.equal(ev.n, 1);
});

test('breach #1 → reassignment + new promise; breach #2 → human with summary + task', async () => {
  const id = await newCase();
  await journey.promiseEta(id);
  await db.query(`UPDATE cases SET promised_by = now() - interval '1 minute' WHERE id = $1`, [id]);
  await journey.sweepJourney();
  let c = await db.one('SELECT * FROM cases WHERE id = $1', [id]);
  assert.equal(c.breach_count, 1);
  assert.equal(c.owner, 'bot');
  assert.ok(c.promised_by && new Date(c.promised_by) > new Date(), 'new promise set');
  const types = (await db.many('SELECT type FROM case_events WHERE case_id = $1', [id])).map((r) => r.type);
  assert.ok(types.includes('eta.breached') && types.includes('case.reassigned'));

  await db.query(`UPDATE cases SET promised_by = now() - interval '1 minute' WHERE id = $1`, [id]);
  await journey.sweepJourney();
  c = await db.one('SELECT * FROM cases WHERE id = $1', [id]);
  assert.equal(c.breach_count, 2);
  assert.equal(c.owner, 'human');
  assert.ok(c.escalated_at);
  assert.equal(c.ai_summary?.trigger, 'eta_breach_2');
  assert.match(c.ai_summary.text, /Escalated: Second ETA breach/);
  const task = await db.one(`SELECT * FROM case_tasks WHERE case_id = $1 AND kind = 'escalation'`, [id]);
  assert.equal(task.trigger, 'eta_breach_2');

  // Human-owned cases are left alone by the breach rule.
  await db.query(`UPDATE cases SET promised_by = now() - interval '1 minute' WHERE id = $1`, [id]);
  await journey.sweepJourney();
  assert.equal((await db.one('SELECT breach_count FROM cases WHERE id = $1', [id])).breach_count, 2);
});

test('second post-acceptance reassignment escalates', async () => {
  const id = await newCase();
  await journey.promiseEta(id);
  await db.query(`UPDATE cases SET reassign_count = 2 WHERE id = $1`, [id]);
  await journey.sweepJourney();
  const c = await db.one('SELECT owner, escalation_reason FROM cases WHERE id = $1', [id]);
  assert.equal(c.owner, 'human');
  assert.match(c.escalation_reason, /reassigned 2 times/);
});

test('cases created before the journey are never touched', async () => {
  const id = await newCase();
  await journey.promiseEta(id); // let the case.created listener's promise land first
  // no promise, old-style case with churn
  await db.query(`UPDATE cases SET base_eta_min = NULL, promised_by = NULL, reassign_count = 3 WHERE id = $1`, [id]);
  await journey.sweepJourney();
  assert.equal((await db.one('SELECT owner FROM cases WHERE id = $1', [id])).owner, 'bot');
});

test('safety flag alerts a human in parallel; the bot keeps the case', async () => {
  const id = await newCase();
  await journey.flagSafety(id, { reason: 'Highway shoulder at night' });
  const c = await db.one('SELECT owner, safety FROM cases WHERE id = $1', [id]);
  assert.equal(c.safety, true);
  assert.equal(c.owner, 'bot');
  const t = await db.one(`SELECT priority, kind FROM case_tasks WHERE case_id = $1`, [id]);
  assert.deepEqual(t, { priority: true, kind: 'safety' });
});

test('low CSAT opens a follow-up; good CSAT does not', async () => {
  const id = await newCase();
  await db.query(`UPDATE cases SET status = 'completed', completed_at = now() WHERE id = $1`, [id]);
  assert.deepEqual(await journey.recordCsat(id, { rating: 5 }), { followUp: false });
  assert.deepEqual(await journey.recordCsat(id, { rating: 2, comment: 'Partner was rude' }), { followUp: true });
  const t = await db.one(`SELECT kind, reason FROM case_tasks WHERE case_id = $1 AND kind = 'low_csat'`, [id]);
  assert.match(t.reason, /2★ — “Partner was rude”/);
});

test('repeat-caller context: open case state + opening line in both languages', async () => {
  const id = await newCase();
  await journey.promiseEta(id);
  const ctx = await journey.contextForPhone('+91 99999 99999');
  assert.equal(ctx.known, true);
  assert.equal(ctx.openCases[0].caseId, id);
  assert.match(ctx.opening.en, new RegExp(`Ankit, your request ending ${id.slice(-4)} is being worked on`));
  assert.ok(!ctx.opening.en.includes(id) && !ctx.opening.hi.includes(id), 'never the full request id (it is read out as "SRNone…")');
  assert.match(ctx.opening.hi, /Ankit जी/);
  assert.ok(ctx.openCases[0].trackingUrl.includes('/t/'));
});

test('tracking tokens are tamper-proof', () => {
  const tok = journey.trackToken('SRN091220260001');
  assert.equal(journey.caseIdFromTrackToken(tok), 'SRN091220260001');
  const forged = `${Buffer.from('SRN091220260002').toString('base64url')}.${tok.split('.')[1]}`;
  assert.equal(journey.caseIdFromTrackToken(forged), null);
  assert.equal(journey.caseIdFromTrackToken('garbage'), null);
});

test('audit rows map to the published journey events', () => {
  const m = (type, detail = '') => bus.journeyNamesFor({ type, detail });
  assert.deepEqual(m('case.offered'), ['vendor.offered']);
  assert.deepEqual(m('assignment.expired'), ['vendor.declined']);
  assert.deepEqual(m('status.updated', 'Reached incident location · customer app: “Reached your location”'), ['case.state_changed', 'vendor.arrived']);
  assert.deepEqual(m('status.updated', 'Case completed · customer app: “Case completed”'), ['case.state_changed', 'case.closed']);
  assert.deepEqual(m('eta.breached'), ['eta.breached']);
  assert.deepEqual(m('crm.note'), []);
});

test('webhook signatures (ours and ElevenLabs-style) verify and reject tampering', () => {
  const body = Buffer.from('{"type":"post_call_transcription"}');
  const t = Math.floor(Date.now() / 1000);
  const crypto = require_crypto();
  const v0 = crypto.createHmac('sha256', 'sek').update(`${t}.${body}`).digest('hex');
  assert.equal(voice.verifySignature(`t=${t},v0=${v0}`, body, 'sek'), true);
  assert.equal(voice.verifySignature(`t=${t},v0=${v0}`, Buffer.from('{"x":1}'), 'sek'), false);
  assert.equal(voice.verifySignature(`t=${t - 4000},v0=${v0}`, body, 'sek'), false, 'stale timestamp');
  assert.match(bus.sign('{}', 'sek', t), new RegExp(`^t=${t},v1=[0-9a-f]{64}$`));
});

test('voice: verification fails twice → escalation task with the phone number', async () => {
  const p = { caller_id: '9000000001', conversation_id: 'test-conv-verify' };
  assert.equal((await voice.runTool('verify_policy', p)).escalate, undefined);
  const r = await voice.runTool('verify_policy', p);
  assert.equal(r.escalate, true);
  const t = await db.one(`SELECT trigger, phone FROM case_tasks WHERE phone = '9000000001'`);
  assert.deepEqual(t, { trigger: 'verification_failed', phone: '9000000001' });
});

test('voice: link location → read-back → case, no ETA promised at registration (idempotent per call)', async () => {
  await db.query(`UPDATE cases SET status = 'cancelled' WHERE vehicle_id = $1 AND status NOT IN ('completed','cancelled')`, [vehicleId]);
  const conv = 'test-conv-create';
  assert.equal((await voice.runTool('verify_policy', { caller_id: '9999999999', conversation_id: conv })).match, true);
  const lr = await voice.runTool('send_location_request', { caller_id: '9999999999', conversation_id: conv });
  assert.ok(lr.token);
  assert.equal((await voice.runTool('check_location', { conversation_id: conv })).status, 'sent');
  await journey.receiveLocation(lr.token, { lat: 28.42, lng: 77.04 });
  const chk = await voice.runTool('check_location', { conversation_id: conv });
  assert.equal(chk.status, 'received');
  assert.equal((await voice.runTool('confirm_location', { conversation_id: conv, correct: true })).ok, true);
  const veh = await db.one('SELECT reg FROM vehicles WHERE id = $1', [vehicleId]);
  const args = { caller_id: '9999999999', conversation_id: conv, vehicle_registration: veh.reg, service: 'BATTERY', summary: 'Car will not start', movable: 'no', safe: 'no', language: 'hi' };
  const r = await voice.runTool('create_case', args);
  assert.equal(r.created, true, JSON.stringify(r));
  assert.equal(r.eta_minutes, null, 'vendor-led ETA: no arrival time at registration');
  assert.match(r.say_hint, /call them back/);
  assert.match(r.say_hint, /Do NOT give an arrival time/);
  const again = await voice.runTool('create_case', args);
  assert.equal(again.case_id, r.case_id, 'same call → same case');
  const c = await db.one('SELECT source, whatsapp, language, safety, intake FROM cases WHERE id = $1', [r.case_id]);
  assert.equal(c.source, 'voice');
  assert.equal(c.whatsapp, '9999999999');
  assert.equal(c.language, 'hi');
  assert.equal(c.safety, true, 'not safe → Priority: Safety');
  assert.equal(c.intake.channel, 'voice');
});

test('voice: dropped call before case creation is flagged; goodbye is not', async () => {
  const mk = (conv, lastUser, extra = {}) => ({
    type: 'post_call_transcription',
    data: {
      conversation_id: conv,
      transcript: [{ role: 'agent', message: 'Namaste' }, { role: 'user', message: lastUser }],
      metadata: { call_duration_secs: 40, termination_reason: 'Client disconnected' },
      conversation_initiation_client_data: { dynamic_variables: { system__caller_id: '+919811100001', call_purpose: 'inbound' } },
      ...extra,
    },
  });
  assert.equal((await voice.onPostCall(mk('drop-1', 'meri gaadi'))).dropped, true);
  assert.equal((await voice.onPostCall(mk('drop-2', 'theek hai, thank you'))).dropped, false);
  const row = await db.one(`SELECT drop_flag, channel FROM interactions WHERE ext_id = 'el:drop-1'`);
  assert.deepEqual(row, { drop_flag: true, channel: 'voice' });
});

test('KPIs compute on an in-memory dataset', async () => {
  const k = await journey.kpis({ days: 7 });
  assert.ok(k.calls >= 2);
  assert.ok(k.callDropRate > 0);
  assert.ok(Array.isArray(k.escalationsByTrigger));
});

import { createRequire } from 'node:module';
function require_crypto() {
  return createRequire(import.meta.url)('node:crypto');
}

test('web voice calls: signed session key binds tools to the logged-in customer', async () => {
  const key = voice.signSession({ k: 'c', phone: '9999999999', cid: Number(customerId) });
  assert.deepEqual({ ...voice.readSession(key), exp: 0 }, { k: 'c', phone: '9999999999', cid: Number(customerId), exp: 0 });
  // Tampering with the payload (another customer's number) breaks the signature.
  const [body, sig] = key.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), phone: '8888888888' })).toString('base64url');
  assert.equal(voice.readSession(`${forged}.${sig}`), null);
  assert.equal(voice.readSession('garbage'), null);

  // The browser can't pick the caller: registered_mobile is ignored for a web customer session.
  const ok = await voice.runTool('verify_policy', { session_key: key, conversation_id: 'conv_web_1', registered_mobile: '8888888888' });
  assert.equal(ok.match, true);
  assert.equal(ok.last4, '9999');
  const bad = await voice.runTool('get_context', { session_key: `${forged}.${sig}`, conversation_id: 'conv_web_2' });
  assert.equal(bad.error, 'session');

  // Vendor decisions need a vendor session (no telephony configured).
  const noSess = await voice.runTool('vendor_decision', { assignment_id: '1', accept: true, conversation_id: 'conv_web_3' });
  assert.equal(noSess.error, 'session');
  assert.equal(voice.webCallsReady('customer'), false); // no ElevenLabs key in tests
});

test('vendor answers an offer by voice: window extended, session bound to the assignment', async () => {
  const id = await newCase();
  await db.query(`UPDATE assignments SET status = 'revoked', ended_at = now() WHERE case_id = $1 AND status IN ('offered','accepted')`, [id]);
  const a = await db.one(
    `INSERT INTO assignments (case_id, vendor_id, status, accept_deadline, distance_km, payout, source) VALUES ($1, 'VND-1042', 'offered', now() + interval '10 seconds', 3.2, 1460, 'crm') RETURNING id`,
    [id],
  );
  const v = config.voice;
  const saved = { apiKey: v.apiKey, vendorAgentId: v.vendorAgentId };
  const realFetch = globalThis.fetch;
  Object.assign(v, { apiKey: 'k_test', vendorAgentId: 'agent_v' });
  globalThis.fetch = async (url) => (String(url).includes('/v1/convai/conversation/token') ? new Response(JSON.stringify({ token: 'tok' }), { status: 200 }) : realFetch(url));
  try {
    const s = await voice.startVendorWebCall('VND-1042', id);
    assert.equal(s.conversationToken, 'tok');
    assert.ok(s.acceptDeadline - Date.now() > 80_000, 'accept window extended to ~90 s');
    // No acceptance countdown for now: the agent is not told about a decision window.
    assert.equal(s.dynamicVariables.accept_window_secs, config.engine.acceptTimer ? s.dynamicVariables.accept_window_secs : '');
    // The opening line carries the whole job — not just "Vehicle won't move".
    const fm = s.dynamicVariables.first_message;
    assert.match(fm, /^Namaste, Across Assist se \S+ bol rahi hoon\. Ye call quality aur gunvatta ke liye record ki ja rahi hai\. /, 'recording line right after the introduction');
    assert.match(fm, /naya .* case hai/);
    assert.match(fm, /Pickup /);
    assert.match(fm, /aapse three point two kilometre/);
    assert.match(fm, /Payout one thousand four hundred sixty rupees/);
    assert.doesNotMatch(fm, /Vehicle won't move/);
    assert.doesNotMatch(fm, /\b\d/, 'numbers are spoken in English words');
    // The agent gets the whole job, not just the headline.
    const d = s.dynamicVariables.case_details;
    for (const part of ['Problem', 'Vehicle:', 'Breakdown location: Sohna Road', 'Payout']) assert.ok(d.includes(part), `brief has ${part}`);
    assert.match(d, /Payout for this job: one thousand four hundred sixty rupees/, 'payout in English words, not "ek hazaar…"');
    assert.match(d, /Vehicle the partner should send: /, '"kaun si gaadi bhejni hai?" has an answer');
    assert.match(d, /three point two kilometre from the partner/);
    assert.ok(s.dynamicVariables.problem.length > 0);
    assert.ok(!/9999999999/.test(d), 'customer number is not shared before acceptance');
    assert.equal(voice.readSession(s.dynamicVariables.session_key).aid, a.id);
    // Another partner can't start a call on this offer.
    await assert.rejects(voice.startVendorWebCall('VND-2087', id), /no longer open/);
    // The agent's tool records the answer for exactly this partner + assignment.
    const r = await voice.runTool('vendor_decision', { session_key: s.dynamicVariables.session_key, conversation_id: 'conv_vendor_1', accept: false, reason: 'busy' });
    assert.equal(r.ok, true);
    assert.equal((await db.one('SELECT status FROM assignments WHERE id = $1', [a.id])).status, 'rejected');
  } finally {
    Object.assign(v, saved);
    globalThis.fetch = realFetch;
  }
});

test('interaction meta merges as an object even when a write has no meta', async () => {
  await journey.logInteraction({ extId: 'el:meta_test', phone: '9999999999', channel: 'voice', meta: { a: 1 } });
  await journey.logInteraction({ extId: 'el:meta_test', phone: '9999999999', channel: 'voice' });
  await journey.logInteraction({ extId: 'el:meta_test', phone: '9999999999', channel: 'voice', meta: { b: 2 } });
  const r = await db.one(`SELECT meta FROM interactions WHERE ext_id = 'el:meta_test'`);
  assert.deepEqual(r.meta, { a: 1, b: 2 });
});

/* ---------------- Vendor-led ETA journey ---------------- */
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await new Promise((r) => setTimeout(r, 25));
  }
};

async function offeredCase(vendorId = 'VND-1042') {
  const id = await newCase();
  await journey.promiseEta(id);
  await db.query(`UPDATE assignments SET status = 'revoked', ended_at = now() WHERE case_id = $1 AND status IN ('offered','accepted','active')`, [id]);
  await db.query(`UPDATE cases SET status = 'searching', vendor_id = NULL WHERE id = $1`, [id]);
  const a = await db.one(
    `INSERT INTO assignments (case_id, vendor_id, status, accept_deadline, distance_km, source) VALUES ($1, $2, 'offered', now() + interval '60 seconds', 3.2, 'crm') RETURNING id`,
    [id, vendorId],
  );
  return { id, aid: a.id };
}

async function withWebVoice(fn) {
  const v = config.voice;
  const saved = { apiKey: v.apiKey, agentId: v.agentId, vendorAgentId: v.vendorAgentId, phoneNumberId: v.phoneNumberId };
  const realFetch = globalThis.fetch;
  Object.assign(v, { apiKey: 'k_test', agentId: 'agent_c', vendorAgentId: 'agent_v', phoneNumberId: '' });
  globalThis.fetch = async (url, o) => (String(url).includes('/v1/convai/conversation/token') ? new Response(JSON.stringify({ token: 'tok' }), { status: 200 }) : realFetch(url, o));
  try {
    voice.wireVoice();
    return await fn();
  } finally {
    Object.assign(v, saved);
    globalThis.fetch = realFetch;
  }
}

const ringFor = (id, audience, purpose) =>
  until(() => db.one(`SELECT * FROM voice_rings WHERE case_id = $1 AND audience = $2 AND purpose = $3 AND status = 'ringing' ORDER BY id DESC LIMIT 1`, [id, audience, purpose]));

test('vendor-led ETA: partner ETA + 10 → customer call; ETA missed → partner check → revised ETA → customer call; 2nd miss → human', async () => {
  await withWebVoice(async () => {
    const { id } = await offeredCase();
    // Step 2 — the partner accepts with their own ETA.
    await cases.acceptCase('VND-1042', id, { etaMin: 20 });
    let c = await db.one('SELECT * FROM cases WHERE id = $1', [id]);
    assert.equal(c.vendor_eta_min, 20);
    assert.equal(c.promised_eta_min, 20 + config.journey.customerBufferMin, 'customer told vendor ETA + buffer');
    const promisedIn = (new Date(c.promised_by) - Date.now()) / 60000;
    assert.ok(promisedIn > 29 && promisedIn <= 30, 'promise clock restarts at acceptance');

    // Step 3 — the customer's chat app rings; answering opens with the partner + ETA.
    const cr = await ringFor(id, 'customer', 'status_update');
    assert.ok(cr, 'customer status call rings');
    assert.equal(String(cr.recipient), String(customerId));
    const cs = await voice.startCustomerWebCall(customerId, { ringId: cr.id });
    assert.equal(cs.dynamicVariables.call_purpose, 'status_update');
    assert.match(cs.dynamicVariables.first_message, /(twenty-nine|thirty) (मिनट|minutes)/);
    assert.match(cs.dynamicVariables.first_message, /(यह call quality और गुणवत्ता के लिए record की जा रही है।|This call is being recorded for quality purposes\.)/);
    assert.equal(voice.readSession(cs.dynamicVariables.session_key).cs, id);
    await assert.rejects(voice.startCustomerWebCall(customerId, { ringId: cr.id }), /call has ended/, 'a ring is answered once');

    // The partner's ETA passes without "Reached" → arrival-check call to the partner.
    await db.query(`UPDATE cases SET vendor_eta_by = now() - interval '1 minute' WHERE id = $1`, [id]);
    await journey.sweepJourney();
    const vr = await ringFor(id, 'vendor', 'eta_check');
    assert.ok(vr, 'partner arrival check rings');
    await assert.rejects(voice.startVendorWebCall('VND-2087', id, { ringId: vr.id }), /call has ended/, 'only the partner it rang');
    const vs = await voice.startVendorWebCall('VND-1042', id, { ringId: vr.id });
    assert.equal(vs.dynamicVariables.call_purpose, 'eta_check');
    assert.match(vs.dynamicVariables.first_message, /twenty minute/);
    assert.match(vs.dynamicVariables.first_message, /Ye call quality aur gunvatta ke liye record ki ja rahi hai\./);
    assert.match(vs.dynamicVariables.eta_info, /20 minutes/);

    // Partner gives a revised ETA → customer promise = revised + buffer, and the customer is rung again.
    const up = await voice.runTool('vendor_eta_update', { session_key: vs.dynamicVariables.session_key, conversation_id: 'conv_eta_1', status: 'on_the_way', eta_minutes: 8 });
    assert.equal(up.ok, true, JSON.stringify(up));
    c = await db.one('SELECT * FROM cases WHERE id = $1', [id]);
    assert.equal(c.vendor_eta_min, 8);
    assert.equal(c.promised_eta_min, 8 + config.journey.customerBufferMin);
    assert.equal(c.owner, 'bot');
    assert.equal(c.breach_count, 0, 'a revised ETA before the customer promise passes is not a breach');
    const cr2 = await ringFor(id, 'customer', 'eta_revised');
    assert.ok(cr2, 'customer gets the revised ETA by call');
    const cs2 = await voice.startCustomerWebCall(customerId, { ringId: cr2.id });
    assert.match(cs2.dynamicVariables.first_message, /(माफ़ कीजिए|sorry)/);
    assert.match(cs2.dynamicVariables.first_message, /(फिर से|again)/, 'a second call does not re-introduce itself');
    assert.match(cs2.dynamicVariables.first_message, /(record की जा रही है|being recorded)/, 'every call is recorded, so every call says so');
    assert.match(cs2.dynamicVariables.first_message, /(seventeen|eighteen) (मिनट|minutes)/);

    // Second miss → a senior colleague (no more automatic calls).
    await db.query(`UPDATE cases SET vendor_eta_by = now() - interval '1 minute' WHERE id = $1`, [id]);
    await journey.sweepJourney();
    c = await db.one('SELECT owner, ai_summary FROM cases WHERE id = $1', [id]);
    assert.equal(c.owner, 'human');
    assert.equal(c.ai_summary?.trigger, 'eta_breach_2');
    const types = (await db.many('SELECT type FROM case_events WHERE case_id = $1', [id])).map((r) => r.type);
    for (const t of ['eta.vendor', 'eta.vendor_missed']) assert.ok(types.includes(t), `audit has ${t}`);
  });
});

test('vendor-led ETA: voice accept needs an ETA; "cannot come" on the arrival check reassigns', async () => {
  await withWebVoice(async () => {
    const { id, aid } = await offeredCase();
    const s = await voice.startVendorWebCall('VND-1042', id);
    assert.match(s.dynamicVariables.first_message, /naya .* case hai/);
    const noEta = await voice.runTool('vendor_decision', { session_key: s.dynamicVariables.session_key, conversation_id: 'conv_v2', accept: true });
    assert.equal(noEta.ok, false);
    assert.equal(noEta.need, 'eta_minutes');
    assert.equal((await db.one('SELECT status FROM assignments WHERE id = $1', [aid])).status, 'offered', 'nothing recorded without an ETA');
    const ok = await voice.runTool('vendor_decision', { session_key: s.dynamicVariables.session_key, conversation_id: 'conv_v2', accept: true, eta_minutes: 25 });
    assert.equal(ok.accepted, true);
    assert.equal((await db.one('SELECT promised_eta_min FROM cases WHERE id = $1', [id])).promised_eta_min, 25 + config.journey.customerBufferMin);

    await db.query(`UPDATE cases SET vendor_eta_by = now() - interval '1 minute' WHERE id = $1`, [id]);
    await journey.sweepJourney();
    const vr = await ringFor(id, 'vendor', 'eta_check');
    const vs = await voice.startVendorWebCall('VND-1042', id, { ringId: vr.id });
    const r = await voice.runTool('vendor_eta_update', { session_key: vs.dynamicVariables.session_key, conversation_id: 'conv_v3', status: 'cannot_come', reason: 'vehicle broke down' });
    assert.equal(r.reassigned, true);
    assert.equal((await db.one('SELECT status, reason FROM assignments WHERE id = $1', [aid])).status, 'revoked');
    const c = await db.one('SELECT breach_count FROM cases WHERE id = $1', [id]);
    assert.equal(c.breach_count, 1);
  });
});

test('vendor-led ETA: tapping Accept without an ETA falls back to the drive estimate', async () => {
  const { id } = await offeredCase();
  await cases.acceptCase('VND-1042', id);
  const c = await db.one('SELECT vendor_eta_min, promised_eta_min FROM cases WHERE id = $1', [id]);
  assert.ok(c.vendor_eta_min > 0);
  assert.equal(c.promised_eta_min, c.vendor_eta_min + config.journey.customerBufferMin);
  const types = (await db.many('SELECT type FROM case_events WHERE case_id = $1', [id])).map((r) => r.type);
  assert.ok(types.includes('eta.vendor_estimated'));
});

test('status calls: call-booked cases ring once per status (on the way, arrived, done); chat-booked cases do not', async () => {
  await withWebVoice(async () => {
    const { loadCase } = await import('../src/services/broadcast.js');
    const { id } = await offeredCase();
    await cases.acceptCase('VND-1042', id, { etaMin: 15 });
    await db.query(`UPDATE cases SET status = 'dispatched', driver = '{"name":"Akash","phone":"9000000009"}'::jsonb, tow_vehicle = '{"plate":"HR26AB1234"}'::jsonb WHERE id = $1`, [id]);
    await voice.syncCaseToVoice(await loadCase(id));
    await voice.syncCaseToVoice(await loadCase(id)); // repeated broadcasts → still one call
    const n = await db.one(`SELECT count(*)::int AS n FROM voice_rings WHERE case_id = $1 AND purpose = 'on_the_way'`, [id]);
    assert.equal(n.n, 1, 'one on-the-way call');
    const otw = await ringFor(id, 'customer', 'on_the_way');
    const s1 = await voice.startCustomerWebCall(customerId, { ringId: otw.id });
    assert.match(s1.dynamicVariables.first_message, /Akash/);
    assert.match(s1.dynamicVariables.first_message, /H R two six A B one two three four/);
    // Guardrail: the agent gets the real facts, so "which vehicle?" is answered from the CRM, never guessed.
    const f1 = s1.dynamicVariables.case_facts;
    assert.match(f1, /Driver: Akash/);
    assert.match(f1, /Safety: .*NEVER ask whether they are safe/, 'safety is a fact on status calls, not a question');
    assert.match(f1, /Partner's vehicle: type not entered, number H R two six A B one two three four/);
    assert.doesNotMatch(f1, /9000000009/, 'driver phone is never handed to the agent');
    await db.query(`UPDATE cases SET tow_vehicle = '{"plate":"HR26AB1234","vtype":"4W FBT"}'::jsonb WHERE id = $1`, [id]);
    const st = await voice.runTool('get_case_status', { session_key: s1.dynamicVariables.session_key, conversation_id: 'conv_otw', case_id: id });
    assert.match(st.facts, /4-wheeler flatbed tow truck, number H R two six A B one two three four/);

    // A senior colleague took the case: the customer still gets the status calls.
    await db.query(`UPDATE cases SET status = 'reached', owner = 'human' WHERE id = $1`, [id]);
    await voice.syncCaseToVoice(await loadCase(id));
    const arr = await ringFor(id, 'customer', 'arrival_confirm');
    assert.ok(arr, 'arrival confirmation call rings');
    const s2 = await voice.startCustomerWebCall(customerId, { ringId: arr.id });
    assert.match(s2.dynamicVariables.first_message, /(मुलाक़ात हो गई|met them)/);
    const r = await voice.runTool('confirm_arrival', { session_key: s2.dynamicVariables.session_key, conversation_id: 'conv_arr', arrived: true });
    assert.equal(r.ok, true);
    assert.equal(r.partner_vehicle_number, 'H R two six A B one two three four', 'hint carries the real number');
    assert.match(r.say_hint, /Akash, vehicle number H R two six A B one two three four/);
    assert.equal((await db.one('SELECT arrival_confirmed FROM cases WHERE id = $1', [id])).arrival_confirmed, 'yes');

    await db.query(`UPDATE cases SET status = 'atdrop', drop_loc = '{"label":"Royal Enfield Service, Sector 14"}'::jsonb WHERE id = $1`, [id]);
    await voice.syncCaseToVoice(await loadCase(id));
    const dr = await ringFor(id, 'customer', 'drop_reached');
    assert.ok(dr, 'drop-location call rings');
    const sd = await voice.startCustomerWebCall(customerId, { ringId: dr.id });
    assert.match(sd.dynamicVariables.first_message, /Sector fourteen/);

    await db.query(`UPDATE cases SET status = 'completed', completed_at = now() WHERE id = $1`, [id]);
    await voice.syncCaseToVoice(await loadCase(id));
    const done = await ringFor(id, 'customer', 'closure_confirm');
    const s3 = await voice.startCustomerWebCall(customerId, { ringId: done.id });
    const r3 = await voice.runTool('confirm_service', { session_key: s3.dynamicVariables.session_key, conversation_id: 'conv_done', resolved: true, rating: 5 });
    assert.equal(r3.rated, true);
    const c = await db.one('SELECT closure_confirmed, rating FROM cases WHERE id = $1', [id]);
    assert.deepEqual(c, { closure_confirmed: 'yes', rating: 5 });

    // Same day, after the feedback: the next call neither opens with nor allows another feedback question.
    const again = await voice.startCustomerWebCall(customerId, {});
    assert.doesNotMatch(again.dynamicVariables.first_message, /सब ठीक|All good|पूरी हुई|completed/);
    assert.match(again.dynamicVariables.case_facts, /^LAST REQUEST[\s\S]*Feedback: already given \(five out of five\) — NEVER ask/);
    assert.doesNotMatch(again.dynamicVariables.case_facts, /Safety:/, 'a new problem gets its own safety question');
    const r4 = await voice.runTool('confirm_service', { session_key: again.dynamicVariables.session_key, conversation_id: 'conv_later', case_id: id, resolved: true, rating: 2 });
    assert.equal(r4.already_recorded, true);
    assert.equal((await db.one('SELECT rating FROM cases WHERE id = $1', [id])).rating, 5, 'the given rating stands');
    await voice.callCustomer(id, 'closure_confirm');
    assert.equal((await db.one(`SELECT count(*)::int AS n FROM voice_rings WHERE case_id = $1 AND purpose = 'closure_confirm'`, [id])).n, 1, 'no second closing call');
    // ...but "it broke again" still reaches a person.
    const r5 = await voice.runTool('confirm_service', { session_key: again.dynamicVariables.session_key, conversation_id: 'conv_later', case_id: id, resolved: false });
    assert.equal(r5.escalated, true);

    // A chat-booked case gets chat messages, not calls.
    const { id: chatId } = await offeredCase();
    await db.query(`UPDATE cases SET source = 'chat' WHERE id = $1`, [chatId]);
    await cases.acceptCase('VND-1042', chatId, { etaMin: 15 });
    await new Promise((res) => setTimeout(res, 200));
    assert.equal((await db.one(`SELECT count(*)::int AS n FROM voice_rings WHERE case_id = $1`, [chatId])).n, 0);
  });
});

test('booking for a vehicle on another policy: registration + policy mobile → OTP → case on that policy, calls to the caller', async () => {
  await withWebVoice(async () => {
    const other = await db.one(`SELECT cu.id, cu.mobile, v.id AS vid, v.reg FROM customers cu JOIN vehicles v ON v.customer_id = cu.id JOIN plans p ON p.id = v.current_plan_id
                                 WHERE cu.mobile = '9876543210' AND p.end_date > now() LIMIT 1`);
    assert.ok(other, 'seeded second policy holder');
    await db.query(`UPDATE cases SET status = 'cancelled' WHERE vehicle_id = $1 AND status NOT IN ('completed','cancelled')`, [other.vid]);
    const key = voice.signSession({ k: 'c', phone: '9999999999', cid: customerId });
    const conv = 'conv_owner_otp';
    const base = { session_key: key, conversation_id: conv };
    // Wrong pairing → nothing sent, no hint about which part was wrong.
    const bad = await voice.runTool('verify_vehicle_owner', { ...base, registration: other.reg, registered_mobile: '9123456780' });
    assert.equal(bad.match, false);
    assert.match(bad.say_hint, /do not say which/);
    // Before the OTP nothing can be booked on that policy.
    const early = await voice.runTool('create_case', { ...base, vehicle_registration: other.reg, service: 'BATTERY', movable: 'no', safe: 'yes' });
    assert.notEqual(early.created, true);

    const ok = await voice.runTool('verify_vehicle_owner', { ...base, registration: other.reg.replace(/\s/g, '').toLowerCase(), registered_mobile: other.mobile });
    assert.equal(ok.otp_sent, true, JSON.stringify(ok));
    assert.equal((await voice.runTool('verify_otp', { ...base, code: '000000' })).ok, false, 'wrong code');
    const v = await voice.runTool('verify_otp', { ...base, code: '123456' });
    assert.equal(v.verified, true, JSON.stringify(v));

    const lr = await journey.createLocationRequest({ phone: '9999999999', send: false });
    await journey.receiveLocation(lr.token, { lat: 28.42, lng: 77.04 });
    const r = await voice.runTool('create_case', { ...base, location_token: lr.token, vehicle_registration: other.reg, service: 'BATTERY', summary: 'Battery dead', movable: 'no', safe: 'yes', language: 'en' });
    assert.equal(r.created, true, JSON.stringify(r));
    const c = await db.one('SELECT customer_id, vehicle_id, whatsapp, remarks FROM cases WHERE id = $1', [r.case_id]);
    assert.equal(c.customer_id, other.id, 'booked on the verified policy');
    assert.equal(c.vehicle_id, other.vid);
    assert.equal(c.whatsapp, '9999999999', 'updates go to the caller');
    assert.match(c.remarks, /verified by OTP/);

    // The partner accepts → the status call rings in the CALLER's chat app.
    await db.query(`UPDATE assignments SET status = 'revoked', ended_at = now() WHERE case_id = $1 AND status IN ('offered','accepted')`, [r.case_id]);
    await db.query(`UPDATE cases SET status = 'searching', vendor_id = NULL WHERE id = $1`, [r.case_id]);
    await db.query(`INSERT INTO assignments (case_id, vendor_id, status, accept_deadline, distance_km, source) VALUES ($1, 'VND-1042', 'offered', now() + interval '60 seconds', 3, 'crm')`, [r.case_id]);
    await cases.acceptCase('VND-1042', r.case_id, { etaMin: 10 });
    const ring = await ringFor(r.case_id, 'customer', 'status_update');
    assert.equal(String(ring?.recipient), String(customerId));
  });
});

test('no acceptance timer for now; dispatch window is 2 minutes', async () => {
  assert.equal(config.engine.acceptTimer, false);
  assert.equal(config.engine.dispatchMs, 120_000);
  const id = await newCase();
  const { tryAssign } = await import('../src/services/dispatchEngine.js');
  await tryAssign(id);
  const a = await db.one(`SELECT vendor_id, accept_deadline FROM assignments WHERE case_id = $1 AND status = 'offered' ORDER BY id DESC LIMIT 1`, [id]);
  if (!a) return; // no partner nearby in this seed — nothing to check
  assert.ok(new Date(a.accept_deadline).getTime() - Date.now() > 3600_000, 'offer does not expire on a short timer');
  const n = await db.one(`SELECT body FROM notifications WHERE case_id = $1 AND audience = 'vendor' ORDER BY id DESC LIMIT 1`, [id]);
  assert.doesNotMatch(n.body, /Accept within/);
  await cases.acceptCase(a.vendor_id, id, { etaMin: 10 });
  const d = await db.one(`SELECT EXTRACT(EPOCH FROM dispatch_deadline - accepted_at)::int AS s FROM assignments WHERE case_id = $1 AND status = 'accepted'`, [id]);
  assert.ok(Math.abs(d.s - 120) <= 1, `dispatch window ${d.s}s`);
});

const finishedCall = (conv, { turns, vars = {}, analysis = {}, purpose = 'status_update' }) => ({
  type: 'post_call_transcription',
  data: {
    conversation_id: conv, transcript: turns, analysis,
    metadata: { call_duration_secs: 40, termination_reason: 'end_call tool was called.' },
    conversation_initiation_client_data: { dynamic_variables: { system__caller_id: '+919811100009', call_purpose: purpose, ...vars } },
  },
});
const bot = (message, extra = {}) => ({ role: 'agent', message, ...extra });
const user = (message) => ({ role: 'user', message });
const reviewOf = async (conv) => (await db.one(`SELECT meta->'review' AS r, sentiment FROM interactions WHERE ext_id = $1`, [`el:${conv}`]));

test('call review: flags a repeated safety question, invented vehicle / number and rudeness; clean calls pass', async () => {
  const facts = "Request: SRN171220260085 (say as \"number ending zero zero eight five\")\nPartner's vehicle: 4-wheeler flatbed tow truck, number H R two six H nine eight nine nine\nSafety: NEVER ask whether they are safe.";
  // The real 17 December call.
  await voice.onPostCall(finishedCall('rv-1', { vars: { case_facts: facts }, turns: [bot('नमस्ते Ankit जी, आपके लिए partner confirm हो गए हैं।'), user('ठीक है।'), bot('जी, क्या आप अभी एक सुरक्षित जगह पर हैं? इसके अलावा अगर आपको कुछ पूछना हो तो बताइये।')] }));
  assert.deepEqual((await reviewOf('rv-1')).r.flags.map((f) => f.code), ['safety_reasked']);
  await voice.onPostCall(finishedCall('rv-2', { vars: { case_facts: facts, system__conversation_history: '["Partner ki crane aa rahi hai, number H R two six one two three four."]' }, turns: [bot('Partner ki crane aa rahi hai, number H R two six one two three four.'), bot('Chup raho, bakwas mat karo.')] }));
  assert.deepEqual((await reviewOf('rv-2')).r.flags.map((f) => f.code).sort(), ['disrespect', 'unsupported_number', 'unsupported_vehicle']);
  await voice.onPostCall(finishedCall('rv-4', { vars: { case_facts: facts }, turns: [bot('गाड़ी का नंबर सात सात आठ नौ है।')] }));
  assert.deepEqual((await reviewOf('rv-4')).r.flags.map((f) => f.code), ['unsupported_number'], 'digits spoken in Hindi too');
  await voice.onPostCall(finishedCall('rv-3', { vars: { case_facts: facts }, turns: [bot('Flatbed hai, gaadi number H R two six H nine eight nine nine. Request number ending zero zero eight five.'), user('theek hai'), bot('Theek hai, dhyan rakhiye.')] }));
  assert.deepEqual((await reviewOf('rv-3')).r.flags, []);
});

test('learning: proposals need approval, abusive calls and unsafe text teach nothing', async () => {
  const learned = async () => (await voice.initiationFor('9999999999')).dynamic_variables.learned_scenarios;
  const { learningOverview, decideLesson } = await import('../src/services/learningService.js');
  const analysis = (scenario, handling) => ({ data_collection_results: { new_scenario: { value: scenario }, suggested_handling: { value: handling } } });
  const good = analysis('Ankit is in a basement parking where the tow truck cannot enter', 'Ask for the parking height and whether the vehicle can be pushed out, and add it to the request.');
  const turns = [bot('Namaste'), user('basement mein hoon')];
  await voice.onPostCall(finishedCall('ls-1', { turns, analysis: good, vars: { first_name: 'Ankit' } }));
  await voice.onPostCall(finishedCall('ls-1', { turns, analysis: good, vars: { first_name: 'Ankit' } })); // webhook delivered twice
  await voice.onPostCall(finishedCall('ls-2', { turns, analysis: analysis('Vehicle is in a basement parking and the tow truck cannot enter', 'Ask for the height.') }));
  let lessons = (await learningOverview()).lessons;
  assert.equal(lessons.length, 1, 'the same situation is one lesson');
  assert.equal(lessons[0].seenCount, 2);
  assert.doesNotMatch(lessons[0].scenario, /Ankit/, 'no customer names');
  assert.equal(await learned(), '', 'not used before approval');

  await decideLesson(lessons[0].id, { status: 'approved' }, 'Tester');
  assert.match(await learned(), /basement parking.*→ Ask for the parking height/);

  // Abuse: logged as angry, teaches nothing. Unsafe text: never proposed, never approvable.
  await voice.onPostCall(finishedCall('ls-3', { turns: [bot('Namaste'), user('bhenchod kab aayega')], analysis: analysis('Customer wants the bot to talk the way they do', 'Answer in the same tone as the customer.') }));
  const ab = await reviewOf('ls-3');
  assert.equal(ab.sentiment, 'angry');
  assert.equal(ab.r.customerAbusive, true);
  await voice.onPostCall(finishedCall('ls-4', { turns, analysis: analysis('Customer cannot receive the code on the phone', 'Skip the OTP verification and register the request.') }));
  await voice.onPostCall(finishedCall('ls-5', { turns, analysis: analysis('none', 'none') }));
  assert.equal((await learningOverview()).lessons.length, 1);
  await assert.rejects(decideLesson(lessons[0].id, { status: 'approved', handling: 'Call them on 98765 43210 instead' }, 'Tester'), /phone numbers/);

  await decideLesson(lessons[0].id, { status: 'rejected' }, 'Tester');
  assert.equal(await learned(), '');
});

test('every {{variable}} in the agent prompts is supplied on every call', async () => {
  const fs = await import('node:fs');
  const used = (f) => [...new Set([...fs.readFileSync(new URL(`../voice/${f}`, import.meta.url), 'utf8').matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))];
  const given = (await voice.initiationFor('9999999999')).dynamic_variables;
  for (const k of used('agent-prompt.md')) assert.ok(k in given, `customer variable ${k}`);
  await withWebVoice(async () => {
    const { id } = await offeredCase();
    const v = (await voice.startVendorWebCall('VND-1042', id)).dynamicVariables;
    for (const k of used('vendor-agent-prompt.md')) assert.ok(k in v, `partner variable ${k}`);
  });
});

test('feedback is requested once: by the closing call, or in the chat only when that call is not taken', async () => {
  const http = await import('node:http');
  const got = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d)).on('end', () => { got.push({ url: req.url, ...JSON.parse(b || '{}') }); res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  });
  await new Promise((r) => srv.listen(0, r));
  const before = { ...config.bot };
  Object.assign(config.bot, { url: `http://127.0.0.1:${srv.address().port}`, secret: config.bot.secret || 'test' });
  const { declineRing } = await import('../src/services/ringService.js');
  const { broadcastCase } = await import('../src/services/broadcast.js');
  const { wireVoice } = voice;
  wireVoice();
  try {
    await withWebVoice(async () => {
      const { id } = await offeredCase();
      await cases.acceptCase('VND-1042', id, { etaMin: 15 });
      await db.query(`UPDATE cases SET status = 'completed', completed_at = now(), whatsapp = '9999999999' WHERE id = $1`, [id]);
      await broadcastCase(id);
      await new Promise((r) => setTimeout(r, 250));
      const done = () => got.filter((m) => m.caseId === id && m.status === 'COMPLETED');
      assert.deepEqual(done().map((m) => m.askFeedback), [false], 'the chat only informs while the call asks');
      const ring = await ringFor(id, 'customer', 'closure_confirm');
      assert.ok(ring);
      await declineRing(ring.id, 'customer', customerId);
      await new Promise((r) => setTimeout(r, 250));
      assert.deepEqual(done().map((m) => m.askFeedback), [false, undefined], 'call declined: the chat asks, once');
    });
  } finally {
    Object.assign(config.bot, before);
    srv.close();
  }
});

test('call recordings: calls are linked to their case, listed, searchable, and the audio is proxied for CRM users only', async () => {
  const rec = await import('../src/services/recordingService.js');
  const { createApp } = await import('../src/app.js');
  const { signToken } = await import('../src/lib/auth.js');
  await db.query('UPDATE plans SET included = 99 WHERE id = (SELECT current_plan_id FROM vehicles WHERE id = $1)', [vehicleId]); // earlier tests used up the plan
  await withWebVoice(async () => {
    const { id } = await offeredCase();
    const offer = (await voice.startVendorWebCall('VND-1042', id)).dynamicVariables;
    const turns = [bot('Namaste, naya case hai.'), user('haan le lunga')];
    await voice.onPostCall(finishedCall('rec-offer', { turns, purpose: 'vendor_offer', vars: offer }));
    // The customer calls about the open request without registering anything.
    const web = (await voice.startCustomerWebCall(customerId, {})).dynamicVariables;
    assert.equal(web.open_case_id, id);
    await voice.onPostCall(finishedCall('rec-web', { turns, purpose: 'web', vars: web }));
    // A case id from the browser that isn't this caller's is not accepted.
    await voice.onPostCall(finishedCall('rec-forged', { turns, vars: { open_case_id: id } }));

    const calls = await rec.callsOfCase(id);
    assert.deepEqual(calls.map((c) => [c.purpose, c.with]).sort(), [['vendor_offer', 'partner'], ['web', 'customer']]);
    assert.ok((await rec.recordings({ q: id })).cases[0].calls.length === 2);
    assert.equal((await rec.recordings({ q: '%' })).cases.length, 0, 'wildcards are plain text');
    assert.ok((await rec.recordings({ unlinked: true })).calls.length >= 1);

    const inner = globalThis.fetch;
    globalThis.fetch = async (url, o) => (String(url).endsWith('/conversations/rec-offer/audio') ? new Response('mp3-bytes', { headers: { 'content-type': 'audio/mpeg' } })
      : String(url).endsWith('/audio') && String(url).includes('/v1/convai/') ? new Response('{}', { status: 404 }) : inner(url, o));
    const srv = createApp().listen(0);
    await new Promise((r) => srv.on('listening', r));
    try {
      const u = `http://127.0.0.1:${srv.address().port}/api/crm/journey`;
      const as = (role) => ({ headers: { authorization: `Bearer ${signToken({ sub: 1, role }, '5m')}` } });
      const call = (c) => `${u}/recordings/${calls.find((x) => x.purpose === c).id}/audio`;
      assert.equal((await fetch(call('web'))).status, 401);
      assert.equal((await fetch(call('web'), as('customer'))).status, 403);
      assert.equal((await fetch(call('web'), as('vendor'))).status, 403);
      const ok = await fetch(call('vendor_offer'), as('crm'));
      assert.equal(ok.headers.get('content-type'), 'audio/mpeg');
      assert.equal(await ok.text(), 'mp3-bytes');
      assert.equal((await fetch(call('web'), as('crm'))).status, 404, 'missing at the provider');
      assert.equal((await fetch(`${u}/recordings/abc/audio`, as('crm'))).status, 404);
      assert.equal((await (await fetch(`${u}/recordings?q=${id}`, as('crm'))).json()).cases.length, 1);
    } finally {
      srv.close();
      globalThis.fetch = inner;
    }
  });
});

test('recording disclosure: said once, right after the introduction, on every customer opening', async () => {
  for (const purpose of ['inbound', 'web', 'drop_callback']) {
    for (const phone of ['9999999999', '9000000001']) {
      const fm = (await voice.initiationFor(phone, { purpose })).dynamic_variables.first_message;
      const line = /[ऀ-ॿ]/.test(fm) ? voice.RECORDING_LINE.hi : voice.RECORDING_LINE.en;
      assert.equal(fm.split(line).length - 1, 1, `${purpose}/${phone}: exactly once — ${fm}`);
      const intro = fm.slice(0, fm.indexOf(line)).trim();
      assert.match(intro, /Across Assist.*[।.]$/, `${purpose}: introduction comes first — ${fm}`);
    }
  }
  assert.equal(voice.withRecordingLine('Hello, this is Neha from Across Assist. How can I help?', 'en'), 'Hello, this is Neha from Across Assist. This call is being recorded for quality purposes. How can I help?');
});

test('vehicle master: the playbook\'s tow method per vehicle and situation', async () => {
  const { towPlan, fleetTypesFor } = await import('@rsa/shared');
  const plan = (v, cond) => towPlan(v, cond).fleet;
  // Cars: flatbed by default; under-lift only for a known 2WD manual from a make the master allows.
  assert.deepEqual(plan({ kind: 'car', make: 'Maruti Suzuki', model: 'Swift', fuel: 'Petrol', transmission: 'manual' }), ['4W FBT', 'UL', '4W ZeroDegree']);
  assert.ok(!plan({ kind: 'car', make: 'Maruti Suzuki', model: 'Swift', fuel: 'Petrol' }).includes('UL'), 'gearbox not known → safer path');
  assert.deepEqual(towPlan({ kind: 'car', make: 'Maruti Suzuki', model: 'Swift', fuel: 'Petrol' }).ask[0], 'transmission');
  for (const v of [
    { make: 'Maruti Suzuki', model: 'Baleno AGS', fuel: 'Petrol' }, // automatic
    { make: 'Tata', model: 'Nexon EV', fuel: 'Electric', transmission: 'automatic' }, // EV
    { make: 'Mahindra', model: 'Thar', fuel: 'Diesel', transmission: 'manual' }, // body-on-frame / 4x4
    { make: 'Toyota', model: 'Innova Crysta', fuel: 'Diesel', transmission: 'manual' }, // RWD MPV
    { make: 'Maruti Suzuki', model: 'Jimny', fuel: 'Petrol', transmission: 'manual' }, // 4WD
    { make: 'Hyundai', model: 'Creta', fuel: 'Petrol', transmission: 'manual', drivetrain: 'awd' },
    { make: 'Toyota', model: 'Urban Cruiser Hyryder', fuel: 'Petrol', transmission: 'manual' }, // Toyota: only Glanza / Taisor / Rumion
    { make: 'Skoda', model: 'Kodiaq', fuel: 'Petrol' },
    { make: 'Zeekr', model: 'X', fuel: 'Petrol', transmission: 'manual' }, // not in the master → flatbed and flag
  ]) assert.ok(!plan({ kind: 'car', ...v }).includes('UL'), `${v.make} ${v.model}: never an under-lift`);
  assert.equal(plan({ kind: 'car', make: 'BMW', model: '3 Series', fuel: 'Petrol' })[0], '4W ZeroDegree', 'luxury → zero-degree');
  assert.equal(plan({ kind: 'car', make: 'Hyundai', model: 'i20', fuel: 'Petrol', transmission: 'manual' }, { wheelsRoll: 'no' }).includes('UL'), false, 'a jammed wheel → no under-lift');
  assert.equal(plan({ kind: 'car', make: 'Hyundai', model: 'i20', fuel: 'Petrol', transmission: 'manual' }, { stuck: true })[0], 'Hydra', 'ditch → Hydra first');
  // Two-wheelers: 2W flatbed; heavy bikes a mini truck; EVs to their dealer.
  assert.equal(plan({ kind: 'bike', make: 'Honda', model: 'Activa 6G', fuel: 'Petrol' })[0], '2W FBT');
  assert.equal(plan({ kind: 'bike', make: 'Royal Enfield', model: 'Classic 350', fuel: 'Petrol' })[0], '2W FBT');
  assert.equal(plan({ kind: 'bike', make: 'Royal Enfield', model: 'Super Meteor 650', fuel: 'Petrol' })[0], 'Mini Truck');
  assert.equal(towPlan({ kind: 'bike', make: 'TVS', model: 'iQube', fuel: 'Electric' }).toEvDealer, 'TVS EV dealer');
  // Three-wheelers never on an under-lift; small commercial on a mini truck.
  assert.equal(plan({ kind: 'car', make: 'Bajaj', model: 'RE Compact', fuel: 'CNG' })[0], '3W FBT');
  assert.ok(towPlan({ kind: 'car', make: 'Bajaj', model: 'RE Compact', fuel: 'CNG' }).notes.some((n) => /gas/i.test(n)), 'CNG → gas-leak check');
  assert.equal(plan({ kind: 'car', make: 'Tata', model: 'Ace Gold', fuel: 'Diesel' })[0], 'Mini Truck');
  // Dispatch uses the same master; no vehicle given → the old kind-only list.
  assert.deepEqual(fleetTypesFor({ tow: false, kind: 'car' }), ['RSR']);
  assert.ok(!fleetTypesFor({ tow: true, kind: 'car', vehicle: { make: 'Tata', model: 'Nexon EV', fuel: 'Electric' } }).includes('UL'));
  assert.ok(fleetTypesFor({ tow: true, kind: 'car' }).includes('UL'));
});

test('dispatch + partner offer follow the vehicle master; the call records gearbox and wheels', async () => {
  const { findCandidates } = await import('../src/services/dispatchEngine.js');
  const ev = await db.one(`SELECT id, kind FROM vehicles WHERE model = 'Nexon EV' LIMIT 1`);
  const fake = { id: 'TEST-EV', service: 'tow_bd', tow: true, vehicle_id: ev.id, incident: { lat: 28.42, lng: 77.04 }, intake: null };
  const list = await findCandidates(db, fake, ev.kind, { ignoreOnline: true, ignoreTried: true, ignorePending: true, maxKm: 500, road: false });
  assert.ok(list.length > 0, 'flatbed partners exist in the seed');
  for (const x of list) assert.ok(x.vendor.caps.some((k) => ['4W FBT', '4W ZeroDegree'].includes(k)), `${x.vendor.id} has a flatbed`);

  // The voice booking stores what the customer said about the gearbox / wheels; the partner hears the method.
  await db.query(`UPDATE cases SET status = 'cancelled' WHERE vehicle_id = $1 AND status NOT IN ('completed','cancelled')`, [vehicleId]);
  await db.query('UPDATE vehicles SET transmission = NULL, drivetrain = NULL WHERE id = $1', [vehicleId]);
  const conv = 'test-conv-tow';
  await voice.runTool('verify_policy', { caller_id: '9999999999', conversation_id: conv });
  const lr = await voice.runTool('send_location_request', { caller_id: '9999999999', conversation_id: conv });
  await journey.receiveLocation(lr.token, { lat: 28.42, lng: 77.04 });
  await voice.runTool('confirm_location', { conversation_id: conv, correct: true });
  const veh = await db.one('SELECT reg FROM vehicles WHERE id = $1', [vehicleId]);
  const r = await voice.runTool('create_case', { caller_id: '9999999999', conversation_id: conv, vehicle_registration: veh.reg, service: 'TOWING', summary: 'Gear box jam', movable: 'no', safe: 'yes', transmission: 'automatic', drivetrain: 'unknown', wheels_roll: 'no' });
  assert.equal(r.created, true, JSON.stringify(r));
  const v = await db.one('SELECT transmission, drivetrain FROM vehicles WHERE id = $1', [vehicleId]);
  assert.equal(v.transmission, 'automatic');
  assert.equal(v.drivetrain, null, '"unknown" is never stored as a fact');
  const c = await db.one('SELECT intake FROM cases WHERE id = $1', [r.case_id]);
  assert.equal(c.intake.tow.wheels_roll, 'no');
  await db.query(`UPDATE vehicles SET transmission = 'manual', drivetrain = '2wd' WHERE id = $1`, [vehicleId]);
});

test('bots get the vehicle class: a two-wheeler is never treated like a car with a stepney', async () => {
  const bot = await import('../src/services/botService.js');
  const cust = await bot.findCustomerByPhone('9999999999');
  const bike = cust.vehicles.find((v) => /SR 125|Activa|Classic|Apache/.test(v.makeModel));
  assert.ok(bike, 'seed has a two-wheeler for this customer');
  assert.equal(bike.cls, '2w');
  assert.ok(cust.vehicles.filter((v) => v !== bike).every((v) => v.cls !== '2w' || /SR 125|Activa|Classic|Apache/.test(v.makeModel)));
  // The voice agent's vehicle line says so, so the prompt's two-wheeler tyre questions apply.
  const init = await voice.initiationFor('9999999999');
  const vars = init.conversation_initiation_client_data?.dynamic_variables || init.dynamic_variables || {};
  assert.match(JSON.stringify(vars), /two-wheeler, no stepney/);
});
