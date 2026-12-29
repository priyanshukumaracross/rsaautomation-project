/**
 * Case lifecycle — every state change goes through here.
 * Each operation: one transaction, row locks on the case/assignment, audit events + notifications
 * via the Outbox, realtime broadcast after commit.
 */
import { db, json } from '../db/index.js';
import { config } from '../config.js';
import {
  ISSUES, SERVICES, FLOW, SLA, priceFor, nextCaseStatus, roadKm, etaMinutes, haversineKm,
  vcrfDone, initials, normPlate, normalizeMobile, isIndianMobile, CAPS, fmtWindow,
} from '@rsa/shared';
import { route } from './routeService.js';
import { refreshPartnerRoute, invalidateVendorCases } from './trackingService.js';
import { withOutbox } from './outbox.js';
import { loadCase } from './broadcast.js';
import { toCustomerCase, toVendorCase, toCrmCase, CASE_SELECT } from './serializers.js';
import { coverageFor } from './planService.js';
import { ensureCoords, nearestWorkshop } from './geoService.js';
import * as payments from './paymentService.js';
import { tryAssign, reopenCase, findCandidates, offerInTx, kick } from './dispatchEngine.js';
import { setVendorEta } from './journeyService.js';
import { srn } from '../lib/ids.js';
import { badRequest, conflict, notFound, forbidden } from '../lib/errors.js';

const ACTOR = { customer: (id) => `customer:${id}`, vendor: (id) => `vendor:${id}`, crm: (id) => `crm:${id}` };
const fmtDur = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};
const setTime = (key) => `times = times || jsonb_build_object('${key}', now())`;

/* ================================================================== *
 * CREATE
 * ================================================================== */

/**
 * @param {number} customerId
 * @param {object} input  { vehicleId, issue, loc, drop:{kind,line1?,lat?,lng?}, description?, remarks?, txn?, method? }
 * @param {object} ctx    { source: 'app'|'crm', actor }
 */
export async function createCase(customerId, inputIn, ctx = { source: 'app' }) {
  let input = inputIn;
  const hold = input.hold ? String(input.hold).slice(0, 40) : null; // 'tech_desk' | 'emergency' | 'scheduled' | 'coverage_check' (playbook)
  const issue = ISSUES[input.issue];
  if (!issue) throw badRequest('Choose what happened.');
  const vehicle = await db.one('SELECT * FROM vehicles WHERE id = $1 AND customer_id = $2', [input.vehicleId, customerId]);
  if (!vehicle) throw notFound('Vehicle not found on your account.');
  const customer = await db.one('SELECT * FROM customers WHERE id = $1', [customerId]);

  // Resolve coordinates before opening the transaction (network calls).
  const incident = await ensureCoords({ ...input.loc });
  let drop = null;
  if (issue.tow) {
    const kind = input.drop?.kind || 'workshop';
    if (kind === 'workshop') {
      const w = await nearestWorkshop(incident, vehicle.make);
      drop = w
        ? { kind, line1: w.name, line2: w.line2, lat: w.lat, lng: w.lng, city: w.city, state: w.state }
        : { kind, line1: 'Nearest authorised workshop', line2: 'To be confirmed by the service partner', lat: incident.lat, lng: incident.lng, tbd: true };
    } else if (kind === 'home') {
      drop = await ensureCoords({ kind, line1: customer.address || 'Home', line2: [customer.city, customer.state].filter(Boolean).join(', '), lat: customer.home_lat ?? undefined, lng: customer.home_lng ?? undefined });
    } else {
      if (!input.drop?.line1) throw badRequest('Enter the drop address.');
      drop = await ensureCoords({ kind: 'custom', line1: input.drop.line1, line2: input.drop.line2 || '', lat: input.drop.lat, lng: input.drop.lng });
    }
  }

  // No route to draw when the drop is still to be decided (it sits on the incident point).
  const dropRoute = drop && !drop.tbd ? await route(incident, drop) : null;

  const result = await withOutbox(async (tx, ob) => {
    await tx.query('SELECT id FROM vehicles WHERE id = $1 FOR UPDATE', [vehicle.id]);
    const open = await tx.one(`SELECT id FROM cases WHERE vehicle_id = $1 AND status NOT IN ('completed','cancelled') LIMIT 1`, [vehicle.id]);
    if (open) throw conflict(`You already have a request in progress (${open.id}).`, 'active_case', { caseId: open.id });
    // Playbook: duplicate = same vehicle number and mobile within 24 hours → merge, do not create. The same number
    // plate can sit on two customer records (dealer + owner); an open request on it within 24 h is the same request.
    const dup = await tx.one(
      `SELECT c.id FROM cases c JOIN vehicles v ON v.id = c.vehicle_id JOIN customers cu ON cu.id = c.customer_id
        WHERE upper(regexp_replace(v.reg, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace($1, '[^A-Za-z0-9]', '', 'g'))
          AND (v.id <> $2) AND c.status NOT IN ('completed','cancelled') AND c.created_at > now() - interval '24 hours' LIMIT 1`,
      [vehicle.reg, vehicle.id],
    );
    if (dup) throw conflict(`A request for ${vehicle.reg} is already in progress (${dup.id}).`, 'active_case', { caseId: dup.id, duplicate: true });
    // Repeat dispatch within 72 h (playbook KPI; frustrated customer): link it so the agent reads the history in one line.
    const repeat = await tx.one(`SELECT id, issue FROM cases WHERE vehicle_id = $1 AND status = 'completed' AND created_at > now() - interval '72 hours' ORDER BY created_at DESC LIMIT 1`, [vehicle.id]);
    if (repeat) input = { ...input, intake: { ...(input.intake || {}), repeatOf: { caseId: repeat.id, issue: repeat.issue } } };

    const cov = await coverageFor(vehicle.id, tx);
    const seq = (await tx.one(`SELECT nextval('case_seq')::int AS n`)).n;
    const id = srn(seq);

    let paid = false;
    let amount = 0;
    let txn = null;
    let method = null;
    if (!cov.covered) {
      paid = true;
      amount = priceFor(input.issue, vehicle.kind);
      if (amount > 0) {
        if (!input.txn) throw conflict('This vehicle has no plan services left. Pay for this service to continue.', 'payment_required', { amount, reason: cov.reason });
        const p = await payments.consume(tx, { txn: input.txn, customerId, amount, purpose: 'service', refId: id });
        txn = p.txn;
        method = p.method;
      }
    }

    await tx.query(
      `INSERT INTO cases (id, customer_id, vehicle_id, plan_id, issue, service, tow, source, paid, amount, txn, pay_method,
                          incident, drop_loc, description, remarks, times, vcrf, drop_route, ext_ref, whatsapp, intake, hold, needs_attention)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16, jsonb_build_object('created', now()), '{}'::jsonb, $17::jsonb, $18, $19, $20::jsonb, $21, $22)`,
      [id, customerId, vehicle.id, cov.covered ? cov.plan.id : null, input.issue, issue.svc, issue.tow, ctx.source || 'app',
        paid, amount, txn, method, json(incident), json(drop), input.description || issue.sub, input.remarks || '', json(dropRoute),
        input.extRef || null, input.whatsapp || null, json(input.intake || null), hold, !!hold],
    );
    if (hold) {
      const HOLD_TEXT = {
        emergency: 'Emergency hold (playbook D9): safety first, a colleague releases it to dispatch',
        tech_desk: 'Hold for the technical desk (playbook D1): an expert calls the customer before dispatch',
        scheduled: 'Scheduled service (playbook SRV-SCH): nobody at the vehicle now or booked for later — a colleague confirms the time, then releases it',
        coverage_check: 'Coverage check (playbook exclusion): commercial use on a private policy — confirm a paid service (rate card) with the customer before dispatch',
      };
      await ob.event(tx, { caseId: id, type: 'case.hold', actor: 'system', detail: HOLD_TEXT[hold] || `On hold: ${hold}`, tone: 'o' });
    }
    if (input.intake?.repeatOf) await ob.event(tx, { caseId: id, type: 'case.repeat', actor: 'system', detail: `Repeat: ${input.intake.repeatOf.caseId} for this vehicle was completed in the last 72 h`, tone: 'o' });
    await ob.event(tx, {
      caseId: id, type: 'case.created', actor: ctx.actor || ACTOR.customer(customerId),
      detail: `${issue.t} · ${vehicle.make} ${vehicle.model} (${vehicle.reg}) · ${cov.covered ? `plan #${cov.plan.id}` : paid ? `paid ₹${amount}` : 'pay-per-use'}${incident.approx ? ' · location approximate' : ''}`,
      tone: 'g',
    });
    await ob.notify(tx, { audience: 'customer', recipient: customerId, caseId: id, title: 'Assistance request received', body: `Case ${id} · We're finding a partner near you.` });
    ob.touchCase(id);
    if (!hold) ob.afterCommit(() => tryAssign(id));
    return id;
  });
  return toCustomerCase(await loadCase(result));
}

/* ================================================================== *
 * CUSTOMER ACTIONS
 * ================================================================== */

async function lockOwnCase(tx, caseId, customerId) {
  const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
  if (!c || (customerId != null && c.customer_id !== customerId)) throw notFound('Case not found.');
  return c;
}

async function endLiveAssignment(tx, ob, c, status, title, body) {
  const a = await tx.one(`SELECT * FROM assignments WHERE case_id = $1 AND status IN ('offered','accepted','active') FOR UPDATE`, [c.id]);
  if (!a) return null;
  await tx.query('UPDATE assignments SET status = $2, ended_at = now() WHERE id = $1', [a.id, status]);
  await ob.notify(tx, { audience: 'vendor', recipient: a.vendor_id, caseId: c.id, kind: 'info', title, body });
  ob.touchAssignment(a.id);
  ob.touchVendor(a.vendor_id);
  return a;
}

export async function cancelCase(caseId, { by, actorId, reason, resolution = null }) {
  await withOutbox(async (tx, ob) => {
    const c = await lockOwnCase(tx, caseId, by === 'customer' ? actorId : null);
    if (['completed', 'cancelled'].includes(c.status)) throw conflict('This request is already closed.');
    if (by === 'customer' && !['searching', 'assigned', 'dispatched', 'enroute'].includes(c.status)) {
      throw conflict('Your partner has already reached you. Call us to make changes.', 'too_late');
    }
    await endLiveAssignment(tx, ob, c, 'customer', 'Case cancelled', `${c.id} was cancelled ${by === 'customer' ? 'by the customer' : 'by Across Assist'}. No further action needed.`);
    await tx.query(
      `UPDATE cases SET status = 'cancelled', cancel_reason = $2, cancelled_by = $3, needs_attention = false, hold = NULL,
              resolution = COALESCE(resolution, $4), updated_at = now(), ${setTime('cancelled')} WHERE id = $1`,
      [c.id, reason || 'Cancelled', by, resolution || 'R08'],
    );
    if (c.paid && c.txn) await payments.refund(tx, c.txn);
    await ob.event(tx, { caseId: c.id, type: 'case.cancelled', actor: by === 'customer' ? ACTOR.customer(actorId) : ACTOR.crm(actorId), detail: `${by}: ${reason || '—'}${c.paid && c.amount ? ` · refund ₹${c.amount} initiated` : ''}`, tone: 'o' });
    if (by !== 'customer') {
      await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId: c.id, kind: 'info', title: 'Your request was cancelled', body: reason || 'Call us if you still need help.' });
    }
    ob.touchCase(c.id);
  });
  return toCustomerCase(await loadCase(caseId));
}

export async function changeLocation(caseId, customerId, { line1, landmark, lat, lng }) {
  const loc = lat != null ? { line1, lat, lng } : await ensureCoords({ line1 });
  await withOutbox(async (tx, ob) => {
    const c = await lockOwnCase(tx, caseId, customerId);
    if (!['searching', 'assigned', 'dispatched', 'enroute'].includes(c.status)) throw conflict('Location can no longer be changed. Call us.');
    const incident = { ...c.incident, line1: line1 || c.incident.line1, landmark: landmark ?? c.incident.landmark, lat: loc.lat, lng: loc.lng, approx: !!loc.approx };
    await tx.query('UPDATE cases SET incident = $2::jsonb, updated_at = now() WHERE id = $1', [c.id, json(incident)]);
    await ob.event(tx, { caseId: c.id, type: 'customer.location_changed', actor: ACTOR.customer(customerId), detail: incident.line1 });
    if (c.vendor_id) await ob.notify(tx, { audience: 'vendor', recipient: c.vendor_id, caseId: c.id, kind: 'warn', title: 'Customer updated location', body: `${incident.line1}${incident.landmark ? ` · ${incident.landmark}` : ''}` });
    ob.touchCase(c.id);
  });
  return toCustomerCase(await loadCase(caseId));
}

export async function changeDrop(caseId, customerId, { line1, line2, lat, lng }) {
  const d = await ensureCoords({ line1, line2: line2 || '', lat, lng });
  await withOutbox(async (tx, ob) => {
    const c = await lockOwnCase(tx, caseId, customerId);
    if (!c.tow || ['atdrop', 'completed', 'cancelled'].includes(c.status)) throw conflict('Drop location can no longer be changed.');
    const drop = { ...(c.drop_loc || {}), kind: 'custom', line1: d.line1, line2: d.line2, lat: d.lat, lng: d.lng };
    await tx.query('UPDATE cases SET drop_loc = $2::jsonb, updated_at = now() WHERE id = $1', [c.id, json(drop)]);
    await ob.event(tx, { caseId: c.id, type: 'customer.drop_changed', actor: ACTOR.customer(customerId), detail: drop.line1 });
    if (c.vendor_id) await ob.notify(tx, { audience: 'vendor', recipient: c.vendor_id, caseId: c.id, kind: 'warn', title: 'Drop location changed', body: drop.line1 });
    ob.touchCase(c.id);
  });
  return toCustomerCase(await loadCase(caseId));
}

export async function rateCase(caseId, customerId, rating) {
  await withOutbox(async (tx, ob) => {
    const c = await lockOwnCase(tx, caseId, customerId);
    if (c.status !== 'completed') throw conflict('You can rate a service once it is completed.');
    await tx.query('UPDATE cases SET rating = $2, updated_at = now() WHERE id = $1', [c.id, rating]);
    await ob.event(tx, { caseId: c.id, vendorId: c.vendor_id, type: 'customer.rated', actor: ACTOR.customer(customerId), detail: `${rating}★`, tone: rating >= 4 ? 'g' : 'o' });
    ob.touchCase(c.id);
  });
  return toCustomerCase(await loadCase(caseId));
}

/* ================================================================== *
 * VENDOR ACTIONS
 * ================================================================== */

async function lockAssignment(tx, vendorId, caseId, statuses) {
  const a = await tx.one(
    `SELECT * FROM assignments WHERE case_id = $1 AND vendor_id = $2 ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [caseId, vendorId],
  );
  if (!a) throw notFound('Case not found.');
  if (statuses && !statuses.includes(a.status)) throw conflict('This case is no longer available for that action.', 'stale', { status: a.status });
  return a;
}

export async function vendorCaseView(vendorId, caseId) {
  const c = await loadCase(caseId);
  const a = await db.one('SELECT * FROM assignments WHERE case_id = $1 AND vendor_id = $2 ORDER BY id DESC LIMIT 1', [caseId, vendorId]);
  if (!c || !a) throw notFound('Case not found.');
  return toVendorCase(a, c);
}

export async function listVendorCases(vendorId, { sinceDays = 30 } = {}) {
  const rows = await db.many(
    // NB: the outer alias must not be `a` — CASE_SELECT uses `a` for the case's current assignment.
    `SELECT asg.*, row_to_json(x) AS case_row FROM assignments asg
       JOIN LATERAL (${CASE_SELECT} WHERE c.id = asg.case_id) x ON true
      WHERE asg.vendor_id = $1 AND (asg.offered_at > now() - make_interval(days => $2) OR asg.status IN ('offered','accepted','active'))
      ORDER BY asg.offered_at DESC LIMIT 500`,
    [vendorId, sinceDays],
  );
  return rows.map((r) => toVendorCase(r, r.case_row));
}

/**
 * @param {{ etaMin?: number }} opts  the partner's own ETA in minutes (Vendor App picker / voice). Without one (old app
 *   versions) the drive-time estimate for the offer distance is used. The customer is told this + the buffer.
 */
export async function acceptCase(vendorId, caseId, { etaMin = null, actor = null } = {}) {
  let expired = false;
  await withOutbox(async (tx, ob) => {
    const a = await lockAssignment(tx, vendorId, caseId, ['offered']);
    if (new Date(a.accept_deadline).getTime() <= Date.now()) {
      expired = true;
      return;
    }
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (c.status !== 'searching') throw conflict('This case is no longer available.', 'stale');
    const vendor = await tx.one('SELECT org FROM vendors WHERE id = $1', [vendorId]);
    const upd = await tx.one(
      `UPDATE assignments SET status = 'accepted', accepted_at = now(), dispatch_deadline = now() + make_interval(secs => $2)
        WHERE id = $1 RETURNING accepted_at, offered_at`,
      [a.id, config.engine.dispatchMs / 1000],
    );
    await tx.query(`UPDATE cases SET status = 'assigned', vendor_id = $2, needs_attention = false, delayed = false, updated_at = now(), ${setTime('assigned')} WHERE id = $1`, [caseId, vendorId]);
    const took = new Date(upd.accepted_at) - new Date(upd.offered_at);
    await ob.event(tx, { caseId, vendorId, type: 'case.accepted', actor: ACTOR.vendor(vendorId), detail: `in ${fmtDur(took)} · dispatch SLA ${fmtWindow(config.engine.dispatchMs)} started`, tone: 'g' });
    const given = Number.isFinite(Number(etaMin)) && Number(etaMin) > 0;
    const eta = await setVendorEta(tx, ob, caseId, given ? Number(etaMin) : etaMinutes(Number(a.distance_km) || 5), { reason: 'accepted', actor: actor || ACTOR.vendor(vendorId) });
    if (!given) await ob.event(tx, { caseId, vendorId, type: 'eta.vendor_estimated', detail: `No ETA given on acceptance — used the ${a.distance_km ?? '?'} km drive estimate`, tone: 'o' });
    await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, title: 'Partner assigned', body: `${vendor.org} will reach you in about ${eta.promisedEtaMin} minutes.` });
    ob.touchCase(caseId);
    ob.touchVendor(vendorId);
  });
  if (expired) {
    const { sweep } = await import('./dispatchEngine.js');
    await sweep();
    throw conflict('Time to accept has run out. The case was reassigned.', 'expired');
  }
  return vendorCaseView(vendorId, caseId);
}

export async function rejectCase(vendorId, caseId, reason) {
  await withOutbox(async (tx, ob) => {
    const a = await lockAssignment(tx, vendorId, caseId, ['offered']);
    await tx.query(`UPDATE assignments SET status = 'rejected', reason = $2, ended_at = now() WHERE id = $1`, [a.id, reason]);
    await tx.query('UPDATE cases SET updated_at = now() WHERE id = $1', [caseId]);
    await ob.event(tx, { caseId, vendorId, type: 'case.rejected', actor: ACTOR.vendor(vendorId), detail: reason, tone: 'o' });
    await ob.event(tx, { caseId, type: 'bot.reassign', detail: 'searching next nearest partner', tone: 'o' });
    ob.touchAssignment(a.id);
    ob.touchCase(caseId);
    ob.touchVendor(vendorId);
    ob.afterCommit(() => tryAssign(caseId));
  });
  return vendorCaseView(vendorId, caseId);
}

export async function releaseCase(vendorId, caseId, reason) {
  await withOutbox(async (tx, ob) => {
    const a = await lockAssignment(tx, vendorId, caseId, ['accepted']);
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    await tx.query(`UPDATE assignments SET status = 'released', reason = $2, ended_at = now() WHERE id = $1`, [a.id, reason]);
    await reopenCase(tx, c);
    await ob.event(tx, { caseId, vendorId, type: 'case.released', actor: ACTOR.vendor(vendorId), detail: reason, tone: 'o' });
    await ob.event(tx, { caseId, type: 'bot.reassign', detail: 'searching next nearest partner', tone: 'o' });
    await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, kind: 'info', title: 'Your partner had to cancel', body: "We're assigning a new partner. You don't need to do anything." });
    ob.touchAssignment(a.id);
    ob.touchCase(caseId);
    ob.touchVendor(vendorId);
    ob.afterCommit(() => tryAssign(caseId));
  });
  return vendorCaseView(vendorId, caseId);
}

export function dispatchErrors(f = {}) {
  const e = [];
  if (!f.vtype || !CAPS.some(([k]) => k === f.vtype)) e.push(['vtype', 'Choose the vehicle type you are sending']);
  const pl = String(f.plate || '').replace(/[^A-Za-z0-9]/g, '');
  if (pl.length < 6 || pl.length > 10 || !/[A-Za-z]/.test(pl) || !/\d/.test(pl)) e.push(['plate', 'Enter the vehicle registration number, e.g. HR 55 AB 2291']);
  const name = String(f.name || '').trim();
  if (!/^[A-Za-z]+( [A-Za-z]+)*$/.test(name) || name.length < 3) e.push(['name', "Enter the driver's full name (letters only)"]);
  if (!isIndianMobile(normalizeMobile(f.phone))) e.push(['phone', 'Enter a valid 10-digit mobile number']);
  return e;
}

export async function dispatchCase(vendorId, caseId, form) {
  const errs = dispatchErrors(form);
  if (errs.length) throw badRequest(errs[0][1], errs.map(([path, message]) => ({ path, message })));
  // Street route from where the vehicle is now to the customer — computed before locking anything.
  const pre = await db.one(
    `SELECT c.incident, v.base_lat, v.base_lng, v.last_lat, v.last_lng, v.last_seen_at FROM cases c, vendors v WHERE c.id = $1 AND v.id = $2`,
    [caseId, vendorId],
  );
  const fresh = pre?.last_lat != null && pre.last_seen_at && Date.now() - new Date(pre.last_seen_at).getTime() < 30 * 60_000;
  const from = pre ? (fresh ? { lat: pre.last_lat, lng: pre.last_lng } : { lat: pre.base_lat, lng: pre.base_lng }) : null;
  const rt = pre ? await route(from, pre.incident) : null;
  let expired = false;
  await withOutbox(async (tx, ob) => {
    const a = await lockAssignment(tx, vendorId, caseId, ['accepted']);
    if (new Date(a.dispatch_deadline).getTime() <= Date.now()) {
      expired = true;
      return;
    }
    const vendor = await tx.one('SELECT caps FROM vendors WHERE id = $1', [vendorId]);
    if (!(vendor.caps || []).includes(form.vtype)) throw badRequest(`${form.vtype} is not in your registered fleet.`);
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    const phone = normalizeMobile(form.phone);
    const driver = { name: form.name.trim().replace(/\s+/g, ' '), phone: `${phone.slice(0, 5)} ${phone.slice(5)}`, ini: initials(form.name) };
    const towVehicle = { plate: normPlate(form.plate), vtype: form.vtype };
    const km = rt?.km ?? roadKm(from, c.incident);
    const eta = rt?.min ?? etaMinutes(km);
    const upd = await tx.one(`UPDATE assignments SET status = 'active', dispatched_at = now(), origin_lat = NULL, origin_lng = NULL, moved_at = NULL, stall_warned_at = NULL WHERE id = $1 RETURNING dispatched_at, accepted_at`, [a.id]);
    await tx.query(
      `UPDATE cases SET status = 'dispatched', driver = $2::jsonb, tow_vehicle = $3::jsonb, partner_loc = $4::jsonb,
              distance_km = $5, eta_min = $6, partner_route = $7::jsonb, updated_at = now(), ${setTime('dispatched')} WHERE id = $1`,
      [caseId, json(driver), json(towVehicle), json({ ...from, at: new Date().toISOString(), source: 'depot' }), km, eta, json(rt ? { to: 'incident', ...rt, at: new Date().toISOString() } : null)],
    );
    await ob.event(tx, { caseId, vendorId, type: 'vehicle.dispatched', actor: ACTOR.vendor(vendorId), detail: `${towVehicle.vtype} · ${towVehicle.plate} · ${driver.name} · +91 ${driver.phone} · in ${fmtDur(new Date(upd.dispatched_at) - new Date(upd.accepted_at))}`, tone: 'g' });
    await ob.event(tx, { caseId, vendorId, type: 'tracking.started', detail: `GPS sharing with CRM + customer app · ${km} km by ${rt?.source === 'osrm' ? 'road' : 'estimate'}, ETA ~${eta} min${config.engine.notMovingCheck ? ` · vehicle must start moving within ${fmtWindow(config.engine.notMovingReassignMs)}` : ''}`, tone: 'g' });
    await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, title: 'Vehicle dispatched', body: `${driver.name} · ${towVehicle.plate} is getting ready to come to you.` });
    ob.touchCase(caseId);
    ob.afterCommit(() => invalidateVendorCases(vendorId));
  });
  if (expired) {
    const { sweep } = await import('./dispatchEngine.js');
    await sweep();
    throw conflict('Dispatch time ran out. The case was reassigned.', 'expired');
  }
  return vendorCaseView(vendorId, caseId);
}

const CUSTOMER_MSG = {
  enroute: (c, km) => ['Your partner is on the way', km != null ? `Arriving in about ${etaMinutes(km)} mins.` : 'They are on the way.'],
  reached: () => ['Your partner has reached you', 'Meet them at your vehicle.'],
  todrop: (c) => ['Your vehicle is on the way to the drop location', c.drop_loc?.line1 || ''],
  atdrop: () => ['Your vehicle has reached the drop location', 'Drop-off verified.'],
  completed: () => ['Assistance completed', 'Your VCRF will be ready shortly.'],
};

export async function advanceCase(vendorId, caseId, { force = false, finding = null } = {}) {
  await withOutbox(async (tx, ob) => {
    const a = await lockAssignment(tx, vendorId, caseId, ['active']);
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    const next = nextCaseStatus(c.status, c.tow);
    if (!next) throw conflict('This case has no further status.', 'stale');
    const step = FLOW.find((f) => f.k === next);

    // Geofence: arrival must be near the destination unless the partner overrides (then flagged).
    let flag = null;
    if (next === 'reached' || next === 'atdrop') {
      const target = next === 'reached' ? c.incident : c.drop_loc;
      const d = c.partner_loc && target ? haversineKm(c.partner_loc, target) : null;
      if (d != null && d > SLA.GEOFENCE_KM) {
        if (!force) throw conflict(`You seem to be ${d.toFixed(1)} km away`, 'geofence', { km: +d.toFixed(1), status: next });
        flag = `${step.t} marked ${d.toFixed(1)} km before geofence`;
      }
    }

    const target = next === 'enroute' || next === 'dispatched' ? c.incident : next === 'todrop' ? c.drop_loc : null;
    const km = target && c.partner_loc ? roadKm(c.partner_loc, target) : next === 'reached' || next === 'atdrop' ? 0 : null;
    const flags = flag ? [...(c.flags || []), flag] : c.flags || [];
    const done = next === 'completed';
    // Playbook: the technician finding form is mandatory before closing a case that was diagnosed by the probing flow.
    if (done && c.intake?.probe && !finding && !c.finding) throw conflict('Fill in what you found before closing the job.', 'finding_required');
    if (done && finding) {
      await tx.query('UPDATE cases SET finding = $2::jsonb, resolution = COALESCE(resolution, $3) WHERE id = $1', [caseId, json({ ...finding, at: new Date().toISOString(), by: vendorId }), deriveResolution(c, finding)]);
      const planned = c.intake?.probe?.outcome?.issues || [];
      if (finding.issueId && planned.length && !planned.includes(finding.issueId)) await ob.event(tx, { caseId, vendorId, type: 'case.mismatch', actor: ACTOR.vendor(vendorId), detail: `Technician found ${finding.issueId}; diagnosis said ${planned.join(', ')} — QA to assign a root cause`, tone: 'o' });
      if (finding.equipmentRight === false) await ob.event(tx, { caseId, vendorId, type: 'case.wrong_equipment', actor: ACTOR.vendor(vendorId), detail: `Wrong equipment: needed ${finding.equipmentNeeded || '—'}`, tone: 'o' });
    }
    const vcrfReady = vcrfDone(c.vcrf, c.tow);
    await tx.query(
      `UPDATE cases SET status = $2, flags = $3::jsonb, distance_km = $4, eta_min = $5, updated_at = now(), ${`times = times || jsonb_build_object($2::text, now())`}
              ${done ? `, completed_at = now(), vcrf_status = '${vcrfReady ? 'ready' : 'in_progress'}', resolution = COALESCE(resolution, '${c.tow ? 'R05' : 'R02'}')` : ''}
        WHERE id = $1`,
      [caseId, next, json(flags), km, km != null ? etaMinutes(km) : null],
    );
    if (done) await tx.query(`UPDATE assignments SET status = 'completed', ended_at = now() WHERE id = $1`, [a.id]);
    if (flag) await ob.event(tx, { caseId, vendorId, type: 'geofence.flag', actor: ACTOR.vendor(vendorId), detail: flag, tone: 'o' });
    await ob.event(tx, { caseId, vendorId, type: 'status.updated', actor: ACTOR.vendor(vendorId), detail: `${step.t} · customer app: “${step.cust}”`, tone: done ? 'g' : '' });
    if (done) await ob.event(tx, { caseId, vendorId, type: 'tracking.stopped', detail: 'GPS sharing ended', tone: 'g' });
    const msg = CUSTOMER_MSG[next]?.(c, km);
    if (msg) await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, title: msg[0], body: msg[1] });
    if (done) {
      await ob.notify(tx, { audience: 'vendor', recipient: vendorId, caseId, kind: 'ok', title: 'Case completed', body: vcrfReady ? `${caseId} closed. VCRF shared with the customer.` : `${caseId} closed. VCRF is pending — please complete it.` });
      if (vcrfReady) await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, title: 'Your VCRF is ready', body: `Vehicle Condition Report for ${caseId}` });
    }
    ob.touchCase(caseId);
    if (done) ob.touchVendor(vendorId);
    ob.afterCommit(() => invalidateVendorCases(vendorId));
    if (next === 'todrop' || next === 'enroute') ob.afterCommit(() => refreshPartnerRoute(caseId, { force: true }));
    if (['reached', 'atdrop', 'completed'].includes(next)) {
      await tx.query('UPDATE cases SET partner_route = NULL WHERE id = $1', [caseId]);
    }
  });
  return vendorCaseView(vendorId, caseId);
}

/* ---------------- VCRF ---------------- */

const sigOk = (s) => typeof s === 'string' && /^data:image\/(png|jpeg|svg\+xml);base64,/.test(s) && s.length < 400_000;

export async function submitVcrf(vendorId, caseId, phase, body) {
  if (!['pickup', 'drop'].includes(phase)) throw badRequest('Unknown VCRF section.');
  await withOutbox(async (tx, ob) => {
    const a = await lockAssignment(tx, vendorId, caseId, ['active', 'completed']);
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c.times?.reached) throw conflict('The VCRF unlocks when you mark “Reached incident location”.');
    if (phase === 'drop' && !c.tow) throw badRequest('This is an on-spot case — there is no drop section.');
    const vcrf = { pickup: { done: false, items: {}, photos: { inc: [], load: [] } }, drop: { done: false, items: {}, photos: { drop: [] } }, signoff: {}, ...(c.vcrf || {}) };
    if (vcrf[phase]?.done) throw conflict('This section has already been submitted.');

    const errs = [];
    const groups = phase === 'drop' ? ['drop'] : c.tow ? ['inc', 'load'] : ['inc'];
    const photos = {};
    for (const g of groups) {
      const list = Array.isArray(body.photos?.[g]) ? body.photos[g].slice(0, 4) : [];
      if (!list.length) errs.push(`At least one photo: ${g}`);
      photos[g] = list.map((p) => ({ id: String(p.id), url: `/api/media/${encodeURIComponent(String(p.id))}`, t: Number(p.t) || Date.now(), gps: String(p.gps || '') }));
    }
    const sec = { ...vcrf[phase], items: body.items && typeof body.items === 'object' ? Object.fromEntries(Object.entries(body.items).filter(([, v]) => v === true)) : {}, photos };
    if (phase === 'pickup') {
      sec.engine = String(body.engine || '').toUpperCase().trim();
      sec.chassis = String(body.chassis || '').toUpperCase().trim();
      if (!sec.engine) errs.push('Engine Number');
      if (!sec.chassis) errs.push('Chassis Number');
      if (!sigOk(body.sigCust)) errs.push('Customer Signature');
      if (!sigOk(body.sigTech)) errs.push('Technician Signature');
      sec.sigCust = body.sigCust;
      sec.sigTech = body.sigTech;
    } else {
      if (!sigOk(body.sigCust)) errs.push('Customer Signature');
      if (!sigOk(body.sigDealer)) errs.push('Dealer Signature');
      sec.sigCust = body.sigCust;
      sec.sigDealer = body.sigDealer;
    }
    const final = phase === 'drop' || !c.tow;
    if (final) {
      const so = body.signoff || {};
      if (!so.terms) errs.push('Customer acceptance of the terms');
      if (!sigOk(so.sigCust)) errs.push('Customer sign-off signature');
      if (!sigOk(so.sigTech)) errs.push('Technician sign-off signature');
      vcrf.signoff = { terms: !!so.terms, sigCust: so.sigCust, sigTech: so.sigTech, at: new Date().toISOString() };
    }
    if (errs.length) throw badRequest(`Complete these to continue: ${errs.join(', ')}`, errs.map((m) => ({ path: 'vcrf', message: m })));

    sec.done = true;
    sec.at = new Date().toISOString();
    vcrf[phase] = sec;
    const ready = vcrfDone(vcrf, c.tow);
    const status = ready ? 'ready' : 'in_progress';
    await tx.query('UPDATE cases SET vcrf = $2::jsonb, vcrf_status = $3, updated_at = now() WHERE id = $1', [caseId, json(vcrf), status]);
    const nph = Object.values(photos).reduce((s, l) => s + l.length, 0);
    await ob.event(tx, { caseId, vendorId, type: 'vcrf.submitted', actor: ACTOR.vendor(vendorId), detail: `${phase === 'drop' ? 'drop + sign-off' : c.tow ? 'pickup' : 'complete'} section · ${nph} photos · signed`, tone: 'g' });
    if (ready) {
      await ob.event(tx, { caseId, vendorId, type: 'vcrf.generated', detail: `VCRF_${caseId}.pdf · shared with customer`, tone: 'g' });
      if (c.status === 'completed') await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, title: 'Your VCRF is ready', body: `Vehicle Condition Report for ${caseId}` });
    }
    ob.touchCase(caseId);
    ob.touchAssignment(a.id);
  });
  return vendorCaseView(vendorId, caseId);
}

/* ================================================================== *
 * CRM ACTIONS
 * ================================================================== */

export async function crmCase(caseId) {
  const c = await loadCase(caseId);
  if (!c) throw notFound('Case not found.');
  return toCrmCase(c);
}

export async function crmEligibleVendors(caseId) {
  const c = await db.one('SELECT c.*, v.kind FROM cases c JOIN vehicles v ON v.id = c.vehicle_id WHERE c.id = $1', [caseId]);
  if (!c) throw notFound('Case not found.');
  const list = await findCandidates(db, c, c.kind, { ignoreOnline: true, ignoreTried: true, ignorePending: true, maxKm: 500 });
  return list.map((x) => ({ id: x.vendor.id, org: x.vendor.org, online: x.vendor.online, distanceKm: x.distanceKm, tried: x.vendor.tried, pending: x.vendor.pending }));
}

export async function crmAssign(caseId, vendorId, user) {
  const c0 = await db.one('SELECT c.*, v.kind FROM cases c JOIN vehicles v ON v.id = c.vehicle_id WHERE c.id = $1', [caseId]);
  if (!c0) throw notFound('Case not found.');
  const ranked = await findCandidates(db, c0, c0.kind, { ignoreOnline: true, ignoreTried: true, ignorePending: true, maxKm: 500 });
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    if (!['searching', 'assigned'].includes(c.status)) throw conflict('Only cases that are searching or not yet dispatched can be reassigned.');
    const vehicle = await tx.one('SELECT make, model, kind FROM vehicles WHERE id = $1', [c.vehicle_id]);
    const cand = ranked.find((x) => x.vendor.id === vendorId);
    if (!cand) throw badRequest('That partner cannot serve this case (inactive, wrong service or fleet).');
    const live = await tx.one(`SELECT * FROM assignments WHERE case_id = $1 AND status IN ('offered','accepted') FOR UPDATE`, [caseId]);
    if (live) {
      await tx.query(`UPDATE assignments SET status = 'revoked', reason = $2, ended_at = now() WHERE id = $1`, [live.id, `Reassigned by ${user.name}`]);
      await ob.notify(tx, { audience: 'vendor', recipient: live.vendor_id, caseId, kind: 'info', title: 'Case reassigned', body: `${caseId} was reassigned by Across Assist.` });
      ob.touchAssignment(live.id);
      ob.touchVendor(live.vendor_id);
      if (live.status === 'accepted') await reopenCase(tx, c);
    }
    await ob.event(tx, { caseId, type: 'crm.manual_assign', actor: ACTOR.crm(user.sub), detail: `${user.name} → ${vendorId}`, tone: '' });
    const fresh = await tx.one('SELECT * FROM cases WHERE id = $1', [caseId]);
    await offerInTx(tx, ob, fresh, vehicle, cand, { source: 'crm', actor: ACTOR.crm(user.sub) });
  });
  return crmCase(caseId);
}

export async function crmNote(caseId, user, text) {
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT id FROM cases WHERE id = $1', [caseId]);
    if (!c) throw notFound('Case not found.');
    await ob.event(tx, { caseId, type: 'crm.note', actor: ACTOR.crm(user.sub), detail: `${user.name}: ${text}` });
  });
}

export async function retrySearch(caseId) {
  await db.query(`UPDATE cases SET last_search_at = NULL WHERE id = $1 AND status = 'searching'`, [caseId]);
  kick();
}

/* ---------------- Playbook: hold release, closure codes, not responding ---------------- */

/** Technical desk / supervisor releases a held case (D1 / D9) to dispatch, optionally with a changed service. */
export async function releaseHold(caseId, user, { issue = null, note = '' } = {}) {
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    if (!c.hold) throw conflict('This case is not on hold.');
    const it = issue && ISSUES[issue] ? ISSUES[issue] : null;
    await tx.query(
      `UPDATE cases SET hold = NULL, needs_attention = false, issue = COALESCE($2, issue), service = COALESCE($3, service), tow = COALESCE($4, tow), last_search_at = NULL, updated_at = now() WHERE id = $1`,
      [caseId, it ? issue : null, it ? it.svc : null, it ? it.tow : null],
    );
    await ob.event(tx, { caseId, type: 'case.hold_released', actor: ACTOR.crm(user.sub), detail: `${user.name}: released to dispatch${it ? ` as ${it.t}` : ''}${note ? ` · ${note}` : ''}`, tone: 'g' });
    ob.touchCase(caseId);
    ob.afterCommit(() => tryAssign(caseId));
  });
  return crmCase(caseId);
}

/**
 * Resolution code (R01–R12) and the technician finding form (playbook "Technician finding form, mandatory before closure"):
 * { issueId, issueText, serviceDone, parts, customerPaid, equipmentRight, equipmentNeeded, photo, customerConfirmed, rootCause }
 */
/** Resolution code from the finding form when nobody chose one: planned service vs. what was actually done. */
export function deriveResolution(c, f = {}) {
  if (f.equipmentRight === false) return 'R07';
  const towDone = f.serviceDone ? /tow|flatbed|winch|recovery|SRV-(TOW|TFB|TFL|TEV|TYR|WFA|ACR|WIN)/i.test(f.serviceDone) : c.tow;
  if (c.tow && !towDone) return 'R06';
  if (!c.tow && towDone) return 'R04';
  if (c.tow) return 'R05';
  const planned = c.intake?.probe?.outcome?.issues || [];
  if (f.issueId && planned.length && !planned.includes(f.issueId)) return 'R03';
  return c.intake?.probe?.booking?.srv === 'SRV-PHN' ? 'R01' : 'R02';
}

export async function setResolution(caseId, actor, { resolution = null, finding = null }) {
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    resolution ||= deriveResolution(c, finding || c.finding || {});
    if (!/^R(0[1-9]|1[0-2])$/.test(resolution || '')) throw badRequest('Choose a resolution code (R01–R12).');
    await tx.query('UPDATE cases SET resolution = $2, finding = COALESCE($3::jsonb, finding), updated_at = now() WHERE id = $1', [caseId, resolution, finding ? json({ ...finding, at: new Date().toISOString(), by: actor.id }) : null]);
    const planned = c.intake?.probe?.outcome?.issues || [];
    const mismatch = finding?.issueId && planned.length && !planned.includes(finding.issueId);
    await ob.event(tx, { caseId, type: 'case.resolution', actor: actor.label, detail: `${resolution}${finding?.issueId ? ` · technician found ${finding.issueId}` : ''}${mismatch ? ` · MISMATCH with diagnosis (${planned.join(', ')}) — QA to assign a root cause` : ''}`, tone: mismatch ? 'o' : 'g' });
    ob.touchCase(caseId);
  });
  return crmCase(caseId);
}

/** Root cause (RC-01–RC-09) for a diagnosis mismatch, assigned by QA. */
export async function setRootCause(caseId, user, code) {
  if (!/^RC-0[1-9]$/.test(code || '')) throw badRequest('Choose a root-cause code (RC-01–RC-09).');
  await db.query(`UPDATE cases SET finding = COALESCE(finding, '{}'::jsonb) || jsonb_build_object('rootCause', $2::text), updated_at = now() WHERE id = $1`, [caseId, code]);
  await crmNote(caseId, user, `Root cause ${code}`);
  return crmCase(caseId);
}

/**
 * Customer not responding (playbook p. 12): three call or WhatsApp attempts over 30 minutes, then close as per SOP with an
 * SMS that keeps the case open for 24 hours. Each call records one attempt; the third (at least 30 min after the first)
 * puts the case on hold 'not_responding'; the sweep cancels it with R09 after 24 h unless the customer comes back.
 */
export async function noResponseAttempt(caseId, user, { channel = 'call' } = {}) {
  let closed = false;
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    if (['completed', 'cancelled'].includes(c.status)) throw conflict('This request is already closed.');
    const attempts = [...(c.contact_attempts || []), { at: new Date().toISOString(), channel, by: user.name }];
    const spanMin = (Date.now() - new Date(attempts[0].at).getTime()) / 60000;
    closed = attempts.length >= 3 && spanMin >= 30;
    await tx.query(`UPDATE cases SET contact_attempts = $2::jsonb, hold = CASE WHEN $3 THEN 'not_responding' ELSE hold END, needs_attention = true, updated_at = now() WHERE id = $1`, [caseId, json(attempts), closed]);
    await ob.event(tx, { caseId, type: 'case.no_response', actor: ACTOR.crm(user.sub), detail: `Attempt ${attempts.length} (${channel}) — customer not responding${closed ? ' · 3 attempts over 30 min: case paused, SMS sent, kept open 24 h' : attempts.length >= 3 ? ` · wait until ${Math.ceil(30 - spanMin)} more min have passed before closing` : ''}`, tone: 'o' });
    if (closed) {
      await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, kind: 'info', title: 'We could not reach you', body: `We tried to reach you 3 times about ${caseId}. Your request stays open for 24 hours — reply or call us and we will continue.` });
    }
    ob.touchCase(caseId);
  });
  return { ...(await crmCase(caseId)), pausedNoResponse: closed };
}

/** The customer came back (any channel) on a case paused for no response. */
export async function resumeAfterNoResponse(caseId) {
  const r = await db.one(`UPDATE cases SET hold = NULL, contact_attempts = '[]'::jsonb, last_search_at = NULL WHERE id = $1 AND hold = 'not_responding' RETURNING id`, [caseId]);
  if (r) kick();
  return !!r;
}

/** Sweep: cases paused for no response for 24 h are cancelled with R09. */
export async function sweepNoResponse() {
  const rows = await db.many(`SELECT id, contact_attempts FROM cases WHERE hold = 'not_responding' AND status NOT IN ('completed','cancelled') AND updated_at < now() - interval '24 hours' LIMIT 20`);
  for (const r of rows) await cancelCase(r.id, { by: 'crm', actorId: 0, reason: 'Customer not reachable / not at vehicle (3 attempts, kept open 24 h)', resolution: 'R09' }).catch(() => {});
}

export { toCustomerCase, forbidden };
