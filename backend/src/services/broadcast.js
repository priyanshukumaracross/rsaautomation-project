import { db } from '../db/index.js';
import { EVENTS } from '@rsa/shared';
import { toCustomer, toVendor, toCrm } from '../realtime/hub.js';
import { CASE_SELECT, toCustomerCase, toVendorCase, toCrmCase } from './serializers.js';
import { syncCaseToWhatsApp } from './botService.js';

export async function loadCase(id, exec = db) {
  return exec.one(`${CASE_SELECT} WHERE c.id = $1`, [id]);
}

export async function broadcastCase(id) {
  const c = await loadCase(id);
  if (!c) return;
  toCustomer(c.customer_id, EVENTS.CASE_UPDATE, toCustomerCase(c));
  toCrm(EVENTS.CRM_CASE, toCrmCase(c));
  if (c.assignment_row) toVendor(c.assignment_row.vendor_id, EVENTS.CASE_UPDATE, toVendorCase(c.assignment_row, c));
  // WhatsApp status update (no-op unless the bot is connected and the case has a WhatsApp number).
  syncCaseToWhatsApp(c).catch(() => {});
  // Calls for case statuses (cases booked on a call). Lazy import: voiceService imports this module.
  import('./voiceService.js').then((m) => m.syncCaseToVoice(c)).catch(() => {});
}

export async function broadcastAssignment(assignmentId) {
  const a = await db.one('SELECT * FROM assignments WHERE id = $1', [assignmentId]);
  if (!a) return;
  const c = await loadCase(a.case_id);
  if (!c) return;
  toVendor(a.vendor_id, EVENTS.CASE_UPDATE, toVendorCase(a, c));
}

export const VENDOR_PUBLIC_COLS = `id, org, ini, owner, mobile, city, city_name, state, zone, rating, status, services, caps,
  base_lat, base_lng, online, last_lat, last_lng, last_seen_at`;

export function vendorSummary(v, extra = {}) {
  return {
    id: v.id, org: v.org, ini: v.ini, owner: v.owner, mobile: v.mobile, city: v.city_name, state: v.state, zone: v.zone,
    rating: v.rating, status: v.status, services: v.services, caps: v.caps, online: v.online,
    lat: v.last_lat ?? v.base_lat, lng: v.last_lng ?? v.base_lng, base: { lat: v.base_lat, lng: v.base_lng },
    lastSeenAt: v.last_seen_at, ...extra,
  };
}

export async function broadcastVendor(id) {
  const v = await db.one(`SELECT ${VENDOR_PUBLIC_COLS},
      (SELECT count(*) FROM assignments a WHERE a.vendor_id = vendors.id AND a.status IN ('offered','accepted','active'))::int AS live
    FROM vendors WHERE id = $1`, [id]);
  if (v) toCrm(EVENTS.CRM_VENDOR, vendorSummary(v, { live: v.live }));
}
