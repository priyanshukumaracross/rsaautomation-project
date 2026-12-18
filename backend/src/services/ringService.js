/**
 * In-app outbound calls for the online-only pilot. "Calling the customer / partner" = the chat app or the Vendor App
 * rings ("Across Assist calling…"); answering starts the ElevenLabs agent for that purpose. A ring that nobody answers
 * within VOICE_RING_SEC is marked missed — the same update is always in the chat / app as well.
 *
 *   status_update  customer: partner confirmed + ETA (vendor ETA + buffer)
 *   eta_revised    customer: partner running late, revised ETA
 *   on_the_way     customer: partner dispatched — driver, vehicle number, ETA
 *   arrival_confirm customer: partner marked "Reached" — have they met you?
 *   closure_confirm customer: partner marked the job done — is the vehicle fine? (+ rating)
 *   eta_check      partner: your ETA has passed — reached? how many more minutes?
 */
import { db, json } from '../db/index.js';
import { config } from '../config.js';
import { EVENTS } from '@rsa/shared';
import { toCustomer, toVendor } from '../realtime/hub.js';

const emit = (audience, recipient, payload) =>
  (audience === 'customer' ? toCustomer(recipient, EVENTS.VOICE_RING, payload) : toVendor(recipient, EVENTS.VOICE_RING, payload));

export const ringView = (r) => ({
  id: r.id, caseId: r.case_id, purpose: r.purpose, data: r.data || {}, status: r.status,
  createdAt: new Date(r.created_at).getTime(), expiresAt: new Date(r.expires_at).getTime(),
});

/** Rings one person about one case (replacing any call still ringing for the same case). */
export async function ring({ caseId, audience, recipient, purpose, data = null, ttlSec = config.journey.ringSec, once = false }) {
  const rec = String(recipient);
  // once: a status call (on the way / arrived / done) rings at most one time per case, however often the case is broadcast.
  if (once && (await db.one(`SELECT 1 AS x FROM voice_rings WHERE case_id = $1 AND audience = $2 AND purpose = $3 LIMIT 1`, [caseId, audience, purpose]))) return null;
  const old = await db.many(
    `UPDATE voice_rings SET status = 'cancelled' WHERE audience = $1 AND recipient = $2 AND case_id = $3 AND status = 'ringing' RETURNING id`,
    [audience, rec, caseId],
  );
  for (const o of old) emit(audience, rec, { cancelled: o.id });
  const r = await db.one(
    `INSERT INTO voice_rings (case_id, audience, recipient, purpose, data, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6::double precision)) RETURNING *`,
    [caseId, audience, rec, purpose, data ? json(data) : null, ttlSec],
  );
  const view = ringView(r);
  emit(audience, rec, { ring: view });
  return view;
}

/** Calls still ringing for this person (the app shows them when it (re)connects). */
export async function pendingRings(audience, recipient) {
  const rows = await db.many(
    `SELECT * FROM voice_rings WHERE audience = $1 AND recipient = $2 AND status = 'ringing' AND expires_at > now() ORDER BY id DESC LIMIT 5`,
    [audience, String(recipient)],
  );
  return rows.map(ringView);
}

/** Answer → the ring row (only the person it rang, only while it rings; a few seconds' grace for slow taps). */
export async function claimRing(id, audience, recipient) {
  const r = await db.one(
    `UPDATE voice_rings SET status = 'answered', answered_at = now()
      WHERE id = $1 AND audience = $2 AND recipient = $3 AND status = 'ringing' AND expires_at > now() - interval '15 seconds' RETURNING *`,
    [Number(id), audience, String(recipient)],
  );
  return r ? ringView(r) : null;
}

/** Someone wants to know when a call wasn't taken (declined / missed), e.g. to ask in the chat instead. */
let unanswered = () => {};
export const onUnanswered = (fn) => { unanswered = fn; };

export async function declineRing(id, audience, recipient) {
  const r = await db.one(
    `UPDATE voice_rings SET status = 'declined' WHERE id = $1 AND audience = $2 AND recipient = $3 AND status = 'ringing' RETURNING id, case_id, audience, purpose`,
    [Number(id), audience, String(recipient)],
  );
  if (r) unanswered({ caseId: r.case_id, audience: r.audience, purpose: r.purpose });
  return !!r;
}

/** Stops every call still ringing about a case (e.g. the partner tapped "Reached" before answering the check). */
export async function cancelRings(caseId, { audience = null, purpose = null, except = [] } = {}) {
  const rows = await db.many(
    `UPDATE voice_rings SET status = 'cancelled' WHERE case_id = $1 AND status = 'ringing'
        AND ($2::text IS NULL OR audience = $2) AND ($3::text IS NULL OR purpose = $3) AND NOT (purpose = ANY($4::text[])) RETURNING id, audience, recipient`,
    [caseId, audience, purpose, except],
  );
  for (const r of rows) emit(r.audience, r.recipient, { cancelled: r.id });
}

/** Unanswered rings → missed (called from the journey sweeper). */
export async function expireRings() {
  const rows = await db.many(`UPDATE voice_rings SET status = 'missed' WHERE status = 'ringing' AND expires_at < now() RETURNING id, case_id, audience, recipient, purpose`);
  for (const r of rows) {
    emit(r.audience, r.recipient, { cancelled: r.id });
    unanswered({ caseId: r.case_id, audience: r.audience, purpose: r.purpose });
  }
  return rows.length;
}
