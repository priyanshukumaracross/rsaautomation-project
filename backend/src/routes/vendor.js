import { Router } from 'express';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { requireRole } from '../lib/auth.js';
import { parse, z } from '../lib/validate.js';
import { notFound, badRequest, conflict } from '../lib/errors.js';
import { REJECT_REASONS, RELEASE_REASONS } from '@rsa/shared';
import * as cases from '../services/caseService.js';
import { recordVendorLocation } from '../services/trackingService.js';
import { withOutbox, serializeNotification } from '../services/outbox.js';
import { kick } from '../services/dispatchEngine.js';
import { randomId } from '../lib/ids.js';
import { startVendorWebCall, webCallsReady } from '../services/voiceService.js';
import { pendingRings, declineRing } from '../services/ringService.js';

const r = Router();
r.use(requireRole('vendor'));
const me = (req) => req.auth.sub;

r.get('/me', async (req, res) => {
  const v = await db.one('SELECT * FROM vendors WHERE id = $1', [me(req)]);
  if (!v) throw notFound('Vendor not found.');
  res.json({
    id: v.id, org: v.org, ini: v.ini, owner: v.owner, mobile: v.mobile, city: v.city, cityName: v.city_name, state: v.state,
    vtype: v.vtype, geo: v.geo, zone: v.zone, gst: v.gst, since: v.since, rating: v.rating != null ? Number(v.rating).toFixed(1) : '—',
    status: v.status, depot: v.depot, services: v.services, caps: v.caps, fleetLoc: v.fleet_loc, online: v.online,
    base: { lat: v.base_lat, lng: v.base_lng }, last: v.last_lat != null ? { lat: v.last_lat, lng: v.last_lng } : null,
    sla: {
      acceptTimer: config.engine.acceptTimer,
      acceptMs: config.engine.acceptMs,
      dispatchMs: config.engine.dispatchMs,
      notMovingCheck: config.engine.notMovingCheck,
      notMovingWarnMs: config.engine.notMovingWarnMs,
      notMovingReassignMs: config.engine.notMovingReassignMs,
      moveThresholdM: config.engine.moveThresholdM,
    },
  });
});

r.post('/online', async (req, res) => {
  const { online } = parse(z.object({ online: z.boolean() }), req.body);
  if (!online) {
    const pending = await db.one(`SELECT 1 AS x FROM assignments WHERE vendor_id = $1 AND status = 'offered' LIMIT 1`, [me(req)]);
    if (pending) throw conflict('Respond to the pending case before going offline.');
  }
  await withOutbox(async (tx, ob) => {
    await tx.query('UPDATE vendors SET online = $2, last_seen_at = now() WHERE id = $1', [me(req), online]);
    await ob.event(tx, { vendorId: me(req), type: online ? 'vendor.online' : 'vendor.offline', actor: `vendor:${me(req)}`, detail: me(req), tone: online ? 'g' : 'o' });
    ob.touchVendor(me(req));
  });
  if (online) kick();
  res.json({ online });
});

r.get('/cases', async (req, res) => {
  res.json(await cases.listVendorCases(me(req), { sinceDays: Math.min(90, Number(req.query.days) || 30) }));
});
r.get('/cases/:id', async (req, res) => res.json(await cases.vendorCaseView(me(req), req.params.id)));

// Answer an offer by talking to the voice agent in the app (online only). The agent calls vendor_decision.
r.get('/voice', (_req, res) => res.json({ available: webCallsReady('vendor') }));
r.post('/cases/:id/voice-call', async (req, res) => {
  const { ringId } = parse(z.object({ ringId: z.coerce.number().int().positive().optional() }), req.body);
  res.json(await startVendorWebCall(me(req), req.params.id, { ringId }));
});
// Arrival-check calls ring inside the Vendor App.
r.get('/rings', async (req, res) => res.json({ rings: await pendingRings('vendor', me(req)) }));
r.post('/rings/:id/decline', async (req, res) => res.json({ ok: await declineRing(req.params.id, 'vendor', me(req)) }));
r.post('/cases/:id/accept', async (req, res) => {
  const { etaMin } = parse(z.object({ etaMin: z.coerce.number().int().min(1).max(240).optional() }), req.body);
  res.json(await cases.acceptCase(me(req), req.params.id, { etaMin }));
});
r.post('/cases/:id/reject', async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(2).max(200) }), req.body);
  res.json(await cases.rejectCase(me(req), req.params.id, REJECT_REASONS.includes(reason) ? reason : `Other: ${reason}`));
});
r.post('/cases/:id/release', async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(2).max(200) }), req.body);
  res.json(await cases.releaseCase(me(req), req.params.id, RELEASE_REASONS.includes(reason) ? reason : `Other: ${reason}`));
});
r.post('/cases/:id/dispatch', async (req, res) => {
  const f = parse(z.object({ vtype: z.string(), plate: z.string(), name: z.string(), phone: z.string() }), req.body);
  res.json(await cases.dispatchCase(me(req), req.params.id, f));
});
/** Playbook technician finding form (mandatory before closure). */
const zFinding = z.object({
  issueId: z.string().trim().max(20).optional(), issueText: z.string().trim().max(300).optional(),
  serviceDone: z.string().trim().max(40), parts: z.string().trim().max(300).optional(), customerPaid: z.string().trim().max(200).optional(),
  equipmentRight: z.boolean(), equipmentNeeded: z.string().trim().max(200).optional(), photo: z.string().max(400_000).optional(),
  customerConfirmed: z.enum(['otp', 'callback', 'in_person', 'no']).optional(),
});
r.post('/cases/:id/advance', async (req, res) => {
  const { force, finding } = parse(z.object({ force: z.boolean().optional(), finding: zFinding.optional() }), req.body);
  res.json(await cases.advanceCase(me(req), req.params.id, { force: !!force, finding: finding || null }));
});
r.post('/cases/:id/vcrf/:phase', async (req, res) => {
  res.json(await cases.submitVcrf(me(req), req.params.id, req.params.phase, req.body || {}));
});

/** VCRF photo upload (already compressed + stamped on device). */
r.post('/cases/:id/media', async (req, res) => {
  const { dataUrl, group, t, gps } = parse(z.object({ dataUrl: z.string().max(2_000_000), group: z.enum(['inc', 'load', 'drop']), t: z.number().optional(), gps: z.string().max(60).optional() }), req.body);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest('Upload a JPEG, PNG or WebP photo.');
  const own = await db.one(`SELECT 1 AS x FROM assignments WHERE case_id = $1 AND vendor_id = $2 AND status IN ('active','completed')`, [req.params.id, me(req)]);
  if (!own) throw notFound('Case not found.');
  const id = randomId(12);
  await db.query('INSERT INTO media (id, case_id, mime, data, meta) VALUES ($1,$2,$3,$4,$5::jsonb)', [
    id, req.params.id, m[1], Buffer.from(m[2], 'base64'), JSON.stringify({ group, t: t || Date.now(), gps: gps || '', by: me(req) }),
  ]);
  res.status(201).json({ id, url: `/api/media/${id}`, t: t || Date.now(), gps: gps || '' });
});

/** GPS ping fallback when the socket is unavailable. */
r.post('/location', async (req, res) => {
  const p = parse(z.object({ lat: z.number(), lng: z.number(), accuracy: z.number().nullable().optional(), heading: z.number().nullable().optional(), speed: z.number().nullable().optional(), simulated: z.boolean().optional() }), req.body);
  res.json(await recordVendorLocation(me(req), p));
});

r.get('/notifications', async (req, res) => {
  const rows = await db.many(`SELECT * FROM notifications WHERE audience = 'vendor' AND recipient = $1 ORDER BY created_at DESC LIMIT 100`, [me(req)]);
  res.json(rows.map(serializeNotification));
});
r.post('/notifications/read', async (req, res) => {
  await db.query(`UPDATE notifications SET read = true WHERE audience = 'vendor' AND recipient = $1 AND NOT read`, [me(req)]);
  res.json({ ok: true });
});

export default r;
