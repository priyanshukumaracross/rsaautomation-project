/**
 * RSA Assistance Automation Journey — the CRM side of "CRM is the CPU".
 *
 *   ETA promise   vendor-led. While searching, an internal promise (system ETA + 10 on-spot / 15 towing) only drives
 *                 the search SLA — the customer is NOT given a number at registration. When a partner accepts they
 *                 give their own ETA; the customer is told vendor ETA + ETA_CUSTOMER_BUFFER_MIN (10) by an outbound
 *                 status call (+ chat message).
 *   Arrival check the partner's ETA passes before "Reached" → outbound call to the partner (arrived? revised ETA?) →
 *                 revised ETA + buffer goes to the customer by call. A second miss → human. No answer → the
 *                 customer promise (+10) breaches and the rule below takes over.
 *   Breach rule   promise missed → breach #1: bot reassigns (or keeps a partner who is driving and close) and
 *                 tells the customer the new ETA. Breach #2, or the 2nd post-acceptance reassignment → human.
 *   Escalation    owner = human, task in the human queue (SLA), AI summary card, customer told a senior agent
 *                 has it. Immediate triggers (safety, asks for a human twice, verification fails twice,
 *                 misunderstood twice, abuse, legal / medical / police) come from the bots via escalate().
 *   Safety        not-safe customers are flagged Priority: Safety and a human is alerted IN PARALLEL — the bot
 *                 keeps the case.
 *   Timeline      every voice call / chat is an `interactions` row next to the case's audit events.
 *   Context       contextForPhone(): what a repeat caller's case looks like right now, for the first sentence.
 */
import crypto from 'node:crypto';
import { db, json } from '../db/index.js';
import { config } from '../config.js';
import { ISSUES, SERVICES, EVENTS, etaMinutes, normalizeMobile } from '@rsa/shared';
import { withOutbox } from './outbox.js';
import { loadCase } from './broadcast.js';
import { toCrm } from '../realtime/hub.js';
import { findCandidates, reopenCase, tryAssign } from './dispatchEngine.js';
import { invalidateVendorCases } from './trackingService.js';
import { reverseGeocode, forwardGeocodeLoose, looksLikeAddress } from './geoService.js';
import { callBot, botConfigured } from './botService.js';
import { publish, on } from './eventBus.js';
import { expireRings } from './ringService.js';
import { badRequest, notFound, conflict } from '../lib/errors.js';
import { log } from '../lib/logger.js';

const J = () => config.journey;
const PRE_ARRIVAL = ['searching', 'assigned', 'dispatched', 'enroute'];
const ACTIVE = ['searching', 'assigned', 'dispatched', 'enroute', 'reached', 'todrop', 'atdrop'];
const fullName = (cu) => `${cu?.first_name || ''} ${cu?.last_name || ''}`.trim();
const firstName = (cu) => String(cu?.first_name || '').trim().split(/\s+/)[0] || '';
const minsUntil = (t) => (t ? Math.max(0, Math.round((new Date(t).getTime() - Date.now()) / 60000)) : null);

/** Immediate escalation triggers (Build Summary → "Escalate immediately, regardless of count"). */
export const TRIGGERS = {
  eta_breach_2: 'Second ETA breach',
  reassign_2: 'Second partner reassignment',
  not_safe: 'Customer not safe',
  asked_human_twice: 'Customer asked for a human twice',
  abusive_or_distressed: 'Abusive or highly distressed customer',
  verification_failed: 'Policy verification failed twice',
  not_understood_twice: 'Bot did not understand twice',
  legal_medical_police: 'Legal, medical or police involvement',
  customer_request: 'Customer asked for a person',
  service_not_done: 'Customer says the job is not done',
  arrival_dispute: 'Customer says the partner has not arrived',
  low_csat: 'Low CSAT',
  system: 'System / API failure',
  agent: 'Raised by an agent',
};

/* ================================================================== *
 * Tokens for public links (tracking page, location share)
 * ================================================================== */
const mac = (s) => crypto.createHmac('sha256', `${config.jwtSecret}:journey`).update(s).digest('base64url').slice(0, 16);
export const trackToken = (caseId) => `${Buffer.from(caseId).toString('base64url')}.${mac(`track:${caseId}`)}`;
export function caseIdFromTrackToken(token) {
  const [b, sig] = String(token || '').split('.');
  if (!b || !sig) return null;
  const id = Buffer.from(b, 'base64url').toString();
  const want = mac(`track:${id}`);
  return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want)) ? id : null;
}
export const trackUrl = (caseId) => `${J().publicUrl}/t/${trackToken(caseId)}`;

/* ================================================================== *
 * ETA promise
 * ================================================================== */
export const bufferFor = (c) => (c.tow ? J().bufferTowMin : J().bufferOnSpotMin);

/** System ETA in minutes: the partner's live ETA if one is driving, else nearest eligible partner + allowance. */
export async function systemEta(caseId) {
  const c = await db.one('SELECT c.*, v.kind FROM cases c JOIN vehicles v ON v.id = c.vehicle_id WHERE c.id = $1', [caseId]);
  if (!c) return null;
  if (['dispatched', 'enroute'].includes(c.status) && c.eta_min != null) return { min: c.eta_min, source: 'partner_live' };
  if (c.status === 'assigned' && c.eta_min != null) return { min: c.eta_min + 2, source: 'partner_assigned' };
  try {
    const list = await findCandidates(db, c, c.kind, { ignorePending: true });
    const best = list[0];
    if (best) {
      const drive = best.etaMin ?? etaMinutes(best.distanceKm);
      return { min: drive + J().assignAllowanceMin, source: best.source === 'osrm' ? 'nearest_partner_road' : 'nearest_partner_estimate' };
    }
  } catch (e) {
    log.warn('[journey] eta estimate failed', e.message);
  }
  return { min: J().defaultBaseEtaMin, source: 'default' };
}

/**
 * Sets the customer-facing promise. Idempotent for 'created' (only the first call sets it).
 * @returns {{ promisedEtaMin, promisedBy, baseEtaMin }|null}
 */
export async function promiseEta(caseId, { reason = 'created', force = false } = {}) {
  if (!J().enabled) return null;
  const sys = await systemEta(caseId);
  if (!sys) return null;
  let out = null;
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c || !PRE_ARRIVAL.includes(c.status)) return;
    if (!force && c.base_eta_min != null) {
      out = { promisedEtaMin: c.promised_eta_min, promisedBy: c.promised_by, baseEtaMin: c.base_eta_min };
      return;
    }
    const promised = sys.min + bufferFor(c);
    const row = await tx.one(
      `UPDATE cases SET base_eta_min = $2, promised_eta_min = $3, promised_by = now() + make_interval(mins => $3), updated_at = now()
        WHERE id = $1 RETURNING promised_by`,
      [caseId, sys.min, promised],
    );
    out = { promisedEtaMin: promised, promisedBy: row.promised_by, baseEtaMin: sys.min };
    await ob.event(tx, {
      caseId, type: 'eta.promised',
      detail: `${reason === 'created' ? 'Promised' : 'New promise'}: ${promised} min (system ${sys.min} min [${sys.source.replace(/_/g, ' ')}] + ${bufferFor(c)} min buffer)`,
      data: { reason, ...out },
    });
    ob.touchCase(caseId);
  });
  return out;
}

/* ================================================================== *
 * Vendor-led ETA
 * ================================================================== */
const VENDOR_ETA_STATES = ['assigned', 'dispatched', 'enroute'];
const clampEta = (m) => Math.max(1, Math.min(240, Math.round(Number(m))));

/**
 * The partner's ETA (on acceptance, or revised on the arrival-check call) → the customer's promise is that + buffer.
 * Runs inside the caller's transaction; the audit row publishes `eta.vendor_set` after COMMIT (→ customer call).
 */
export async function setVendorEta(tx, ob, caseId, etaMin, { reason = 'accepted', actor = null } = {}) {
  const m = clampEta(etaMin);
  const buf = J().customerBufferMin;
  const promised = m + buf;
  await tx.query(
    `UPDATE cases SET vendor_eta_min = $2, vendor_eta_by = now() + make_interval(mins => $2),
            promised_eta_min = $3, promised_by = now() + make_interval(mins => $3), base_eta_min = COALESCE(base_eta_min, $2), updated_at = now()
      WHERE id = $1`,
    [caseId, m, promised],
  );
  await ob.event(tx, {
    caseId, type: 'eta.vendor', actor, tone: reason === 'accepted' ? 'g' : 'o',
    detail: `${reason === 'accepted' ? 'Partner ETA' : 'Revised partner ETA'} ${m} min → customer told ${promised} min (+${buf} min buffer)`,
    data: { reason, vendorEtaMin: m, promisedEtaMin: promised },
  });
  ob.touchCase(caseId);
  return { vendorEtaMin: m, promisedEtaMin: promised };
}

/** Same, in its own transaction (arrival-check call). */
export async function reviseVendorEta(caseId, etaMin, { actor = null } = {}) {
  let out = null;
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT status FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c || !VENDOR_ETA_STATES.includes(c.status)) return;
    out = await setVendorEta(tx, ob, caseId, etaMin, { reason: 'revised', actor });
  });
  return out;
}

/** Partner ETAs that have passed without "Reached" → `eta.vendor_missed` (→ arrival-check call) or a human. */
async function sweepVendorEta() {
  const due = await db.many(
    `UPDATE cases SET vendor_eta_by = NULL, vendor_eta_checks = vendor_eta_checks + 1, updated_at = now()
      WHERE owner = 'bot' AND vendor_eta_by IS NOT NULL AND vendor_eta_by < now() AND status = ANY($1::text[])
      RETURNING id, vendor_id, status, vendor_eta_min, vendor_eta_checks`,
    [VENDOR_ETA_STATES],
  );
  for (const c of due) {
    const human = c.vendor_eta_checks > J().vendorEtaChecks;
    await withOutbox(async (tx, ob) => {
      await ob.event(tx, {
        caseId: c.id, vendorId: c.vendor_id, type: 'eta.vendor_missed', tone: 'r',
        detail: `Partner ETA (${c.vendor_eta_min} min) passed, not reached yet (${c.status}) · ${human ? 'missed again → senior colleague' : 'arrival-check call to the partner'}`,
        data: { check: c.vendor_eta_checks, human },
      });
      ob.touchCase(c.id);
    }).catch((e) => log.warn(`[journey] vendor ETA miss ${c.id}: ${e.message}`));
    if (human) await escalate(c.id, { trigger: 'eta_breach_2', reason: `Partner missed their ETA ${c.vendor_eta_checks} times` }).catch((e) => log.error(`[journey] escalate ${c.id} failed`, e));
  }
}

/** Partner says on the arrival-check call that they can't make it → reassign now (counts as a breach). */
export const partnerCannotCome = (caseId) => handleBreach(caseId, { force: true, why: 'Partner says they cannot reach' });

/* ================================================================== *
 * Breach → reassignment → escalation
 * ================================================================== */
async function handleBreach(caseId, { force = false, why = null } = {}) {
  const c0 = await db.one(
    `SELECT c.*, a.status AS a_status, a.moved_at FROM cases c LEFT JOIN assignments a ON a.id = c.assignment_id WHERE c.id = $1`,
    [caseId],
  );
  if (!c0) return;
  const breachNo = c0.breach_count + 1;
  const escalateNow = breachNo >= J().escalateAtBreach;
  const keep = !force && !escalateNow && c0.status === 'enroute' && c0.moved_at && c0.eta_min != null && c0.eta_min <= J().keepIfEtaWithinMin;
  let action = null;
  let vendorToRefresh = null;

  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c || c.owner !== 'bot' || !PRE_ARRIVAL.includes(c.status)) return;
    if (!force && (!c.promised_by || new Date(c.promised_by).getTime() > Date.now())) return;
    await tx.query('UPDATE cases SET breach_count = breach_count + 1, promised_by = NULL, vendor_eta_by = NULL, updated_at = now() WHERE id = $1', [caseId]);
    await ob.event(tx, {
      caseId, vendorId: c.vendor_id, type: 'eta.breached', tone: 'r',
      detail: `Breach #${breachNo} · ${why || `promised ${c.promised_eta_min} min`} · ${c.vendor_id ? `partner ${c.vendor_id} (${c.status})` : 'no partner yet'}`,
      data: { breach: breachNo, status: c.status },
    });
    ob.touchCase(caseId);
    if (escalateNow) {
      action = 'escalate';
      return;
    }
    if (keep) {
      action = 'keep';
      const mins = c.eta_min + 5;
      await tx.query(`UPDATE cases SET promised_eta_min = $2, promised_by = now() + make_interval(mins => $2) WHERE id = $1`, [caseId, mins]);
      await ob.event(tx, { caseId, type: 'eta.promised', detail: `Partner is ${c.eta_min} min away and moving — kept; new promise ${mins} min`, data: { reason: 'breach_keep', promisedEtaMin: mins } });
      return;
    }
    action = 'reassign';
    const a = await tx.one(`SELECT * FROM assignments WHERE case_id = $1 AND status IN ('offered','accepted','active') FOR UPDATE`, [caseId]);
    if (a) {
      await tx.query(`UPDATE assignments SET status = 'revoked', reason = $2, ended_at = now() WHERE id = $1`, [a.id, why ? `${why} — reassigned` : 'ETA breach — reassigned']);
      await ob.notify(tx, { audience: 'vendor', recipient: a.vendor_id, caseId, kind: 'bad', title: 'Case reassigned — ETA missed', body: `${caseId} missed the promised arrival time and has been given to another partner.` });
      if (['accepted', 'active'].includes(a.status)) await reopenCase(tx, c);
      else await tx.query('UPDATE cases SET last_search_at = NULL WHERE id = $1', [caseId]);
      vendorToRefresh = a.vendor_id;
      ob.touchAssignment(a.id);
      ob.touchVendor(a.vendor_id);
    }
    await ob.event(tx, { caseId, vendorId: a?.vendor_id || null, type: 'case.reassigned', tone: 'r', detail: a ? `ETA breach — ${a.vendor_id} replaced; searching next partner` : 'ETA breach — still searching; search widened' });
    await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, kind: 'warn', title: "We're sorry for the delay", body: "We're sending you another partner and will share the new arrival time." });
  });

  if (vendorToRefresh) invalidateVendorCases(vendorToRefresh);
  if (action === 'escalate') {
    await escalate(caseId, { trigger: 'eta_breach_2', reason: `ETA breached ${breachNo} times` });
  } else if (action === 'reassign') {
    await tryAssign(caseId).catch((e) => log.warn('[journey] reassign tryAssign failed', e.message));
    await promiseEta(caseId, { reason: 'reassigned', force: true }); // internal search SLA for the next partner
    // No number yet: the new partner gives their ETA on acceptance and the customer gets a status call with it.
    await pushToCustomer(caseId, 'ETA_BREACH', { etaMinutes: null, reassigned: true });
  } else if (action === 'keep') {
    const c = await db.one('SELECT promised_eta_min FROM cases WHERE id = $1', [caseId]);
    await pushToCustomer(caseId, 'ETA_BREACH', { etaMinutes: c?.promised_eta_min ?? null, reassigned: false });
  }
}

/** Called from the dispatch sweeper. Only journey-managed cases (base_eta_min set) are touched. */
export async function sweepJourney() {
  if (!J().enabled) return;
  await sweepVendorEta().catch((e) => log.error('[journey] vendor ETA sweep failed', e));
  await expireRings().catch((e) => log.warn('[journey] ring expiry failed', e.message));
  const due = await db.many(
    `SELECT id FROM cases WHERE owner = 'bot' AND promised_by IS NOT NULL AND promised_by < now()
        AND status = ANY($1::text[]) ORDER BY promised_by LIMIT 25`,
    [PRE_ARRIVAL],
  );
  for (const { id } of due) await handleBreach(id).catch((e) => log.error(`[journey] breach ${id} failed`, e));

  const churn = await db.many(
    `SELECT id, reassign_count FROM cases WHERE owner = 'bot' AND escalated_at IS NULL AND base_eta_min IS NOT NULL
        AND reassign_count >= $1 AND status = ANY($2::text[]) LIMIT 25`,
    [J().escalateAtReassign, ACTIVE],
  );
  for (const r of churn) await escalate(r.id, { trigger: 'reassign_2', reason: `Partner reassigned ${r.reassign_count} times` }).catch((e) => log.error(`[journey] escalate ${r.id} failed`, e));
}

/* ================================================================== *
 * Human queue
 * ================================================================== */
export function taskView(t) {
  return {
    id: t.id, caseId: t.case_id, phone: t.phone, kind: t.kind, trigger: t.trigger, triggerLabel: TRIGGERS[t.trigger] || t.trigger,
    reason: t.reason, priority: t.priority, status: t.status, dueAt: t.due_at, agent: t.agent_name ? { id: t.agent_id, name: t.agent_name } : null,
    resolution: t.resolution, data: t.data, createdAt: t.created_at, closedAt: t.closed_at,
  };
}
const pushTask = (t) => t && toCrm(EVENTS.CRM_TASK, taskView(t));

/** Opens a task unless an open one of the same kind exists for the case (then it is returned, priority raised). */
async function openTask(tx, ob, { caseId = null, phone = null, kind, trigger, reason, priority = false, data = null }) {
  if (caseId) {
    const open = await tx.one(`SELECT * FROM case_tasks WHERE case_id = $1 AND kind = $2 AND status <> 'done' LIMIT 1`, [caseId, kind]);
    if (open) {
      const t = await tx.one('UPDATE case_tasks SET priority = priority OR $2, reason = $3, updated_at = now() WHERE id = $1 RETURNING *', [open.id, priority, reason || open.reason]);
      ob.emit(() => pushTask(t));
      return t;
    }
  }
  const sla = priority ? J().prioritySlaMin : J().taskSlaMin;
  const t = await tx.one(
    `INSERT INTO case_tasks (case_id, phone, kind, trigger, reason, priority, due_at, data)
     VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(mins => $7), $8::jsonb) RETURNING *`,
    [caseId, phone, kind, trigger || null, String(reason || TRIGGERS[trigger] || kind).slice(0, 500), priority, sla, json(data)],
  );
  ob.emit(() => pushTask(t));
  return t;
}

export async function createTask(input) {
  return withOutbox(async (tx, ob) => {
    const t = await openTask(tx, ob, input);
    if (input.caseId) await ob.event(tx, { caseId: input.caseId, type: 'task.opened', tone: input.priority ? 'r' : 'o', detail: `${input.kind}: ${t.reason}` });
    return taskView(t);
  });
}

/**
 * Hands the case to the human team. The bot stops outbound actions on it (breach handling, proactive pushes)
 * but every channel keeps logging to the same case.
 */
export async function escalate(caseId, { trigger = 'agent', reason = '', priority = false, actor = 'system', notifyCustomer = true, phone = null } = {}) {
  if (!caseId) {
    // No case yet (e.g. verification failed on a call) — the task carries the phone number.
    const t = await createTask({ phone: normalizeMobile(phone) || null, kind: 'escalation', trigger, reason: reason || TRIGGERS[trigger], priority });
    publish('case.escalated', { data: { trigger, reason, phone, taskId: t.id } });
    return { task: t };
  }
  let task = null;
  let already = false;
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    already = c.owner === 'human';
    await tx.query(
      `UPDATE cases SET owner = 'human', escalated_at = COALESCE(escalated_at, now()), escalation_reason = $2,
              safety = safety OR $3, updated_at = now() WHERE id = $1`,
      [caseId, String(reason || TRIGGERS[trigger] || trigger).slice(0, 300), trigger === 'not_safe'],
    );
    task = await openTask(tx, ob, { caseId, phone: c.whatsapp, kind: 'escalation', trigger, reason: reason || TRIGGERS[trigger], priority: priority || c.safety || trigger === 'not_safe' });
    await ob.event(tx, { caseId, type: 'case.escalated', actor, tone: 'r', detail: `${TRIGGERS[trigger] || trigger}${reason && reason !== TRIGGERS[trigger] ? ` — ${reason}` : ''} → human team`, data: { trigger } });
    if (!already && ACTIVE.includes(c.status)) {
      await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId, kind: 'info', title: 'A senior colleague is handling your request', body: 'They have all the details — you will not need to repeat anything.' });
    }
    ob.touchCase(caseId);
  });
  await refreshSummary(caseId, trigger).catch((e) => log.warn('[journey] summary failed', e.message));
  if (!already && notifyCustomer) await pushToCustomer(caseId, 'ESCALATED', {}, { evenIfHuman: true });
  return { task: taskView(task), already };
}

/** Not safe: Priority: Safety + a human alerted in parallel. The bot keeps the case. */
export async function flagSafety(caseId, { reason = 'Customer is not at a safe place', phone = null } = {}) {
  if (!caseId) return createTask({ phone: normalizeMobile(phone) || null, kind: 'safety', trigger: 'not_safe', reason, priority: true });
  const t = await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT id, whatsapp FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    await tx.query('UPDATE cases SET safety = true, updated_at = now() WHERE id = $1', [caseId]);
    const task = await openTask(tx, ob, { caseId, phone: c.whatsapp, kind: 'safety', trigger: 'not_safe', reason, priority: true });
    await ob.event(tx, { caseId, type: 'case.safety', tone: 'r', detail: `Priority: Safety — ${reason}. Human alerted in parallel; bot continues.` });
    ob.touchCase(caseId);
    return task;
  });
  refreshSummary(caseId, 'not_safe').catch(() => {});
  return taskView(t);
}

export async function listTasks({ status = 'open' } = {}) {
  const where = status === 'all' ? '' : status === 'open' ? `WHERE t.status <> 'done'` : `WHERE t.status = '${status === 'done' ? 'done' : 'open'}'`;
  const rows = await db.many(
    `SELECT t.*, c.status AS case_status, c.owner, c.safety, c.ai_summary, c.promised_eta_min, c.breach_count, c.reassign_count,
            cu.first_name, cu.last_name, cu.mobile, v.reg, v.make, v.model
       FROM case_tasks t
       LEFT JOIN cases c ON c.id = t.case_id
       LEFT JOIN customers cu ON cu.id = c.customer_id
       LEFT JOIN vehicles v ON v.id = c.vehicle_id
       ${where}
      ORDER BY (t.status = 'done'), t.priority DESC, t.due_at NULLS LAST, t.created_at DESC LIMIT 200`,
  );
  return rows.map((r) => ({
    ...taskView(r),
    case: r.case_id
      ? { status: r.case_status, owner: r.owner, safety: r.safety, promisedEtaMin: r.promised_eta_min, breachCount: r.breach_count, reassignCount: r.reassign_count, customer: fullName(r), mobile: r.mobile, vehicle: r.reg ? `${r.make} ${r.model} · ${r.reg}` : null }
      : null,
    summary: r.ai_summary || null,
  }));
}

export async function takeTask(id, user) {
  const t = await db.one(`UPDATE case_tasks SET status = 'taken', agent_id = $2, agent_name = $3, updated_at = now() WHERE id = $1 AND status <> 'done' RETURNING *`, [id, Number(user.sub) || null, user.name]);
  if (!t) throw conflict('This task is already closed.');
  pushTask(t);
  if (t.case_id) {
    await withOutbox(async (tx, ob) => {
      await tx.query(`UPDATE cases SET owner = 'human', updated_at = now() WHERE id = $1`, [t.case_id]);
      await ob.event(tx, { caseId: t.case_id, type: 'task.taken', actor: `crm:${user.sub}`, detail: `${user.name} took the ${t.kind} task` });
      ob.touchCase(t.case_id);
    });
  }
  return taskView(t);
}

export async function resolveTask(id, user, { resolution = '', handBack = false } = {}) {
  const t = await db.one(`UPDATE case_tasks SET status = 'done', resolution = $2, agent_id = COALESCE(agent_id, $3), agent_name = COALESCE(agent_name, $4), closed_at = now(), updated_at = now() WHERE id = $1 AND status <> 'done' RETURNING *`, [id, String(resolution).slice(0, 500), Number(user.sub) || null, user.name]);
  if (!t) throw conflict('This task is already closed.');
  pushTask(t);
  if (t.case_id) {
    await withOutbox(async (tx, ob) => {
      await ob.event(tx, { caseId: t.case_id, type: 'task.resolved', actor: `crm:${user.sub}`, tone: 'g', detail: `${user.name}: ${resolution || 'resolved'}${handBack ? ' · case handed back to the bot' : ''}` });
      ob.touchCase(t.case_id);
    });
    if (handBack) await setOwner(t.case_id, 'bot', user);
  }
  return taskView(t);
}

/** Agent hands the case back to the bot (or takes it). Handing back re-arms the ETA rule with a fresh promise. */
export async function setOwner(caseId, owner, user) {
  if (!['bot', 'human'].includes(owner)) throw badRequest('owner must be bot or human');
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT id, owner FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    await tx.query('UPDATE cases SET owner = $2, updated_at = now() WHERE id = $1', [caseId, owner]);
    await ob.event(tx, { caseId, type: 'case.owner', actor: `crm:${user.sub}`, detail: owner === 'bot' ? `${user.name} handed the case back to the bot` : `${user.name} took over the case` });
    ob.touchCase(caseId);
  });
  if (owner === 'bot') await promiseEta(caseId, { reason: 'handed_back', force: true });
}

/* ================================================================== *
 * AI case summary card
 * ================================================================== */
const MOOD_RANK = { calm: 0, happy: 0, neutral: 0, confused: 1, worried: 1, frustrated: 2, angry: 3, distressed: 3 };

function nextActionFor(c, trigger) {
  const acts = [];
  if (c.safety || trigger === 'not_safe') acts.push('Call the customer now: confirm they are safe; if anyone is hurt make sure 112 has been called. Keep the case on priority.');
  switch (trigger) {
    case 'eta_breach_2':
    case 'reassign_2':
      acts.push(c.status === 'searching'
        ? 'Assign a partner manually (premium / wider radius) or offer towing, then call the customer within 5 minutes with one firm ETA.'
        : `Call partner ${c.vendor_id} for a live position; reassign manually if they are not moving. Update the customer within 5 minutes.`);
      break;
    case 'verification_failed': acts.push('Verify the policy manually (registration or policy number), then create the case — the bot has the incident details.'); break;
    case 'not_understood_twice':
    case 'asked_human_twice':
    case 'customer_request': acts.push('Speak to the customer; start from what the bot already captured below — do not ask again.'); break;
    case 'abusive_or_distressed': acts.push('Senior agent: acknowledge, apologise with ownership, give one fact and a timeline (L-A-S-T). Do not argue.'); break;
    case 'legal_medical_police': acts.push('Involve the supervisor. Note the details; do not admit liability or promise compensation.'); break;
    case 'low_csat': acts.push('Call the customer, apologise, log the complaint and check the partner’s conduct.'); break;
    case 'service_not_done': acts.push('Re-dispatch the partner or offer towing; confirm with the customer before closing.'); break;
    case 'arrival_dispute': acts.push('Call the partner and the customer: the partner marked arrival but the customer says nobody is there.'); break;
    default: if (!acts.length) acts.push('Review the timeline and contact the customer with the next step.');
  }
  return acts;
}

export async function buildCard(caseId, trigger = null) {
  const c = await loadCase(caseId);
  if (!c) throw notFound('Case not found.');
  const [events, inter] = await Promise.all([
    db.many('SELECT type, detail, created_at FROM case_events WHERE case_id = $1 ORDER BY created_at', [caseId]),
    db.many('SELECT channel, direction, started_at, summary, sentiment, intent, drop_flag FROM interactions WHERE case_id = $1 OR (phone = $2 AND started_at > $3::timestamptz - interval \'2 hours\') ORDER BY started_at', [caseId, c.customer_row?.mobile || '', c.created_at]),
  ]);
  const cu = c.customer_row || {};
  const v = c.vehicle_row || {};
  const answers = c.intake?.answers || [];
  const ans = (re) => answers.find((a) => re.test(a.q))?.a || null;
  const KEEP = /^(case\.created|case\.offered|case\.accepted|case\.rejected|assignment\.expired|dispatch\.timeout|vehicle\.no_movement|status\.updated|eta\.|case\.reassigned|case\.escalated|case\.safety|customer\.|case\.cancelled|task\.)/;
  const timeline = [
    ...events.filter((e) => KEEP.test(e.type)).map((e) => ({ at: e.created_at, kind: e.type, text: e.detail || e.type })),
    ...inter.map((i) => ({ at: i.started_at, kind: `contact.${i.channel}`, text: `${i.channel === 'voice' ? 'Call' : 'Chat'} (${i.direction === 'out' ? 'outbound' : 'inbound'})${i.drop_flag ? ' — dropped' : ''}${i.summary ? `: ${i.summary}` : ''}` })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at)).slice(-25);
  const moods = inter.map((i) => i.sentiment).filter(Boolean);
  const worst = moods.reduce((w, m) => ((MOOD_RANK[m] ?? 1) > (MOOD_RANK[w] ?? -1) ? m : w), null);
  const card = {
    customer: {
      name: fullName(cu) || 'Customer', mobile: cu.mobile, whatsapp: c.whatsapp || null, language: c.language || c.intake?.language || null,
      policy: c.plan_row?.certificate_no || (c.paid ? 'Pay-per-use' : '—'), vehicle: `${v.make || ''} ${v.model || ''} · ${v.reg || ''}`.trim(),
      onsiteContact: c.onsite_contact || null,
    },
    incident: {
      what: `${ISSUES[c.issue]?.t || c.issue}${c.description && c.description !== ISSUES[c.issue]?.sub ? ` — ${c.description}` : ''}`,
      service: SERVICES[c.service]?.short || c.service,
      movable: ans(/mov|drive|start/i),
      safety: c.safety ? 'NOT SAFE (priority)' : c.intake?.emergency ? 'Emergency mentioned' : 'Safe / not reported',
      location: [c.incident?.line1, c.incident?.landmark].filter(Boolean).join(' · ') + (c.incident?.approx ? ' (approximate)' : ''),
    },
    status: {
      state: c.status, owner: c.owner, partner: c.vendor_row ? `${c.vendor_row.org} (${c.vendor_row.id})` : null,
      driver: c.driver?.name || null, liveEtaMin: c.eta_min ?? null, promisedEtaMin: c.promised_eta_min ?? null,
      breaches: c.breach_count, reassignments: c.reassign_count,
    },
    timeline,
    mood: { trend: moods, latest: moods[moods.length - 1] || null, worst },
    whyEscalated: trigger ? TRIGGERS[trigger] || trigger : c.escalation_reason || null,
    nextAction: nextActionFor(c, trigger),
  };
  return card;
}

function cardText(card) {
  const s = card.status;
  const bits = [
    `${card.customer.name} (${card.customer.vehicle}) — ${card.incident.what}.`,
    card.incident.movable ? `Vehicle movable: ${card.incident.movable}.` : null,
    `Location: ${card.incident.location || 'not confirmed'}. Safety: ${card.incident.safety}.`,
    `Now: ${s.state}${s.partner ? ` with ${s.partner}` : ''}${s.liveEtaMin != null ? `, ~${s.liveEtaMin} min away` : ''}; promised ${s.promisedEtaMin ?? '—'} min; ${s.breaches} breach(es), ${s.reassignments} reassignment(s).`,
    card.mood.latest ? `Mood: ${card.mood.trend.join(' → ')}.` : null,
    card.whyEscalated ? `Escalated: ${card.whyEscalated}.` : null,
    `Next: ${card.nextAction[0]}`,
  ];
  return bits.filter(Boolean).join(' ');
}

/** Builds the card, asks the bot's Claude for a tighter narrative when available, stores it on the case. */
export async function refreshSummary(caseId, trigger = null) {
  const card = await buildCard(caseId, trigger);
  let text = cardText(card);
  let engine = 'rules';
  if (botConfigured()) {
    try {
      const r = await Promise.race([callBot('POST', '/api/case-summary', { card }), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 9000))]);
      if (r?.text) {
        text = r.text;
        engine = r.engine || 'ai';
        if (Array.isArray(r.nextAction) && r.nextAction.length) card.nextAction = r.nextAction;
      }
    } catch (e) {
      log.info(`[journey] AI summary unavailable (${e.message}) — rules summary used`);
    }
  }
  const summary = { text, card, trigger, engine, generatedAt: new Date().toISOString() };
  await withOutbox(async (tx, ob) => {
    await tx.query('UPDATE cases SET ai_summary = $2::jsonb WHERE id = $1', [caseId, json(summary)]);
    ob.touchCase(caseId);
  });
  return summary;
}

/* ================================================================== *
 * Interactions (one timeline across voice, WhatsApp, web chat, app)
 * ================================================================== */
/** Playbook "customer not responding": when the customer gets back in touch, a paused case resumes. */
async function resumeNoResponse(customerId) {
  const rows = await db.many(`SELECT id FROM cases WHERE customer_id = $1 AND hold = 'not_responding' AND status NOT IN ('completed','cancelled')`, [customerId]);
  if (!rows.length) return;
  const { resumeAfterNoResponse } = await import('./caseService.js');
  for (const r of rows) {
    if (await resumeAfterNoResponse(r.id)) {
      await withOutbox(async (tx, ob) => {
        await ob.event(tx, { caseId: r.id, type: 'case.no_response_resumed', actor: 'system', detail: 'Customer got back in touch — case resumed', tone: 'g' });
        ob.touchCase(r.id);
      });
    }
  }
}

export async function logInteraction(i) {
  const phone = normalizeMobile(i.phone) || null;
  const cu = phone ? await db.one('SELECT id FROM customers WHERE mobile = $1', [phone]) : null;
  if (cu && i.direction !== 'out') await resumeNoResponse(cu.id);
  const channel = ['voice', 'whatsapp', 'web', 'app', 'sms'].includes(i.channel) ? i.channel : 'whatsapp';
  const row = await db.one(
    `INSERT INTO interactions (ext_id, case_id, customer_id, phone, channel, direction, started_at, ended_at, duration_sec, transcript,
                               recording_url, summary, sentiment, intent, drop_flag, meta)
     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz, now()),$8,$9,$10,$11,$12,$13,$14,COALESCE($15,false),$16::jsonb)
     ON CONFLICT (ext_id) DO UPDATE SET
       case_id = COALESCE(EXCLUDED.case_id, interactions.case_id), ended_at = COALESCE(EXCLUDED.ended_at, interactions.ended_at),
       duration_sec = COALESCE(EXCLUDED.duration_sec, interactions.duration_sec), transcript = COALESCE(EXCLUDED.transcript, interactions.transcript),
       recording_url = COALESCE(EXCLUDED.recording_url, interactions.recording_url), summary = COALESCE(EXCLUDED.summary, interactions.summary),
       sentiment = COALESCE(EXCLUDED.sentiment, interactions.sentiment), intent = COALESCE(EXCLUDED.intent, interactions.intent),
       drop_flag = interactions.drop_flag OR EXCLUDED.drop_flag, meta = (CASE WHEN jsonb_typeof(interactions.meta) = 'object' THEN interactions.meta ELSE '{}'::jsonb END)
         || (CASE WHEN jsonb_typeof(EXCLUDED.meta) = 'object' THEN EXCLUDED.meta ELSE '{}'::jsonb END)
     RETURNING *`,
    [i.extId || null, i.caseId || null, cu?.id || null, phone, channel, i.direction === 'out' ? 'out' : 'in', i.startedAt || null, i.endedAt || null,
      i.durationSec ?? null, i.transcript ? String(i.transcript).slice(0, 60000) : null, i.recordingUrl || null, i.summary ? String(i.summary).slice(0, 1000) : null,
      i.sentiment || null, i.intent || null, i.dropFlag ?? null, i.meta ? json(i.meta) : null],
  );
  const name = row.ended_at ? 'interaction.ended' : 'interaction.started';
  if (row.case_id) {
    await withOutbox(async (tx, ob) => {
      await ob.event(tx, { caseId: row.case_id, type: name, detail: `${channel}${row.direction === 'out' ? ' outbound' : ''}${row.duration_sec != null ? ` · ${row.duration_sec}s` : ''}${row.drop_flag ? ' · DROPPED' : ''}${row.sentiment ? ` · ${row.sentiment}` : ''}${row.summary ? ` — ${row.summary.slice(0, 160)}` : ''}`, tone: row.drop_flag ? 'o' : '', data: { interactionId: row.id, channel } });
    });
  } else {
    publish(name, { data: { interactionId: row.id, channel, phone } });
  }
  if (row.drop_flag) publish('call.dropped', { caseId: row.case_id, data: { interactionId: row.id, phone, channel } });
  return row;
}

/* ================================================================== *
 * Repeat-caller context (state-aware re-entry)
 * ================================================================== */
const STATE_LABEL = {
  searching: { en: 'assigning the nearest partner', hi: 'नज़दीकी पार्टनर असाइन हो रहा है' },
  assigned: { en: 'partner assigned', hi: 'पार्टनर असाइन हो गया है' },
  dispatched: { en: 'partner is setting off', hi: 'पार्टनर निकल रहे हैं' },
  enroute: { en: 'partner on the way', hi: 'पार्टनर रास्ते में हैं' },
  reached: { en: 'partner has reached you', hi: 'पार्टनर आपके पास पहुँच गए हैं' },
  todrop: { en: 'vehicle on the way to the workshop', hi: 'गाड़ी वर्कशॉप जा रही है' },
  atdrop: { en: 'vehicle reached the workshop', hi: 'गाड़ी वर्कशॉप पहुँच गई है' },
  completed: { en: 'completed', hi: 'पूरा हो गया' },
  cancelled: { en: 'cancelled', hi: 'रद्द' },
};

/** The customer has been asked about the finished job and answered (rating, comment, or yes / no): never ask again. */
export const feedbackDone = (c) => c.rating != null || !!c.csat_comment || c.closure_confirmed != null;

export function caseState(c) {
  const live = c.eta_min ?? null;
  const left = minsUntil(c.promised_by);
  // Vendor-led ETA: no customer-facing number until a partner has accepted and given theirs (+ buffer).
  const eta = c.status === 'searching' ? null : ['dispatched', 'enroute'].includes(c.status) && live != null ? live : left ?? c.promised_eta_min ?? null;
  const v = c.vehicle_row || {};
  return {
    caseId: c.id, state: c.status, stateLabel: STATE_LABEL[c.status] || { en: c.status, hi: c.status },
    service: ISSUES[c.issue]?.t || c.issue, vehicle: { registration: v.reg, makeModel: `${v.make || ''} ${v.model || ''}`.trim() },
    partner: c.vendor_row ? { name: c.vendor_row.org, driver: c.driver?.name || null, phone: c.driver?.phone || c.vendor_row.mobile || null, vehicleNo: c.tow_vehicle?.plate || null } : null,
    etaMinutes: eta, liveEtaMin: live, promisedEtaMin: c.promised_eta_min ?? null, promisedBy: c.promised_by ?? null,
    breachCount: c.breach_count ?? 0, reassignCount: c.reassign_count ?? 0, owner: c.owner || 'bot', safety: !!c.safety, rating: c.rating ?? null, feedbackDone: feedbackDone(c),
    location: c.incident?.line1 || null, trackingUrl: trackUrl(c.id), createdAt: c.created_at, completedAt: c.completed_at || null,
  };
}

/** Opening line for a repeat caller (female persona; voice and chat). */
export function openingFor(first, s) {
  const n = { en: first ? `${first}, ` : '', hi: first ? `${first} जी, ` : '' };
  if (!s) return null;
  const who = s.partner ? String(s.partner.driver || s.partner.name).replace(/\s+(ji|जी)$/i, '') : null;
  const eta = s.etaMinutes;
  const end = String(s.caseId || '').slice(-4); // "number ending 0082" — never the full id (it is read out badly)
  switch (s.state) {
    case 'searching':
      return {
        en: `${n.en}your request${end ? ` ending ${end}` : ''} is being worked on. As soon as a partner confirms, I'll call you with their arrival time. What can I help with?`,
        hi: `${n.hi}आपकी request${end ? ` (number ending ${end})` : ''} पर काम चल रहा है। Partner confirm होते ही मैं आपको call करके time बता दूँगी। अभी क्या मदद करूँ?`,
      };
    case 'assigned':
    case 'dispatched':
    case 'enroute':
      return {
        en: `${n.en}${who} is on the way to you${eta != null ? `, about ${eta} minutes out` : ''}. What can I help with?`,
        hi: `${n.hi}${who} आपकी तरफ़ आ रहे हैं${eta != null ? `, लगभग ${eta} मिनट में पहुँचेंगे` : ''}। बताइए, क्या मदद करूँ?`,
      };
    case 'reached':
    case 'todrop':
    case 'atdrop':
      return {
        en: `${n.en}I can see ${who || 'our partner'} ${s.state === 'reached' ? 'is with you' : s.state === 'todrop' ? 'is taking your vehicle to the workshop' : 'has dropped your vehicle at the workshop'}. What can I help with?`,
        hi: `${n.hi}मैं देख रही हूँ ${who || 'हमारे partner'} ${s.state === 'reached' ? 'आपके पास पहुँच गए हैं' : s.state === 'todrop' ? 'आपकी गाड़ी workshop ले जा रहे हैं' : 'ने गाड़ी workshop पर छोड़ दी है'}। बताइए, क्या मदद करूँ?`,
      };
    case 'completed':
      return {
        // The finished job has its own closing call / chat question. Never "was everything fine?" again here.
        en: `${n.en}what can I help you with?`,
        hi: `${n.hi}बताइए, क्या मदद करूँ?`,
      };
    default:
      return null;
  }
}

export async function contextForPhone(phone) {
  const m = normalizeMobile(phone);
  if (m.length !== 10) throw badRequest('A valid 10-digit mobile number is required.');
  const cu = await db.one('SELECT * FROM customers WHERE mobile = $1', [m]);
  if (cu) await resumeNoResponse(cu.id); // the customer wrote in: a case paused for "not responding" continues
  const [rows, inter, loc] = await Promise.all([
    cu
      ? db.many(
        `SELECT c.*, row_to_json(v) AS vehicle_row,
                CASE WHEN vd.id IS NULL THEN NULL ELSE json_build_object('id', vd.id, 'org', vd.org, 'mobile', vd.mobile) END AS vendor_row
           FROM cases c JOIN vehicles v ON v.id = c.vehicle_id LEFT JOIN vendors vd ON vd.id = c.vendor_id
          WHERE c.customer_id = $1 AND (c.status <> ALL($2::text[]) OR (c.status = 'completed' AND c.completed_at > now() - interval '24 hours'))
          ORDER BY (c.status = 'completed'), c.created_at DESC LIMIT 5`,
        [cu.id, ['completed', 'cancelled']],
      )
      : [],
    db.many(`SELECT channel, direction, started_at, summary, sentiment, intent, drop_flag, case_id FROM interactions WHERE phone = $1 ORDER BY started_at DESC LIMIT 3`, [m]),
    db.one(`SELECT token, status, address, lat, lng FROM location_requests WHERE phone = $1 AND expires_at > now() AND status IN ('sent','received') ORDER BY created_at DESC LIMIT 1`, [m]),
  ]);
  const cases = rows.map(caseState);
  const open = cases.filter((c) => c.state !== 'completed');
  const first = firstName(cu);
  const focus = open.length === 1 ? open[0] : !open.length ? cases[0] : null;
  return {
    phone: m,
    known: !!cu,
    customer: cu ? { id: cu.id, name: fullName(cu), firstName: first } : null,
    openCases: open,
    recentlyClosed: cases.filter((c) => c.state === 'completed'),
    multipleOpen: open.length > 1, // bot names each by vehicle and asks which one
    recentInteractions: inter.map((i) => ({ channel: i.channel, direction: i.direction, at: i.started_at, summary: i.summary, sentiment: i.sentiment, intent: i.intent, dropped: i.drop_flag, caseId: i.case_id })),
    pendingLocation: loc ? { token: loc.token, status: loc.status, address: loc.address } : null,
    opening: focus ? openingFor(first, focus) : null,
  };
}

/* ================================================================== *
 * Customer confirmations on WhatsApp (arrival, closure, CSAT)
 * ================================================================== */
export async function confirmArrival(caseId, yes) {
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    await tx.query('UPDATE cases SET arrival_confirmed = $2, updated_at = now() WHERE id = $1', [caseId, yes ? 'yes' : 'no']);
    await ob.event(tx, { caseId, vendorId: c.vendor_id, type: 'customer.arrival', tone: yes ? 'g' : 'r', detail: yes ? 'Customer confirmed the partner has arrived' : 'Customer says the partner has NOT arrived' });
    if (!yes && c.vendor_id) await ob.notify(tx, { audience: 'vendor', recipient: c.vendor_id, caseId, kind: 'warn', title: 'Customer cannot see you', body: `${caseId}: the customer says you have not reached them. Call the customer now.` });
    ob.touchCase(caseId);
  });
  if (!yes) await escalate(caseId, { trigger: 'arrival_dispute', priority: true, notifyCustomer: false });
}

export async function confirmClosure(caseId, yes) {
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    await tx.query('UPDATE cases SET closure_confirmed = $2, updated_at = now() WHERE id = $1', [caseId, yes ? 'yes' : 'no']);
    await ob.event(tx, { caseId, vendorId: c.vendor_id, type: 'customer.closure', tone: yes ? 'g' : 'r', detail: yes ? 'Customer confirmed the job is done' : 'Customer says the problem is NOT solved' });
    ob.touchCase(caseId);
  });
  if (!yes) await escalate(caseId, { trigger: 'service_not_done', priority: true, notifyCustomer: false });
}

/** Rating (1–5) and/or the one open question. A low score opens a follow-up task. */
export async function recordCsat(caseId, { rating = null, comment = null } = {}) {
  let low = false;
  await withOutbox(async (tx, ob) => {
    const c = await tx.one('SELECT * FROM cases WHERE id = $1 FOR UPDATE', [caseId]);
    if (!c) throw notFound('Case not found.');
    if (comment) {
      await tx.query('UPDATE cases SET csat_comment = $2, updated_at = now() WHERE id = $1', [caseId, String(comment).slice(0, 1000)]);
      await ob.event(tx, { caseId, type: 'customer.feedback', detail: `“${String(comment).slice(0, 200)}”` });
    }
    const r = rating ?? c.rating;
    if (r != null && r <= J().csatFollowUpMax) {
      low = true;
      await openTask(tx, ob, { caseId, phone: c.whatsapp, kind: 'low_csat', trigger: 'low_csat', reason: `Rated ${r}★${comment || c.csat_comment ? ` — “${String(comment || c.csat_comment).slice(0, 200)}”` : ''}` });
    }
    ob.touchCase(caseId);
  });
  if (low) refreshSummary(caseId, 'low_csat').catch(() => {});
  return { followUp: low };
}

/* ================================================================== *
 * Location share links (Stage 3)
 * ================================================================== */
export async function createLocationRequest({ phone, caseId = null, conversationId = null, send = true, lang = 'en' }) {
  const m = normalizeMobile(phone);
  if (m.length !== 10 && send) throw badRequest('A valid 10-digit mobile number is required.');
  const cu = m.length === 10 ? await db.one('SELECT id FROM customers WHERE mobile = $1', [m]) : null;
  const token = crypto.randomBytes(9).toString('base64url');
  await db.query(
    `INSERT INTO location_requests (token, phone, customer_id, case_id, conversation_id, expires_at) VALUES ($1,$2,$3,$4,$5, now() + make_interval(mins => $6))`,
    [token, m || 'unknown', cu?.id || null, caseId, conversationId, J().locationLinkTtlMin],
  );
  const url = `${J().publicUrl}/l/${token}`;
  let sent = false;
  let error = null;
  if (send && botConfigured()) {
    try {
      await callBot('POST', '/api/location-request', { phone: m, token, url, lang });
      sent = true;
    } catch (e) {
      error = e.message;
      log.warn(`[journey] location request to ${m.slice(0, 2)}XXXXXX${m.slice(-2)} not sent: ${e.message}`);
    }
  }
  return { token, url, sent, error };
}

export async function getLocationRequest(token) {
  const r = await db.one('SELECT * FROM location_requests WHERE token = $1', [token]);
  if (!r) return null;
  return { token: r.token, phone: r.phone, caseId: r.case_id, status: new Date(r.expires_at) < new Date() && r.status === 'sent' ? 'expired' : r.status, address: r.address, lat: r.lat, lng: r.lng, receivedAt: r.received_at, confirmedAt: r.confirmed_at };
}

/** The customer tapped the link (or shared a WhatsApp pin). Reverse-geocoded so the bot can read it back. */
export async function receiveLocation(token, { lat, lng, accuracy = null, address = null }) {
  const r = await db.one('SELECT * FROM location_requests WHERE token = $1', [token]);
  if (!r) throw notFound('This link is not valid.');
  if (new Date(r.expires_at) < new Date()) throw conflict('This link has expired. Please ask us for a new one.', 'expired');
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw badRequest('Location is not valid.');
  const geo = await reverseGeocode(lat, lng);
  const addr = address || [geo.line1, geo.line2].filter(Boolean).join(', ');
  await db.query(`UPDATE location_requests SET status = 'received', lat = $2, lng = $3, accuracy = $4, address = $5, received_at = now() WHERE token = $1`, [token, lat, lng, accuracy, addr]);
  publish('location.received', { caseId: r.case_id, data: { token, phone: r.phone, address: addr, conversationId: r.conversation_id } });
  return { token, address: addr, line1: geo.line1, lat, lng };
}

/** Customer said "yes, that's right" (or corrected it with a landmark, which is geocoded here). */
export async function confirmLocation(token, { landmark = null } = {}) {
  const r = await db.one('SELECT * FROM location_requests WHERE token = $1', [token]);
  if (!r) throw notFound('Location request not found.');
  let { lat, lng, address } = r;
  if (landmark) {
    const hit = looksLikeAddress(landmark) ? await forwardGeocodeLoose(landmark) : null;
    if (!hit) throw badRequest('Could not find that place — ask for a nearby landmark or the area name.');
    ({ lat, lng } = hit);
    address = [hit.line1, hit.line2].filter(Boolean).join(', ') || landmark;
  }
  if (lat == null) throw conflict('No location has been shared on this link yet.', 'not_received');
  await db.query(`UPDATE location_requests SET status = 'confirmed', lat = $2, lng = $3, address = $4, confirmed_at = now() WHERE token = $1`, [token, lat, lng, address]);
  publish('location.confirmed', { caseId: r.case_id, data: { token, address } });
  return { token, address, lat, lng };
}

/** Landmark spoken on the call (no WhatsApp / no data) → coordinates + an address to read back. */
export async function geocodeLandmark(text) {
  if (!looksLikeAddress(text)) return null;
  const hit = await forwardGeocodeLoose(text);
  return hit ? { address: [hit.line1, hit.line2].filter(Boolean).join(', '), lat: hit.lat, lng: hit.lng } : null;
}

/* ================================================================== *
 * Proactive customer messages through the bot (WhatsApp / web chat)
 * ================================================================== */
export async function pushToCustomer(caseId, status, extra = {}, { evenIfHuman = false } = {}) {
  if (!botConfigured()) return false;
  const c = await loadCase(caseId);
  if (!c) return false;
  if (c.owner === 'human' && !evenIfHuman) return false; // after takeover the bot stops outbound actions
  const phone = c.whatsapp || (config.bot.notifyAllCases ? c.customer_row?.mobile : null);
  if (!phone) return false;
  try {
    await callBot('POST', '/api/case-events', { caseId, phone, status, ...extra });
    return true;
  } catch (e) {
    log.warn(`[journey] ${status} for ${caseId} not sent: ${e.message}`);
    return false;
  }
}

/** Data the bot adds to "partner assigned": vehicle number, promised ETA, tracking link. */
export function assignmentExtras(c) {
  return {
    vehicleNo: c.tow_vehicle?.plate || null,
    promisedEtaMin: c.promised_by ? minsUntil(c.promised_by) : c.promised_eta_min ?? null,
    trackingUrl: trackUrl(c.id),
  };
}

/* ================================================================== *
 * KPIs (Build Summary → "KPIs: call drop and call quality")
 * ================================================================== */
export async function kpis({ days = 7 } = {}) {
  const [voice, cases, loc, tasks, csat, bot] = await Promise.all([
    db.one(`SELECT count(*)::int AS calls, count(*) FILTER (WHERE drop_flag)::int AS dropped,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY (meta->>'verifySecs')::numeric) AS verify_p50,
                   percentile_cont(0.9) WITHIN GROUP (ORDER BY (meta->>'latencyMsP90')::numeric) AS latency_p90
              FROM interactions WHERE channel = 'voice' AND started_at > now() - make_interval(days => $1)`, [days]),
    db.one(`SELECT count(*) FILTER (WHERE status = 'completed')::int AS closed,
                   count(*) FILTER (WHERE status = 'completed' AND escalated_at IS NULL)::int AS closed_by_bot,
                   count(*) FILTER (WHERE escalated_at IS NOT NULL)::int AS escalated,
                   count(*) FILTER (WHERE breach_count > 0)::int AS breached,
                   count(*) FILTER (WHERE base_eta_min IS NOT NULL)::int AS journey_cases,
                   count(*) FILTER (WHERE completed_at IS NOT NULL AND times ? 'reached' AND promised_eta_min IS NOT NULL
                                    AND (times->>'reached')::timestamptz <= created_at + make_interval(mins => promised_eta_min + 0))::int AS on_time
              FROM cases WHERE created_at > now() - make_interval(days => $1)`, [days]),
    db.one(`SELECT count(*)::int AS sent, count(*) FILTER (WHERE received_at IS NOT NULL)::int AS received,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM received_at - created_at)) AS confirm_p50
              FROM location_requests WHERE created_at > now() - make_interval(days => $1)`, [days]),
    db.many(`SELECT trigger, count(*)::int AS n FROM case_tasks WHERE created_at > now() - make_interval(days => $1) GROUP BY trigger ORDER BY n DESC`, [days]),
    db.one(`SELECT avg(rating)::numeric(3,2) AS avg, count(rating)::int AS n FROM cases WHERE rating IS NOT NULL AND created_at > now() - make_interval(days => $1)`, [days]),
    db.one(`SELECT count(*) FILTER (WHERE (meta->>'botDetected')::boolean)::int AS bot_detected, count(*)::int AS total,
                   count(*) FILTER (WHERE (meta->>'repeatQuestions')::int > 0)::int AS repeat_q
              FROM interactions WHERE started_at > now() - make_interval(days => $1)`, [days]),
  ]);
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return {
    days,
    callDropRate: pct(voice.dropped, voice.calls), calls: voice.calls, dropped: voice.dropped,
    latencyP90Ms: voice.latency_p90 != null ? Math.round(voice.latency_p90) : null,
    verificationP50Sec: voice.verify_p50 != null ? Math.round(voice.verify_p50) : null,
    locationConfirmP50Sec: loc.confirm_p50 != null ? Math.round(loc.confirm_p50) : null, locationLinksSent: loc.sent, locationLinksUsed: loc.received,
    containment: pct(cases.closed_by_bot, cases.closed), closed: cases.closed, escalated: cases.escalated,
    onTimeRate: pct(cases.on_time, cases.journey_cases), breached: cases.breached,
    repeatQuestionRate: pct(bot.repeat_q, bot.total), botDetectedRate: pct(bot.bot_detected, bot.total),
    csatAvg: csat.avg != null ? Number(csat.avg) : null, csatCount: csat.n,
    escalationsByTrigger: tasks.map((t) => ({ trigger: t.trigger, label: TRIGGERS[t.trigger] || t.trigger || 'other', n: t.n })),
  };
}

/* ================================================================== *
 * Reactions to journey events
 * ================================================================== */
let wired = false;
export function wireJourney() {
  if (wired) return;
  wired = true;
  // New case → promise an ETA (the bot route also awaits this so it can say the ETA on the call / chat).
  on('case.created', (e) => e.caseId && promiseEta(e.caseId).catch((err) => log.warn('[journey] promise failed', err.message)));
}
