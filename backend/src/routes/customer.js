import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole } from '../lib/auth.js';
import { parse, z, zLocation } from '../lib/validate.js';
import { notFound, badRequest } from '../lib/errors.js';
import { ISSUE_KEYS, priceFor, PLAN_PRODUCT, CUSTOMER_CANCEL_REASONS } from '@rsa/shared';
import { CASE_SELECT, toCustomerCase, vehicleView } from '../services/serializers.js';
import { plansForCustomer, renewPlan, planById } from '../services/planService.js';
import { nearestWorkshop } from '../services/geoService.js';
import { route } from '../services/routeService.js';
import * as cases from '../services/caseService.js';
import * as payments from '../services/paymentService.js';
import { withOutbox, serializeNotification } from '../services/outbox.js';

const r = Router();
r.use(requireRole('customer'));
const me = (req) => req.auth.sub;

/** Everything the app needs on launch in one round-trip. */
r.get('/me', async (req, res) => {
  const id = me(req);
  const cu = await db.one('SELECT * FROM customers WHERE id = $1', [id]);
  if (!cu) throw notFound('Account not found.');
  const [vehicles, plans, rows, unread] = await Promise.all([
    db.many('SELECT * FROM vehicles WHERE customer_id = $1 ORDER BY id', [id]),
    plansForCustomer(id),
    db.many(`${CASE_SELECT} WHERE c.customer_id = $1 ORDER BY c.created_at DESC LIMIT 200`, [id]),
    db.one(`SELECT count(*)::int AS n FROM notifications WHERE audience = 'customer' AND recipient = $1 AND NOT read`, [String(id)]),
  ]);
  const list = rows.map(toCustomerCase);
  res.json({
    user: {
      id: cu.id, first: cu.first_name, last: cu.last_name, mobile: cu.mobile, email: cu.email, city: cu.city,
      state: cu.state, pin: cu.pin, dob: cu.dob, address: cu.address, home: cu.home_lat != null ? { lat: cu.home_lat, lng: cu.home_lng } : null,
    },
    vehicles: vehicles.map((v) => ({ ...vehicleView(v), planId: v.current_plan_id })),
    plans,
    active: list.find((c) => c.state === 'active') || null,
    cases: list,
    unread: unread.n,
  });
});

r.get('/cases/:id', async (req, res) => {
  const c = await db.one(`${CASE_SELECT} WHERE c.id = $1 AND c.customer_id = $2`, [req.params.id, me(req)]);
  if (!c) throw notFound('Case not found.');
  res.json(toCustomerCase(c));
});

/** Data for rendering the generated VCRF document (photos are capability URLs). */
r.get('/cases/:id/vcrf', async (req, res) => {
  const c = await db.one(`${CASE_SELECT} WHERE c.id = $1 AND c.customer_id = $2`, [req.params.id, me(req)]);
  if (!c) throw notFound('Case not found.');
  const cu = c.customer_row;
  res.json({
    id: c.id, tow: c.tow, createdAt: c.created_at, incident: c.incident, drop: c.drop_loc, vcrf: c.vcrf, status: c.vcrf_status,
    vehicle: vehicleView(c.vehicle_row), customer: { name: `${cu.first_name} ${cu.last_name}`.trim(), mobile: cu.mobile },
    driver: c.driver,
  });
});

const zCreate = z.object({
  vehicleId: z.number().int().positive(),
  issue: z.enum(ISSUE_KEYS),
  loc: zLocation,
  drop: z.object({ kind: z.enum(['workshop', 'home', 'custom']), line1: z.string().trim().max(300).optional(), line2: z.string().max(300).optional(), lat: z.number().optional(), lng: z.number().optional() }).optional(),
  remarks: z.string().trim().max(500).optional(),
  txn: z.string().trim().max(40).optional(),
});
r.post('/cases', async (req, res) => {
  const body = parse(zCreate, req.body);
  res.status(201).json(await cases.createCase(me(req), body, { source: 'app' }));
});

r.post('/cases/:id/cancel', async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().max(200).optional() }), req.body);
  res.json(await cases.cancelCase(req.params.id, { by: 'customer', actorId: me(req), reason: reason || CUSTOMER_CANCEL_REASONS[0] }));
});

r.post('/cases/:id/location', async (req, res) => {
  const b = parse(z.object({ line1: z.string().trim().min(2).max(300), landmark: z.string().trim().max(200).optional(), lat: z.number().optional(), lng: z.number().optional() }), req.body);
  res.json(await cases.changeLocation(req.params.id, me(req), b));
});

r.post('/cases/:id/drop', async (req, res) => {
  const b = parse(z.object({ line1: z.string().trim().min(2).max(300), line2: z.string().max(300).optional(), lat: z.number().optional(), lng: z.number().optional() }), req.body);
  res.json(await cases.changeDrop(req.params.id, me(req), b));
});

r.post('/cases/:id/rate', async (req, res) => {
  const { rating } = parse(z.object({ rating: z.number().int().min(1).max(5) }), req.body);
  res.json(await cases.rateCase(req.params.id, me(req), rating));
});

/** Drop suggestions for a location: nearest (authorised) workshop + home. */
r.get('/drop-options', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const v = await db.one('SELECT make FROM vehicles WHERE id = $1 AND customer_id = $2', [Number(req.query.vehicleId), me(req)]);
  const cu = await db.one('SELECT address, city, state FROM customers WHERE id = $1', [me(req)]);
  const w = Number.isFinite(lat) && Number.isFinite(lng) ? await nearestWorkshop({ lat, lng }, v?.make) : null;
  if (w) {
    const rt = await route({ lat, lng }, w); // street distance, not straight-line
    if (rt) w.distanceKm = rt.km;
  }
  res.json({
    workshop: w ? { t: w.authorised ? 'Nearest authorised workshop' : 'Nearest workshop', d: `${w.name}, ${w.line2} · ${w.distanceKm} km`, line1: w.name, line2: w.line2, lat: w.lat, lng: w.lng } : null,
    home: cu?.address ? { t: 'Home', d: cu.address } : null,
  });
});

/* ---------------- Payments (mock gateway) & renewal ---------------- */
r.post('/payments', async (req, res) => {
  const b = parse(z.object({
    purpose: z.enum(['service', 'renewal']),
    method: z.string(),
    issue: z.enum(ISSUE_KEYS).optional(),
    vehicleId: z.number().int().optional(),
  }), req.body);
  let amount;
  if (b.purpose === 'service') {
    const v = await db.one('SELECT kind FROM vehicles WHERE id = $1 AND customer_id = $2', [b.vehicleId, me(req)]);
    if (!v || !b.issue) throw badRequest('Choose the vehicle and issue first.');
    amount = priceFor(b.issue, v.kind);
  } else amount = Math.round(PLAN_PRODUCT.price.totalPaise / 100);
  res.status(201).json(await payments.charge({ customerId: me(req), amount, purpose: b.purpose, method: b.method }));
});

r.post('/plans/:id/renew', async (req, res) => {
  const { txn } = parse(z.object({ txn: z.string().trim().min(4) }), req.body);
  const plan = await planById(Number(req.params.id));
  const own = plan && (await db.one('SELECT id FROM vehicles WHERE id = $1 AND customer_id = $2', [plan.vehicleId, me(req)]));
  if (!own) throw notFound('Plan not found.');
  const newId = await withOutbox(async (tx, ob) => {
    const id = await renewPlan(tx, { vehicleId: plan.vehicleId, txn });
    await payments.consume(tx, { txn, customerId: me(req), amount: Math.round(PLAN_PRODUCT.price.totalPaise / 100), purpose: 'renewal', refId: `plan:${id}` });
    await ob.event(tx, { type: 'plan.renewed', actor: `customer:${me(req)}`, detail: `vehicle #${plan.vehicleId} · plan #${id} · txn ${txn}`, tone: 'g' });
    await ob.notify(tx, { audience: 'customer', recipient: me(req), kind: 'ok', title: 'Plan renewed', body: 'Your new policy certificate is ready.' });
    return id;
  });
  res.status(201).json(await planById(newId));
});

/* ---------------- Notifications ---------------- */
r.get('/notifications', async (req, res) => {
  const rows = await db.many(`SELECT * FROM notifications WHERE audience = 'customer' AND recipient = $1 ORDER BY created_at DESC LIMIT 100`, [String(me(req))]);
  res.json(rows.map(serializeNotification));
});
r.post('/notifications/read', async (req, res) => {
  await db.query(`UPDATE notifications SET read = true WHERE audience = 'customer' AND recipient = $1 AND NOT read`, [String(me(req))]);
  res.json({ ok: true });
});

export default r;
