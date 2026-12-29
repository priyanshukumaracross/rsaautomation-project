import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole, requireAdmin } from '../lib/auth.js';
import { parse, z, zLocation } from '../lib/validate.js';
import { notFound, badRequest } from '../lib/errors.js';
import { ISSUE_KEYS, normalizeMobile, isIndianMobile, ACTIVE_CASE_STATUSES } from '@rsa/shared';
import { CASE_SELECT, toCrmCase, vehicleView } from '../services/serializers.js';
import { VENDOR_PUBLIC_COLS, vendorSummary } from '../services/broadcast.js';
import { plansForCustomer, listPlansAdmin, planAdminById } from '../services/planService.js';
import { createPolicy, updatePolicy } from '../services/policyService.js';
import { createVendor, updateVendor, resetVendorPassword, getVendor } from '../services/vendorService.js';
import * as cases from '../services/caseService.js';
import { trail } from '../services/trackingService.js';
import { withOutbox } from '../services/outbox.js';
import { kick } from '../services/dispatchEngine.js';
import { connectedCount } from '../realtime/hub.js';

const r = Router();
r.use(requireRole('crm'));
const user = (req) => ({ sub: req.auth.sub, name: req.auth.name, perm: req.auth.perm });

r.get('/me', (req, res) => res.json(user(req)));

/* ---------------- Dashboard ---------------- */
r.get('/dashboard', async (req, res) => {
  const [k, sla, vendors, active, events] = await Promise.all([
    db.one(`SELECT
        count(*) FILTER (WHERE status NOT IN ('completed','cancelled'))::int AS active,
        count(*) FILTER (WHERE status = 'searching')::int AS searching,
        count(*) FILTER (WHERE status = 'searching' AND needs_attention)::int AS attention,
        count(*) FILTER (WHERE status IN ('assigned','dispatched'))::int AS assigned,
        count(*) FILTER (WHERE status IN ('enroute','reached','todrop','atdrop'))::int AS on_trip,
        count(*) FILTER (WHERE status = 'completed' AND completed_at >= date_trunc('day', now()))::int AS completed_today,
        count(*) FILTER (WHERE status = 'cancelled' AND updated_at >= date_trunc('day', now()))::int AS cancelled_today,
        count(*) FILTER (WHERE created_at >= date_trunc('day', now()))::int AS created_today
      FROM cases`),
    db.one(`SELECT
        avg(extract(epoch FROM accepted_at - offered_at)) FILTER (WHERE accepted_at IS NOT NULL) AS avg_accept_s,
        avg(extract(epoch FROM dispatched_at - accepted_at)) FILTER (WHERE dispatched_at IS NOT NULL) AS avg_dispatch_s,
        count(*) FILTER (WHERE status IN ('accept_timeout','dispatch_timeout'))::int AS timeouts,
        count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
        count(*)::int AS offers,
        count(*) FILTER (WHERE accepted_at IS NOT NULL AND accepted_at - offered_at <= interval '5 minutes'
                          AND (dispatched_at IS NULL OR dispatched_at - accepted_at <= interval '10 minutes')
                          AND status NOT IN ('dispatch_timeout'))::int AS within_sla
      FROM assignments WHERE offered_at >= now() - interval '7 days'`),
    db.many(`SELECT ${VENDOR_PUBLIC_COLS},
        (SELECT count(*) FROM assignments a WHERE a.vendor_id = vendors.id AND a.status IN ('offered','accepted','active'))::int AS live
      FROM vendors ORDER BY online DESC, org`),
    db.many(`${CASE_SELECT} WHERE c.status NOT IN ('completed','cancelled') ORDER BY c.needs_attention DESC, c.created_at DESC LIMIT 200`),
    db.many('SELECT * FROM case_events ORDER BY created_at DESC LIMIT 60'),
  ]);
  res.json({
    kpis: { ...k, ...sla, sla_pct: sla.offers ? Math.round((sla.within_sla / sla.offers) * 100) : null, vendors_online: vendors.filter((v) => v.online).length, sockets: connectedCount() },
    vendors: vendors.map((v) => vendorSummary(v, { live: v.live })),
    cases: active.map(toCrmCase),
    events,
  });
});

/* ---------------- Cases ---------------- */
r.get('/cases', async (req, res) => {
  const q = parse(z.object({
    status: z.string().optional(), q: z.string().trim().max(60).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
  }), req.query);
  const where = [];
  const params = [];
  if (q.status === 'active') where.push(`c.status NOT IN ('completed','cancelled')`);
  else if (q.status === 'attention') where.push(`c.status = 'searching' AND c.needs_attention`);
  else if (q.status) {
    params.push(q.status);
    where.push(`c.status = $${params.length}`);
  }
  if (q.q) {
    params.push(`%${q.q.toLowerCase()}%`);
    const p = `$${params.length}`;
    where.push(`(lower(c.id) LIKE ${p} OR lower(v.reg) LIKE ${p} OR cu.mobile LIKE ${p} OR lower(cu.first_name || ' ' || cu.last_name) LIKE ${p} OR lower(coalesce(c.vendor_id,'')) LIKE ${p})`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  params.push(q.limit, q.offset);
  const rows = await db.many(`${CASE_SELECT} ${w} ORDER BY c.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  const total = await db.one(`SELECT count(*)::int AS n FROM cases c JOIN vehicles v ON v.id = c.vehicle_id JOIN customers cu ON cu.id = c.customer_id ${w}`, params.slice(0, -2));
  res.json({ items: rows.map(toCrmCase), total: total.n });
});

r.get('/cases/:id', async (req, res) => {
  const c = await cases.crmCase(req.params.id);
  const [assignments, events, gps] = await Promise.all([
    db.many(`SELECT a.*, v.org FROM assignments a JOIN vendors v ON v.id = a.vendor_id WHERE a.case_id = $1 ORDER BY a.offered_at`, [req.params.id]),
    db.many('SELECT * FROM case_events WHERE case_id = $1 ORDER BY created_at', [req.params.id]),
    trail(req.params.id),
  ]);
  res.json({ ...c, assignments, events, trail: gps });
});

r.get('/cases/:id/vcrf', async (req, res) => {
  const c = await db.one(`${CASE_SELECT} WHERE c.id = $1`, [req.params.id]);
  if (!c) throw notFound('Case not found.');
  const cu = c.customer_row;
  res.json({ id: c.id, tow: c.tow, createdAt: c.created_at, incident: c.incident, drop: c.drop_loc, vcrf: c.vcrf, status: c.vcrf_status, vehicle: vehicleView(c.vehicle_row), customer: { name: `${cu.first_name} ${cu.last_name}`.trim(), mobile: cu.mobile }, driver: c.driver });
});

r.get('/cases/:id/vendors', async (req, res) => res.json(await cases.crmEligibleVendors(req.params.id)));

r.post('/cases/:id/assign', async (req, res) => {
  const { vendorId } = parse(z.object({ vendorId: z.string().min(3) }), req.body);
  res.json(await cases.crmAssign(req.params.id, vendorId, user(req)));
});
r.post('/cases/:id/cancel', async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(200) }), req.body);
  await cases.cancelCase(req.params.id, { by: 'crm', actorId: req.auth.sub, reason });
  res.json(await cases.crmCase(req.params.id));
});
r.post('/cases/:id/note', async (req, res) => {
  const { text } = parse(z.object({ text: z.string().trim().min(1).max(500) }), req.body);
  await cases.crmNote(req.params.id, user(req), text);
  res.json({ ok: true });
});
const ACTOR_CRM = (u) => `crm:${u.sub}`;
// ---- Playbook operations
r.post('/cases/:id/release-hold', async (req, res) => {
  const b = parse(z.object({ issue: z.enum(ISSUE_KEYS).optional(), note: z.string().trim().max(300).optional() }), req.body || {});
  res.json(await cases.releaseHold(req.params.id, user(req), b));
});
r.post('/cases/:id/resolution', async (req, res) => {
  const b = parse(z.object({
    resolution: z.string().regex(/^R(0[1-9]|1[0-2])$/).optional(),
    finding: z.object({
      issueId: z.string().max(20).optional(), issueText: z.string().max(300).optional(), serviceDone: z.string().max(40).optional(), parts: z.string().max(300).optional(),
      customerPaid: z.string().max(200).optional(), equipmentRight: z.boolean().optional(), equipmentNeeded: z.string().max(200).optional(), customerConfirmed: z.string().max(20).optional(),
    }).optional(),
  }), req.body || {});
  const u = user(req);
  res.json(await cases.setResolution(req.params.id, { id: u.sub, label: ACTOR_CRM(u) }, b));
});
r.post('/cases/:id/root-cause', async (req, res) => {
  const { code } = parse(z.object({ code: z.string().regex(/^RC-0[1-9]$/) }), req.body || {});
  res.json(await cases.setRootCause(req.params.id, user(req), code));
});
r.post('/cases/:id/no-response', async (req, res) => {
  const { channel } = parse(z.object({ channel: z.enum(['call', 'whatsapp', 'sms']).default('call') }), req.body || {});
  res.json(await cases.noResponseAttempt(req.params.id, user(req), { channel }));
});
r.post('/cases/:id/retry', async (req, res) => {
  await cases.retrySearch(req.params.id);
  res.json({ ok: true });
});

/** Call-centre case creation on behalf of a customer. */
r.post('/cases', async (req, res) => {
  const b = parse(z.object({
    customerId: z.number().int(), vehicleId: z.number().int(), issue: z.enum(ISSUE_KEYS), loc: zLocation,
    drop: z.object({ kind: z.enum(['workshop', 'home', 'custom']), line1: z.string().optional(), lat: z.number().optional(), lng: z.number().optional() }).optional(),
    remarks: z.string().max(500).optional(), description: z.string().max(500).optional(),
  }), req.body);
  const created = await cases.createCase(b.customerId, b, { source: 'crm', actor: `crm:${req.auth.sub}` });
  res.status(201).json(await cases.crmCase(created.id));
});

/* ---------------- Events ---------------- */
r.get('/events', async (req, res) => {
  const limit = Math.min(500, Number(req.query.limit) || 100);
  res.json(await db.many('SELECT * FROM case_events ORDER BY created_at DESC LIMIT $1', [limit]));
});

/* ---------------- Vendors ---------------- */
r.get('/vendors', async (req, res) => {
  const rows = await db.many(`SELECT ${VENDOR_PUBLIC_COLS},
      (SELECT count(*) FROM assignments a WHERE a.vendor_id = vendors.id AND a.status IN ('offered','accepted','active'))::int AS live,
      (SELECT count(*) FROM assignments a WHERE a.vendor_id = vendors.id AND a.offered_at > now() - interval '30 days')::int AS offers_30d,
      (SELECT count(*) FROM assignments a WHERE a.vendor_id = vendors.id AND a.status = 'completed' AND a.offered_at > now() - interval '30 days')::int AS completed_30d,
      (SELECT count(*) FROM assignments a WHERE a.vendor_id = vendors.id AND a.status IN ('accept_timeout','dispatch_timeout') AND a.offered_at > now() - interval '30 days')::int AS timeouts_30d,
      (SELECT round(avg(extract(epoch FROM a.accepted_at - a.offered_at))) FROM assignments a WHERE a.vendor_id = vendors.id AND a.accepted_at IS NOT NULL AND a.offered_at > now() - interval '30 days')::int AS avg_accept_s
    FROM vendors ORDER BY org`);
  res.json(rows.map((v) => vendorSummary(v, { live: v.live, offers30d: v.offers_30d, completed30d: v.completed_30d, timeouts30d: v.timeouts_30d, avgAcceptS: v.avg_accept_s })));
});

const zVendor = z.object({
  id: z.string().trim().regex(/^VND-\d{3,6}$/i, 'Vendor ID looks like VND-1234').optional().or(z.literal('').transform(() => undefined)),
  org: z.string().trim().min(3, 'Company name is required').max(120),
  owner: z.string().trim().min(2, 'Owner / contact name is required').max(80),
  mobile: z.string().transform(normalizeMobile).refine(isIndianMobile, 'Enter a valid 10-digit mobile number'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(64).optional().or(z.literal('').transform(() => undefined)),
  cityName: z.string().trim().min(2, 'City is required').max(60),
  state: z.string().trim().min(2, 'State is required').max(60),
  zone: z.string().trim().max(80).optional(),
  gst: z.string().trim().toUpperCase().regex(/^$|^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'GSTIN format looks wrong').optional(),
  vtype: z.string().trim().max(30).optional(),
  geo: z.string().trim().max(300).optional(),
  depot: z.string().trim().max(160).optional(),
  baseLat: z.number().min(-90).max(90).optional(),
  baseLng: z.number().min(-180).max(180).optional(),
  services: z.array(z.string()).max(10),
  caps: z.array(z.string()).max(10),
  fleetLoc: z.record(z.string(), z.string().max(300)).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  online: z.boolean().optional(),
});

r.get('/vendors/:id', async (req, res) => res.json(await getVendor(req.params.id)));

r.post('/vendors', requireAdmin, async (req, res) => {
  const b = parse(zVendor, req.body);
  res.status(201).json(await createVendor(b, user(req)));
});

r.patch('/vendors/:id', requireAdmin, async (req, res) => {
  const b = parse(zVendor.partial().omit({ id: true, password: true }), req.body);
  res.json(await updateVendor(req.params.id, b, user(req)));
});

r.post('/vendors/:id/reset-password', requireAdmin, async (req, res) => {
  res.json(await resetVendorPassword(req.params.id, user(req)));
});

/* ---------------- Policies (plans) ---------------- */
const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

r.get('/policies', async (req, res) => {
  const q = parse(z.object({
    q: z.string().trim().max(60).optional().default(''), status: z.enum(['', 'active', 'expired', 'upcoming', 'exhausted']).optional().default(''),
    limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
  }), req.query);
  res.json(await listPlansAdmin(q));
});

r.get('/policies/:id', async (req, res) => {
  const p = await planAdminById(Number(req.params.id));
  if (!p) throw notFound('Policy not found.');
  const cases = await db.many(`SELECT id, issue, status, created_at, completed_at FROM cases WHERE plan_id = $1 ORDER BY created_at DESC`, [p.id]);
  const events = await db.many(`SELECT * FROM case_events WHERE type LIKE 'policy.%' AND detail LIKE $1 ORDER BY created_at DESC LIMIT 50`, [`%${p.certificateNo}%`]);
  res.json({ ...p, cases, events });
});

r.post('/policies', async (req, res) => {
  const b = parse(z.object({
    customer: z.object({
      mobile: z.string().transform(normalizeMobile).refine(isIndianMobile, 'Enter a valid 10-digit Indian mobile number'),
      first: z.string().trim().min(1, 'First name is required').max(60),
      last: z.string().trim().max(60).optional(),
      email: z.string().trim().email('Enter a valid email').max(120).optional().or(z.literal('')),
      city: z.string().trim().max(60).optional(), state: z.string().trim().max(60).optional(),
      pin: z.string().trim().regex(/^\d{6}$/, 'PIN code is 6 digits').optional().or(z.literal('')),
      address: z.string().trim().max(300).optional(),
    }),
    vehicle: z.object({
      reg: z.string().trim().min(4, 'Registration number is required').max(15),
      make: z.string().trim().min(1, 'Make is required').max(40), model: z.string().trim().min(1, 'Model is required').max(40),
      kind: z.enum(['car', 'bike']), fuel: z.string().trim().max(20).optional(), color: z.string().trim().max(30).optional(),
      year: z.string().trim().max(4).optional(), engine: z.string().trim().max(30).optional(), chassis: z.string().trim().max(30).optional(),
      transmission: z.enum(['manual', 'automatic', '']).optional(), drivetrain: z.enum(['2wd', 'awd', '']).optional(),
    }),
    start: zDate, end: zDate,
    included: z.number().int().min(0).max(50),
    certificateNo: z.string().trim().max(30).optional(),
    amountPaise: z.number().int().min(0).max(10_000_000).optional(),
    reference: z.string().trim().max(60).optional(),
  }), req.body);
  res.status(201).json(await createPolicy(b, user(req)));
});

r.patch('/policies/:id', requireAdmin, async (req, res) => {
  const b = parse(z.object({
    included: z.number().int().min(0).max(50).optional(),
    usedOverride: z.number().int().min(0).max(50).nullable().optional(),
    start: zDate.optional(), end: zDate.optional(),
    reason: z.string().trim().min(3, 'Give a reason for the audit trail').max(200),
  }), req.body);
  res.json(await updatePolicy(Number(req.params.id), b, user(req)));
});

/* ---------------- Customers ---------------- */
r.get('/customers/lookup', async (req, res) => {
  const mobile = normalizeMobile(req.query.mobile);
  if (!isIndianMobile(mobile)) throw badRequest('Enter a valid 10-digit mobile number.');
  const cu = await db.one('SELECT * FROM customers WHERE mobile = $1', [mobile]);
  if (!cu) throw notFound('No customer with that mobile number.');
  const [vehicles, plans, open] = await Promise.all([
    db.many('SELECT * FROM vehicles WHERE customer_id = $1 ORDER BY id', [cu.id]),
    plansForCustomer(cu.id),
    db.many(`SELECT id, status, vehicle_id FROM cases WHERE customer_id = $1 AND status = ANY (ARRAY[${ACTIVE_CASE_STATUSES.map((s) => `'${s}'`).join(',')}])`, [cu.id]),
  ]);
  res.json({
    customer: { id: cu.id, name: `${cu.first_name} ${cu.last_name}`.trim(), mobile: cu.mobile, email: cu.email, city: cu.city, address: cu.address },
    vehicles: vehicles.map((v) => ({ ...vehicleView(v), planId: v.current_plan_id })),
    plans,
    open,
  });
});

r.get('/customers', async (req, res) => {
  const q = `%${String(req.query.q || '').toLowerCase()}%`;
  res.json(await db.many(
    `SELECT cu.id, cu.mobile, trim(cu.first_name || ' ' || cu.last_name) AS name, cu.city,
            (SELECT count(*) FROM vehicles v WHERE v.customer_id = cu.id)::int AS vehicles,
            (SELECT count(*) FROM cases c WHERE c.customer_id = cu.id)::int AS cases
       FROM customers cu
      WHERE lower(cu.first_name || ' ' || cu.last_name) LIKE $1 OR cu.mobile LIKE $1
      ORDER BY cu.id LIMIT 100`,
    [q],
  ));
});

export default r;
