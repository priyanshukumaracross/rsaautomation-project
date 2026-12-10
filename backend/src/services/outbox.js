/**
 * Outbox — collects side effects during a DB transaction and runs them only after COMMIT,
 * so clients never see state that was rolled back.
 *
 *   const ob = new Outbox();
 *   await db.tx(async (tx) => { ...; await ob.event(tx, {...}); ob.touchCase(id); });
 *   await ob.flush();
 */
import { db, json } from '../db/index.js';
import { toCustomer, toVendor, toCrm, toCase } from '../realtime/hub.js';
import { EVENTS } from '@rsa/shared';
import { log } from '../lib/logger.js';
import { publishAudit } from './eventBus.js';

export class Outbox {
  constructor() {
    this.cases = new Set();
    this.assignments = new Set();
    this.vendors = new Set();
    this.emits = [];
    this.after = [];
  }

  /** Audit event (inserted inside the tx, broadcast to CRM after commit). */
  async event(tx, { caseId = null, vendorId = null, type, actor = 'system', detail = '', tone = '', data = null }) {
    const row = await tx.one(
      `INSERT INTO case_events (case_id, vendor_id, type, actor, detail, tone, data)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *`,
      [caseId, vendorId, type, actor, detail, tone, json(data)],
    );
    this.emits.push(() => toCrm(EVENTS.CRM_EVENT, row));
    this.emits.push(() => publishAudit(row)); // journey events (webhooks + in-process listeners)
    return row;
  }

  /** Stored, pushed notification for a customer or vendor. */
  async notify(tx, { audience, recipient, caseId = null, kind = 'info', title, body = '' }) {
    const row = await tx.one(
      `INSERT INTO notifications (audience, recipient, case_id, kind, title, body)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [audience, String(recipient), caseId, kind, title, body],
    );
    const payload = serializeNotification(row);
    this.emits.push(() => (audience === 'customer' ? toCustomer(recipient, EVENTS.NOTIFICATION, payload) : toVendor(recipient, EVENTS.NOTIFICATION, payload)));
    return row;
  }

  touchCase(id) {
    if (id) this.cases.add(id);
  }
  touchAssignment(id) {
    if (id) this.assignments.add(id);
  }
  touchVendor(id) {
    if (id) this.vendors.add(id);
  }
  emit(fn) {
    this.emits.push(fn);
  }
  afterCommit(fn) {
    this.after.push(fn);
  }

  async flush() {
    // Lazy import avoids a module cycle (caseService → outbox → caseService).
    const { broadcastCase, broadcastAssignment, broadcastVendor } = await import('./broadcast.js');
    try {
      for (const fn of this.emits) fn();
      for (const id of this.cases) await broadcastCase(id);
      for (const id of this.assignments) await broadcastAssignment(id);
      for (const id of this.vendors) await broadcastVendor(id);
    } catch (e) {
      log.error('outbox flush failed', e);
    }
    for (const fn of this.after) {
      Promise.resolve()
        .then(fn)
        .catch((e) => log.error('afterCommit task failed', e));
    }
  }
}

export const serializeNotification = (n) => ({
  id: n.id,
  kind: n.kind,
  title: n.title,
  body: n.body,
  caseId: n.case_id,
  read: n.read,
  t: new Date(n.created_at).getTime(),
});

/** Convenience: run fn inside a transaction with an outbox, then flush. */
export async function withOutbox(fn) {
  const ob = new Outbox();
  const result = await db.tx((tx) => fn(tx, ob));
  await ob.flush();
  return result;
}

export { toCase };
