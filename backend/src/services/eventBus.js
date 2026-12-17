/**
 * Journey events (Build Summary → "Events the CRM must publish"). Every audit row written through the Outbox is
 * mapped to the public event names below and published after COMMIT to:
 *   - in-process listeners (journeyService reacts to e.g. vendor.arrived), and
 *   - EVENT_WEBHOOK_URLS (voice orchestrator, analytics…), JSON body, signed:
 *       x-rsa-event: <name>   x-rsa-signature: t=<unix>,v1=<hex HMAC-SHA256(secret, `${t}.${body}`)>
 *
 *   case.created  case.state_changed  location.received  location.confirmed
 *   vendor.offered  vendor.accepted  vendor.declined  vendor.arrived
 *   eta.breached  eta.vendor_set  eta.vendor_missed  case.reassigned  case.escalated  case.closed
 *   interaction.started  interaction.ended  call.dropped
 */
import crypto from 'node:crypto';
import { config } from '../config.js';
import { log } from '../lib/logger.js';

export const JOURNEY_EVENTS = [
  'case.created', 'case.state_changed', 'location.received', 'location.confirmed',
  'vendor.offered', 'vendor.accepted', 'vendor.declined', 'vendor.arrived',
  'eta.breached', 'eta.vendor_set', 'eta.vendor_missed', 'case.reassigned', 'case.escalated', 'case.closed',
  'interaction.started', 'interaction.ended', 'call.dropped',
];
const DIRECT = new Set(JOURNEY_EVENTS);

/** Audit row (case_events) → public journey event names. */
export function journeyNamesFor(row) {
  const t = row.type;
  if (DIRECT.has(t)) return [t];
  switch (t) {
    case 'case.offered': return ['vendor.offered'];
    case 'case.accepted': return ['vendor.accepted', 'case.state_changed'];
    case 'case.rejected':
    case 'assignment.expired': return ['vendor.declined'];
    case 'case.cancelled': return ['case.state_changed', 'case.closed'];
    case 'status.updated': {
      const d = String(row.detail || '');
      if (/^Reached incident/i.test(d)) return ['case.state_changed', 'vendor.arrived'];
      if (/^Case completed/i.test(d)) return ['case.state_changed', 'case.closed'];
      return ['case.state_changed'];
    }
    case 'dispatch.timeout':
    case 'vehicle.no_movement':
    case 'case.released': return ['case.reassigned'];
    case 'customer.location_changed': return ['location.confirmed'];
    case 'eta.vendor': return ['eta.vendor_set']; // partner gave / revised their ETA → customer status call
    default: return [];
  }
}

const listeners = new Map();
/** In-process subscription. fn(event) — errors are logged, never thrown. */
export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name)?.delete(fn);
}

export function sign(body, secret, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

async function deliver(url, name, body, attempt = 1) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-rsa-event': name,
        ...(config.journey.webhookSecret ? { 'x-rsa-signature': sign(body, config.journey.webhookSecret) } : {}),
      },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
    if (!res.ok) log.warn(`[events] ${name} → ${url} rejected (${res.status})`);
  } catch (e) {
    // 3 attempts: now, +5 s, +30 s. Subscribers must be idempotent (event id).
    if (attempt < 3) setTimeout(() => deliver(url, name, body, attempt + 1), attempt === 1 ? 5000 : 30000).unref?.();
    else log.warn(`[events] ${name} → ${url} failed after 3 attempts: ${e.message}`);
  }
}

/** Publishes one journey event. `data` should be small (ids, state, numbers) — subscribers fetch the case. */
export function publish(name, { caseId = null, data = null, id = null, at = null } = {}) {
  const event = { id: id || crypto.randomUUID(), name, caseId, at: at || new Date().toISOString(), data };
  for (const fn of listeners.get(name) || []) {
    Promise.resolve().then(() => fn(event)).catch((e) => log.error(`[events] listener for ${name} failed`, e));
  }
  for (const fn of listeners.get('*') || []) {
    Promise.resolve().then(() => fn(event)).catch((e) => log.error('[events] * listener failed', e));
  }
  if (config.journey.webhookUrls.length) {
    const body = JSON.stringify(event);
    for (const url of config.journey.webhookUrls) deliver(url, name, body);
  }
  return event;
}

/** Called by the Outbox after COMMIT for every audit row. */
export function publishAudit(row) {
  for (const name of journeyNamesFor(row)) {
    publish(name, { caseId: row.case_id, id: `${row.id}:${name}`, at: new Date(row.created_at).toISOString(), data: { type: row.type, detail: row.detail, vendorId: row.vendor_id, ...(row.data || {}) } });
  }
}
