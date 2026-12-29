/**
 * Dispatch engine — fully automated partner assignment.
 *
 *  case created ──► find nearest eligible online partner ──► OFFER (5 min to accept)
 *        ▲                                                   │ accept        │ reject / timeout
 *        │                                                   ▼               ▼
 *        │                                   ACCEPTED (10 min to dispatch)   next partner
 *        │                                                   │ timeout / release
 *        └──────────────────── reassign ◄────────────────────┘
 *  no eligible partner ──► needs_attention=true (CRM queue), retried every SEARCH_RETRY_SEC
 *
 * Deadlines live in the database, and the sweeper uses row locks, so the engine is restart-safe
 * and can run on several API instances at once.
 */
import { db } from '../db/index.js';
import { config } from '../config.js';
import { SERVICES, fleetTypesFor, towConditions, haversineKm, roadKm, EVENTS, fmtWindow } from '@rsa/shared';
import { roadDistances } from './routeService.js';
import { Outbox, withOutbox } from './outbox.js';
import { toVendor, isVendorConnected } from '../realtime/hub.js';
import { log } from '../lib/logger.js';

const FRESH_GPS_MS = 30 * 60_000;
const clock = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

export const payoutFor = (service, distKm, dropKm) =>
  (SERVICES[service]?.base || 500) + Math.round(((distKm || 0) + (dropKm || 0)) * 18 / 10) * 10;

function vendorPosition(v) {
  const fresh = v.last_lat != null && v.last_seen_at && Date.now() - new Date(v.last_seen_at).getTime() < FRESH_GPS_MS;
  return fresh ? { lat: v.last_lat, lng: v.last_lng } : { lat: v.base_lat, lng: v.base_lng };
}

/**
 * Eligible partners for a case, nearest first.
 * @param {object} c       case row (needs id, service, tow, incident) + vehicle kind
 * @param {object} opts    { ignoreOnline, ignoreTried, ignorePending, maxKm }
 */
export async function findCandidates(exec, c, kind, opts = {}) {
  const rows = await exec.many(
    `SELECT v.*,
            (SELECT count(*) FROM assignments a WHERE a.vendor_id = v.id AND a.status = 'offered')::int AS pending,
            EXISTS (SELECT 1 FROM assignments a WHERE a.case_id = $2 AND a.vendor_id = v.id) AS tried
       FROM vendors v
      WHERE v.status = 'active' AND v.services ? $1`,
    [c.service, c.id],
  );
  // Playbook vehicle master: EV / AWD / automatic / luxury → flatbed, 3W → 3W flatbed or mini truck, heavy bikes →
  // mini truck. A partner without a suitable carrier is not offered the job.
  const vehicle = c.tow && c.vehicle_id ? await exec.one('SELECT make, model, fuel, type, kind, transmission, drivetrain FROM vehicles WHERE id = $1', [c.vehicle_id]) : null;
  const fleet = fleetTypesFor({ tow: c.tow, kind, vehicle, cond: towConditions(c) });
  const maxKm = opts.maxKm ?? config.engine.maxRadiusKm;
  const list = rows
    .filter((v) => (opts.ignoreOnline || v.online) && (opts.ignoreTried || !v.tried) && (opts.ignorePending || v.pending === 0))
    .filter((v) => (v.caps || []).some((k) => fleet.includes(k)))
    .map((v) => {
      const pos = vendorPosition(v);
      const straight = haversineKm(pos, c.incident);
      return { vendor: v, pos, distanceKm: +(straight * 1.3).toFixed(1), etaMin: null, straight, source: 'air' };
    })
    .filter((x) => x.straight <= maxKm)
    .sort((a, b) => a.straight - b.straight);
  // Rank the closest few by real road distance (one table request), so a partner across a river
  // or an expressway with no exit doesn't win on straight-line distance.
  const top = list.slice(0, ROAD_RANK_TOP);
  if (opts.road !== false && top.length) {
    const road = await roadDistances(top.map((x) => x.pos), c.incident);
    top.forEach((x, i) => Object.assign(x, { distanceKm: road[i].km, etaMin: road[i].min, source: road[i].source }));
    top.sort((a, b) => a.distanceKm - b.distanceKm);
  }
  return [...top, ...list.slice(ROAD_RANK_TOP)];
}
const ROAD_RANK_TOP = 6;

/** Creates an offer inside an existing transaction. Caller must hold the case row lock. */
export async function offerInTx(tx, ob, c, vehicle, cand, { source = 'engine', actor = 'system' } = {}) {
  const v = await tx.one('SELECT id, org FROM vendors WHERE id = $1 FOR UPDATE', [cand.vendor.id]);
  const dropKm = c.tow && c.drop_loc ? c.drop_route?.km ?? roadKm(c.incident, c.drop_loc) : 0;
  const a = await tx.one(
    `INSERT INTO assignments (case_id, vendor_id, status, accept_deadline, distance_km, drop_km, payout, source)
     VALUES ($1, $2, 'offered', now() + make_interval(secs => $3), $4, $5, $6, $7) RETURNING *`,
    [c.id, v.id, config.engine.acceptMs / 1000, cand.distanceKm, dropKm, payoutFor(c.service, cand.distanceKm, dropKm), source],
  );
  await tx.query(
    `UPDATE cases SET assignment_id = $1, needs_attention = false, last_search_at = now(), updated_at = now() WHERE id = $2`,
    [a.id, c.id],
  );
  const svc = SERVICES[c.service];
  await ob.event(tx, {
    caseId: c.id, vendorId: v.id, type: 'case.offered', actor,
    detail: `${source === 'crm' ? 'CRM' : 'bot'} → ${v.id} (${v.org}) · ${cand.distanceKm} km by ${cand.source === 'osrm' ? 'road' : 'estimate'}${cand.etaMin ? ` (~${cand.etaMin} min)` : ''} · ${config.engine.acceptTimer ? `accept window ${clock(config.engine.acceptMs)}` : 'no accept timer'}`,
  });
  await ob.notify(tx, {
    audience: 'vendor', recipient: v.id, caseId: c.id, kind: 'new', title: 'New case assigned',
    body: `${svc.short} · ${vehicle.make} ${vehicle.model} · ${cand.distanceKm} km away. ${config.engine.acceptTimer ? `Accept within ${fmtWindow(config.engine.acceptMs)}.` : 'Please accept or reject.'}`,
  });
  ob.touchAssignment(a.id);
  ob.touchCase(c.id);
  ob.touchVendor(v.id);
  ob.afterCommit(() => toVendor(v.id, EVENTS.VENDOR_OFFER, { caseId: c.id, assignmentId: a.id }));
  return a;
}

/** Finds the nearest eligible partner for a searching case and offers it. Safe to call repeatedly. */
export async function tryAssign(caseId) {
  // Rank candidates outside the transaction (it calls the router), then re-validate under the lock.
  const c0 = await db.one('SELECT c.*, v.kind FROM cases c JOIN vehicles v ON v.id = c.vehicle_id WHERE c.id = $1', [caseId]);
  if (!c0 || c0.status !== 'searching') return { skipped: 'not_searching' };
  if (c0.hold) return { skipped: 'on_hold' }; // playbook D1 / D9: technical desk or emergency hold first
  const ranked = await findCandidates(db, c0, c0.kind);

  return withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c || c.status !== 'searching') return { skipped: 'not_searching' };
    const live = await tx.one(`SELECT id FROM assignments WHERE case_id = $1 AND status IN ('offered','accepted','active') LIMIT 1`, [caseId]);
    if (live) return { skipped: 'has_live_assignment' };
    const vehicle = await tx.one('SELECT make, model, kind FROM vehicles WHERE id = $1', [c.vehicle_id]);

    for (const cand of ranked) {
      const ok = await tx.one(
        `SELECT 1 AS x FROM vendors v WHERE v.id = $1 AND v.status = 'active' AND v.online
            AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.vendor_id = v.id AND a.status = 'offered')
            AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.vendor_id = v.id AND a.case_id = $2)`,
        [cand.vendor.id, caseId],
      );
      if (!ok) continue; // went offline / got another offer since ranking
      const a = await offerInTx(tx, ob, c, vehicle, cand);
      return { assigned: true, vendorId: cand.vendor.id, assignmentId: a.id };
    }
    await tx.query('UPDATE cases SET last_search_at = now(), needs_attention = true, updated_at = now() WHERE id = $1', [caseId]);
    if (!c.needs_attention) {
      await ob.event(tx, { caseId, type: 'bot.no_partner', detail: 'No eligible online partner in range — moved to CRM manual queue', tone: 'r' });
      ob.touchCase(caseId);
    }
    return { assigned: false };
  });
}

/* ------------------------------------------------------------------ *
 * Timeouts
 * ------------------------------------------------------------------ */
async function expireOffer(assignmentId) {
  let caseId = null;
  await withOutbox(async (tx, ob) => {
    const a = await tx.one(`SELECT * FROM assignments WHERE id = $1 FOR UPDATE`, [assignmentId]);
    if (!a || a.status !== 'offered' || new Date(a.accept_deadline).getTime() > Date.now()) return;
    await tx.query(`UPDATE assignments SET status = 'accept_timeout', ended_at = accept_deadline WHERE id = $1`, [a.id]);
    await tx.query('UPDATE cases SET updated_at = now() WHERE id = $1', [a.case_id]);
    caseId = a.case_id;
    await ob.event(tx, { caseId: a.case_id, vendorId: a.vendor_id, type: 'assignment.expired', detail: `${a.vendor_id} gave no response in ${clock(config.engine.acceptMs)} — offer withdrawn`, tone: 'r' });
    await ob.event(tx, { caseId: a.case_id, type: 'bot.reassign', detail: 'searching next nearest partner', tone: 'r' });
    await ob.notify(tx, { audience: 'vendor', recipient: a.vendor_id, caseId: a.case_id, kind: 'bad', title: 'Case expired', body: `${a.case_id} was not accepted within ${fmtWindow(config.engine.acceptMs)} and has been reassigned to another partner.` });
    // A partner whose app is closed keeps timing out; take them off the roster until they come back.
    if (!isVendorConnected(a.vendor_id)) {
      await tx.query('UPDATE vendors SET online = false WHERE id = $1', [a.vendor_id]);
      await ob.event(tx, { vendorId: a.vendor_id, type: 'vendor.auto_offline', detail: `${a.vendor_id} set offline — app not connected`, tone: 'o' });
    }
    ob.touchAssignment(a.id);
    ob.touchCase(a.case_id);
    ob.touchVendor(a.vendor_id);
  });
  if (caseId) await tryAssign(caseId);
}

async function expireDispatch(assignmentId) {
  let caseId = null;
  await withOutbox(async (tx, ob) => {
    const a = await tx.one(`SELECT * FROM assignments WHERE id = $1 FOR UPDATE`, [assignmentId]);
    if (!a || a.status !== 'accepted' || new Date(a.dispatch_deadline).getTime() > Date.now()) return;
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [a.case_id]);
    await tx.query(`UPDATE assignments SET status = 'dispatch_timeout', ended_at = dispatch_deadline WHERE id = $1`, [a.id]);
    await reopenCase(tx, c);
    caseId = a.case_id;
    await ob.event(tx, { caseId: a.case_id, vendorId: a.vendor_id, type: 'dispatch.timeout', detail: `${a.vendor_id}: no dispatch in ${clock(config.engine.dispatchMs)} — assignment revoked`, tone: 'r' });
    await ob.event(tx, { caseId: a.case_id, type: 'bot.reassign', detail: 'case released to next partner', tone: 'r' });
    await ob.notify(tx, { audience: 'vendor', recipient: a.vendor_id, caseId: a.case_id, kind: 'bad', title: 'Case reassigned to another partner', body: `No vehicle was dispatched for ${a.case_id} within ${fmtWindow(config.engine.dispatchMs)} of acceptance, so the case has been reassigned. This counts against your SLA score.` });
    await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId: c.id, kind: 'info', title: 'Your partner had to cancel', body: "We're assigning a new partner. You don't need to do anything." });
    ob.touchAssignment(a.id);
    ob.touchCase(a.case_id);
    ob.touchVendor(a.vendor_id);
  });
  if (caseId) await tryAssign(caseId);
}

/* ------------------------------------------------------------------ *
 * Movement watchdog — "the driver clicked dispatch but the vehicle isn't moving"
 *   dispatched + NOT_MOVING_WARN     → alarm on the partner's phone (repeats until it moves)
 *   dispatched + NOT_MOVING_REASSIGN → assignment ends as `no_movement`, case goes to the next partner
 * Movement = a GPS fix ≥ MOVE_THRESHOLD_M from the first fix after dispatch (see trackingService).
 * No GPS at all also counts as not moving.
 * ------------------------------------------------------------------ */
const STALL_SQL = `
  SELECT a.id FROM assignments a JOIN cases c ON c.assignment_id = a.id
   WHERE a.status = 'active' AND a.moved_at IS NULL AND c.status IN ('dispatched','enroute')
     AND a.dispatched_at < now() - make_interval(secs => $1)`;

async function warnStall(assignmentId) {
  await withOutbox(async (tx, ob) => {
    const a = await tx.one('SELECT * FROM assignments WHERE id = $1 FOR UPDATE', [assignmentId]);
    if (!a || a.status !== 'active' || a.moved_at || a.stall_warned_at) return;
    await tx.query('UPDATE assignments SET stall_warned_at = now() WHERE id = $1', [a.id]);
    const reassignAt = new Date(new Date(a.dispatched_at).getTime() + config.engine.notMovingReassignMs).toISOString();
    const left = fmtWindow(Math.max(0, new Date(reassignAt).getTime() - Date.now()));
    await ob.event(tx, { caseId: a.case_id, vendorId: a.vendor_id, type: 'vehicle.not_moving', detail: `${a.vendor_id}: no movement ${fmtWindow(config.engine.notMovingWarnMs)} after dispatch — alarm sent, reassign in ${left}`, tone: 'r' });
    await ob.notify(tx, { audience: 'vendor', recipient: a.vendor_id, caseId: a.case_id, kind: 'warn', title: 'Vehicle not moving', body: `${a.case_id}: we can't see your vehicle moving since dispatch. Start driving now — the case will be reassigned in ${left}.` });
    ob.touchAssignment(a.id);
    ob.afterCommit(() => toVendor(a.vendor_id, EVENTS.VENDOR_ALARM, { type: 'not_moving', caseId: a.case_id, assignmentId: a.id, reassignAt }));
  });
}

async function reassignStall(assignmentId) {
  let caseId = null;
  await withOutbox(async (tx, ob) => {
    const a = await tx.one('SELECT * FROM assignments WHERE id = $1 FOR UPDATE', [assignmentId]);
    if (!a || a.status !== 'active' || a.moved_at) return;
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [a.case_id]);
    if (!['dispatched', 'enroute'].includes(c.status)) return;
    await tx.query(`UPDATE assignments SET status = 'no_movement', ended_at = now() WHERE id = $1`, [a.id]);
    await reopenCase(tx, c);
    caseId = c.id;
    await ob.event(tx, { caseId: c.id, vendorId: a.vendor_id, type: 'vehicle.no_movement', detail: `${a.vendor_id}: vehicle did not move ${fmtWindow(config.engine.notMovingReassignMs)} after dispatch — assignment revoked`, tone: 'r' });
    await ob.event(tx, { caseId: c.id, type: 'bot.reassign', detail: 'searching next nearest partner', tone: 'r' });
    await ob.notify(tx, { audience: 'vendor', recipient: a.vendor_id, caseId: c.id, kind: 'bad', title: 'Case reassigned — vehicle not moving', body: `Your vehicle did not start moving after dispatching ${c.id}, so the case has been reassigned. This counts against your SLA score.` });
    await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId: c.id, kind: 'info', title: "We're assigning a new partner", body: "Your partner's vehicle didn't start moving, so we're sending someone else. You don't need to do anything." });
    ob.touchAssignment(a.id);
    ob.touchCase(c.id);
    ob.touchVendor(a.vendor_id);
  });
  if (caseId) await tryAssign(caseId);
}

/** Puts an accepted (not yet dispatched) case back into search. Caller holds the lock. */
export async function reopenCase(tx, c) {
  const times = { ...(c.times || {}) };
  for (const k of ['assigned', 'dispatched', 'enroute', 'near_incident']) delete times[k];
  await tx.query(
    `UPDATE cases SET status = 'searching', vendor_id = NULL, driver = NULL, tow_vehicle = NULL, partner_loc = NULL, partner_route = NULL, eta_min = NULL,
            times = $2::jsonb, reassign_count = reassign_count + 1, last_search_at = NULL, updated_at = now()
      WHERE id = $1`,
    [c.id, JSON.stringify(times)],
  );
}

async function flagDelays() {
  const rows = await db.many(
    `SELECT id, customer_id FROM cases
      WHERE status = 'searching' AND hold IS NULL AND NOT delayed AND created_at < now() - make_interval(secs => $1) LIMIT 50`,
    [config.engine.delayNoticeMs / 1000],
  );
  for (const r of rows) {
    await withOutbox(async (tx, ob) => {
      const upd = await tx.one(`UPDATE cases SET delayed = true, updated_at = now() WHERE id = $1 AND NOT delayed AND status = 'searching' RETURNING id`, [r.id]);
      if (!upd) return;
      await ob.event(tx, { caseId: r.id, type: 'sla.delay', detail: 'Partner search exceeding target — customer informed', tone: 'o' });
      await ob.notify(tx, { audience: 'customer', recipient: r.customer_id, caseId: r.id, kind: 'warn', title: 'This is taking longer than usual', body: "We're widening the search for a partner." });
      ob.touchCase(r.id);
    });
  }
}

/* ------------------------------------------------------------------ *
 * Sweeper loop
 * ------------------------------------------------------------------ */
let timer = null;
let running = false;
let kickRequested = false;

export async function sweep() {
  if (running) {
    kickRequested = true;
    return;
  }
  running = true;
  try {
    const offers = await db.many(`SELECT id FROM assignments WHERE status = 'offered' AND accept_deadline < now() ORDER BY accept_deadline LIMIT 50`);
    for (const { id } of offers) await expireOffer(id);

    const dispatches = await db.many(`SELECT id FROM assignments WHERE status = 'accepted' AND dispatch_deadline < now() ORDER BY dispatch_deadline LIMIT 50`);
    for (const { id } of dispatches) await expireDispatch(id);

    if (config.engine.notMovingCheck) {
      for (const { id } of await db.many(STALL_SQL, [config.engine.notMovingReassignMs / 1000])) await reassignStall(id);
      for (const { id } of await db.many(`${STALL_SQL} AND a.stall_warned_at IS NULL`, [config.engine.notMovingWarnMs / 1000])) await warnStall(id);
    }

    const waiting = await db.many(
      `SELECT c.id FROM cases c
        WHERE c.status = 'searching' AND c.hold IS NULL
          AND (c.last_search_at IS NULL OR c.last_search_at < now() - make_interval(secs => $1) OR $2)
          AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.case_id = c.id AND a.status IN ('offered','accepted','active'))
        ORDER BY c.created_at LIMIT 50`,
      [config.engine.searchRetryMs / 1000, kickRequested],
    );
    kickRequested = false;
    for (const { id } of waiting) await tryAssign(id);

    await flagDelays();

    // Automation journey: promised-ETA breaches → reassignment → escalation (lazy import: module cycle).
    const { sweepJourney } = await import('./journeyService.js');
    await sweepJourney();
    const { sweepNoResponse } = await import('./caseService.js');
    await sweepNoResponse();
  } catch (e) {
    log.error('dispatch sweep failed', e);
  } finally {
    running = false;
  }
}

/** Ask the engine to retry every waiting case now (e.g. a partner just came online). */
export function kick() {
  kickRequested = true;
  setImmediate(() => sweep());
}

export function startEngine() {
  if (timer) return;
  timer = setInterval(sweep, config.engine.tickMs);
  timer.unref?.();
  log.info(`dispatch engine started (tick ${config.engine.tickMs} ms, accept ${config.engine.acceptTimer ? `${config.engine.acceptMs / 1000}s` : 'no timer'}, dispatch ${config.engine.dispatchMs / 1000}s, ${config.engine.notMovingCheck ? `not-moving alarm ${config.engine.notMovingWarnMs / 1000}s / reassign ${config.engine.notMovingReassignMs / 1000}s` : 'not-moving check off'})`);
}

/** Stops the loop and waits for an in-flight sweep so the DB pool isn't closed underneath it. */
export async function stopEngine() {
  clearInterval(timer);
  timer = null;
  for (let i = 0; running && i < 100; i++) await new Promise((r) => setTimeout(r, 50));
}

export { Outbox };
