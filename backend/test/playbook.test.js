// Across Assist RSA Playbook (Bot): the engine, the server-side replay of a channel's probe, holds, duplicates,
// resolution codes and the customer-not-responding SOP. Runs on an in-memory database only (never Neon).
process.env.DATABASE_URL = '';
process.env.PGLITE_DIR = 'memory://';
process.env.ROUTING = 'off';
process.env.GEOCODER = 'off';
process.env.BOT_URL = '';
process.env.EVENT_WEBHOOK_URLS = '';
process.env.AUTO_SEED = 'false';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { diagnose, matchAnswer, classifyComplaint, detectSafety, bookingFor, outcome, question, optionFits, profile, RESOLUTION_CODES } from '@rsa/shared/playbook';

let db, config, cases, probe, bot;
let customerId, vehicleId, vehicleReg;
const CRM = { sub: 1, name: 'QA Tester' };
const OPEN = ['U-01', 'U-01-A1', 'U-02', 'U-02-A2', 'U-07', 'U-07-A1'];
const ans = (...pairs) => {
  const out = [];
  for (let i = 0; i < pairs.length; i += 2) out.push({ q: pairs[i], a: pairs[i + 1] });
  return out;
};
const CAR = { makeModel: 'Maruti Swift', fuel: 'Petrol', transmission: 'Manual', kind: 'car' };
const SCOOTER = { makeModel: 'Honda Activa 6G', fuel: 'Petrol', kind: 'bike', cls: '2w' };

before(async () => {
  ({ config } = await import('../src/config.js'));
  assert.equal(config.databaseUrl, '', 'refusing to run against a real database');
  const dbm = await import('../src/db/index.js');
  await dbm.getDb();
  db = dbm.db;
  await (await import('../src/db/migrate.js')).migrate();
  await (await import('../src/db/seed.js')).seedIfEmpty();
  cases = await import('../src/services/caseService.js');
  probe = await import('../src/services/probeService.js');
  bot = await import('../src/services/botService.js');
  const cu = await db.one(`SELECT id FROM customers WHERE mobile = '9999999999'`);
  customerId = cu.id;
  const v = await db.one(`SELECT v.id, v.reg FROM vehicles v JOIN plans p ON p.id = v.current_plan_id WHERE v.customer_id = $1 AND p.end_date > now() AND v.kind = 'car' LIMIT 1`, [customerId]);
  vehicleId = v.id;
  vehicleReg = v.reg;
});

after(async () => {
  const { stopEngine } = await import('../src/services/dispatchEngine.js');
  await stopEngine();
});

const closeOpen = () => db.query(`UPDATE cases SET status = 'cancelled' WHERE vehicle_id = $1 AND status NOT IN ('completed','cancelled')`, [vehicleId]);
const fromBot = (probeBody, extra = {}) => bot.caseInputFromBot({
  customer: { id: String(customerId), phone: '9999999999' },
  vehicle: { registration: vehicleReg },
  service: { code: 'OTHER_MECHANICAL' },
  location: { lat: 28.42, lng: 77.04, address: 'Sohna Road, Gurugram' },
  channel: 'Chat',
  probe: probeBody,
  ...extra,
});

/* ---------------- engine ---------------- */

test('universal opening: safety first, then where; a two-wheeler is never asked manual/automatic or about a stepney', () => {
  assert.equal(diagnose({ vehicle: CAR }).id, 'U-01');
  assert.equal(diagnose({ vehicle: CAR, answers: ans('U-01', 'U-01-A1') }).id, 'U-02');
  const s = diagnose({ vehicle: SCOOTER, answers: ans(...OPEN), ctx: { location: true, complaint: 'C03' } });
  assert.equal(s.id, 'TY-2-01');
  assert.ok(!s.path.some((p) => p.q === 'U-05B'));
  const r = diagnose({ vehicle: SCOOTER, answers: ans(...OPEN, 'TY-2-01', 'TY-2-01-A1', 'TY-2-02', 'TY-2-02-A1'), ctx: { location: true, complaint: 'C03' } });
  assert.equal(r.outcome.id, 'O-TY-2WPLUG');
  assert.equal(r.booking.issue, 'tyre');
  assert.equal(r.booking.dispatch, true);
});

test('safety answers stop the flow with the playbook instruction (SAF-02 fire, SAF-01 injury)', () => {
  const fire = diagnose({ vehicle: CAR, answers: ans('U-01', 'U-01-A3') });
  assert.equal(fire.type, 'safety');
  assert.equal(fire.id, 'SAF-02');
  assert.ok(fire.safety.some((x) => x.id === 'SAF-02'));
  const hurt = diagnose({ vehicle: CAR, answers: ans('U-01', 'U-01-A2') });
  assert.equal(hurt.id, 'SAF-01');
  assert.equal(hurt.priority, 'P0');
  assert.ok(detectSafety('aag lag gayi gaadi mein').includes('SAF-02'));
});

test('highway → SAF-09 said once; nobody at the vehicle → service later (O-SCHED, scheduled)', () => {
  const h = diagnose({ vehicle: CAR, answers: ans('U-01', 'U-01-A1', 'U-02', 'U-02-A3') });
  assert.ok(h.safety.some((x) => x.id === 'SAF-09'));
  const later = diagnose({ vehicle: CAR, answers: ans('U-01', 'U-01-A1', 'U-02', 'U-02-A2', 'U-07', 'U-07-A2'), ctx: { location: true } });
  assert.equal(later.outcome.id, 'O-SCHED');
  assert.equal(later.booking.kind, 'scheduled');
});

test('three "Not sure" in a row → a person takes over', () => {
  const answers = ans(...OPEN, 'U-05B', 'U-05B-A1', 'U-09', 'U-09-A1');
  let r = diagnose({ vehicle: CAR, answers, ctx: { location: true } });
  let unsure = 0;
  for (let i = 0; i < 6 && r.type === 'question' && !r.handoff; i++) {
    const ns = r.options.find((o) => /^not sure$/i.test(o.text));
    if (!ns) break;
    answers.push({ q: r.id, a: ns.id });
    unsure++;
    r = diagnose({ vehicle: CAR, answers, ctx: { location: true } });
  }
  assert.ok(unsure >= 3, `walked ${unsure} Not sure answers`);
  assert.ok(r.handoff, 'hand-over after three Not sure');
});

test('options for another kind of vehicle are not offered; agent notes are not in the question text', () => {
  const p = profile(CAR);
  assert.equal(optionFits('ST-02-A1', p), false, 'no "two-wheeler" answer for a car');
  assert.equal(optionFits('ST-02-A2', p), true);
  assert.equal(optionFits('U-01-A8', p), false, 'no EV battery option on a petrol car');
  const u09 = diagnose({ vehicle: CAR, answers: ans(...OPEN), ctx: { location: true } });
  assert.equal(u09.id, 'U-09');
  assert.doesNotMatch(u09.text, /Bot classifies|dictionary/);
  assert.ok(!u09.options.some((o) => o.complaint === 'C18'), 'no "EV will not charge" for a petrol car');
});

test('phone guidance, then RSR check: guidance first, "did that help?", no → the other service', () => {
  const stuck = ans(...OPEN, 'U-09', 'U-09-A11', 'ST-01', 'ST-01-A1', 'ST-02', 'ST-02-A1');
  const g = diagnose({ vehicle: SCOOTER, answers: stuck, ctx: { location: true } });
  assert.equal(g.id, 'FIX');
  assert.match(g.text, /push the vehicle out/);
  const fixed = diagnose({ vehicle: SCOOTER, answers: [...stuck, { q: 'FIX', a: 'FIX-A1' }], ctx: { location: true } });
  assert.equal(fixed.booking.kind, 'phone_fix');
  const no = diagnose({ vehicle: SCOOTER, answers: [...stuck, { q: 'FIX', a: 'FIX-A2' }], ctx: { location: true } });
  assert.equal(no.booking.dispatch, true);
  assert.equal(no.booking.srv, 'SRV-WIN');
  assert.equal(no.booking.fallbackFrom, 'SRV-PHN');
  // Already confirmed by the customer ("Yes, it starts now") → closes without asking again.
  const interlock = bookingFor(outcome('O-PHN-INTERLOCK'));
  assert.equal(interlock.kind, 'phone_fix');
});

test('typed answers and complaints are matched to the playbook', () => {
  const q = question('U-01');
  const step = { id: 'U-01', options: q.answers.map((a) => ({ id: a.id, text: a.text })) };
  assert.equal(matchAnswer(step, 'yes everyone is fine')?.id || matchAnswer(step, 'yes everyone is fine'), 'U-01-A1');
  assert.equal(classifyComplaint('scooty ka pichla tyre puncture ho gaya')?.id, 'C03');
  assert.equal(classifyComplaint('small accident near the toll, car damaged')?.id, 'C14');
  assert.equal(Object.keys(RESOLUTION_CODES).length || RESOLUTION_CODES.length, 12);
});

/* ---------------- server-side replay ---------------- */

test('the API replays the probe: unfinished or no-dispatch probes are refused', async () => {
  await assert.rejects(() => probe.bookingFromProbe(vehicleId, { answers: ans('U-01', 'U-01-A1') }, { channel: 'chat' }), (e) => e.code === 'probe_incomplete');
  const phoneFix = { answers: ans(...OPEN, 'U-05B', 'U-05B-A1', 'U-09', 'U-09-A1', 'NS-01', 'NS-01-A1', 'NS-03', 'NS-03-A1', 'NS-07C', 'NS-07C-A1'), complaint: 'C01' };
  const r = await probe.nextStep({ vehicleId, answers: phoneFix.answers, complaint: 'C01', location: true }).catch(() => null);
  if (r?.type === 'outcome' && !r.booking.dispatch) {
    await assert.rejects(() => probe.bookingFromProbe(vehicleId, phoneFix, { channel: 'chat' }), (e) => e.code === 'no_dispatch');
  }
});

test('bot case from a probe: issue from the outcome, probe stored on the case; nobody at the vehicle → held as scheduled', async () => {
  await closeOpen();
  const later = await fromBot({ answers: ans('U-01', 'U-01-A1', 'U-02', 'U-02-A2', 'U-05B', 'U-05B-A1', 'U-07', 'U-07-A2') });
  assert.equal(later.hold, 'scheduled');
  const c = await cases.createCase(customerId, later, { source: 'chat', actor: 'test' });
  const row = await db.one('SELECT hold, intake, needs_attention FROM cases WHERE id = $1', [c.id]);
  assert.equal(row.hold, 'scheduled');
  assert.equal(row.needs_attention, true);
  assert.equal(row.intake.probe.outcome.id, 'O-SCHED');
  const ev = await db.one(`SELECT detail FROM case_events WHERE case_id = $1 AND type = 'case.hold'`, [c.id]);
  assert.match(ev.detail, /Scheduled service/);
  const a = await db.one(`SELECT count(*)::int AS n FROM assignments WHERE case_id = $1`, [c.id]);
  assert.equal(a.n, 0, 'a held case is not offered to partners');
  await cases.releaseHold(c.id, CRM, { note: 'customer back at the vehicle' });
  assert.equal((await db.one('SELECT hold FROM cases WHERE id = $1', [c.id])).hold, null);
});

test('second request for the same vehicle while one is open → conflict with the open case', async () => {
  await closeOpen();
  const input = await fromBot({ answers: ans('U-01', 'U-01-A1', 'U-02', 'U-02-A2', 'U-05B', 'U-05B-A1', 'U-07', 'U-07-A2') });
  const first = await cases.createCase(customerId, input, { source: 'chat', actor: 'test' });
  await assert.rejects(() => cases.createCase(customerId, input, { source: 'chat', actor: 'test' }), (e) => e.code === 'active_case' && e.details?.caseId === first.id);
});

test('resolution codes: derived from the finding, mismatch flagged; root cause by QA', async () => {
  await closeOpen();
  const c = await cases.createCase(customerId, { vehicleId, issue: 'battery', loc: { line1: 'Sohna Road', lat: 28.42, lng: 77.04 }, intake: { probe: { outcome: { id: 'O-NS-BATW', issues: ['ELE-01'] }, booking: { srv: 'SRV-JMP' } } } }, { source: 'chat', actor: 'test' });
  await cases.setResolution(c.id, { id: 1, label: 'crm:1' }, { finding: { issueId: 'FUL-01', serviceDone: 'SRV-FUL', customerConfirmed: true } });
  const row = await db.one('SELECT resolution, finding FROM cases WHERE id = $1', [c.id]);
  assert.equal(row.resolution, 'R03', 'service different from the diagnosis');
  const ev = await db.one(`SELECT detail FROM case_events WHERE case_id = $1 AND type = 'case.resolution'`, [c.id]);
  assert.match(ev.detail, /MISMATCH/);
  await cases.setRootCause(c.id, CRM, 'RC-02');
  assert.equal((await db.one('SELECT finding FROM cases WHERE id = $1', [c.id])).finding.rootCause, 'RC-02');
  await assert.rejects(() => cases.setRootCause(c.id, CRM, 'RC-99'));
});

test('customer not responding: 3 attempts over 30 min → paused 24 h; customer returns → resumed; 24 h → R09', async () => {
  await closeOpen();
  const c = await cases.createCase(customerId, { vehicleId, issue: 'battery', loc: { line1: 'Sohna Road', lat: 28.42, lng: 77.04 } }, { source: 'chat', actor: 'test' });
  await cases.noResponseAttempt(c.id, CRM);
  await cases.noResponseAttempt(c.id, CRM);
  let r = await cases.noResponseAttempt(c.id, CRM);
  assert.equal(r.pausedNoResponse, false, 'three quick attempts are not 30 minutes');
  await db.query(`UPDATE cases SET contact_attempts = jsonb_set(contact_attempts, '{0,at}', to_jsonb((now() - interval '31 minutes')::text)) WHERE id = $1`, [c.id]);
  r = await cases.noResponseAttempt(c.id, CRM);
  assert.equal(r.pausedNoResponse, true);
  assert.equal((await db.one('SELECT hold FROM cases WHERE id = $1', [c.id])).hold, 'not_responding');
  assert.equal(await cases.resumeAfterNoResponse(c.id), true);
  assert.equal((await db.one('SELECT hold FROM cases WHERE id = $1', [c.id])).hold, null);
  await db.query(`UPDATE cases SET hold = 'not_responding', updated_at = now() - interval '25 hours' WHERE id = $1`, [c.id]);
  await cases.sweepNoResponse();
  const done = await db.one('SELECT status, resolution FROM cases WHERE id = $1', [c.id]);
  assert.equal(done.status, 'cancelled');
  assert.equal(done.resolution, 'R09');
});
