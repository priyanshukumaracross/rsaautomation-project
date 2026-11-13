import { db } from '../db/index.js';
import { PLAN_PRODUCT } from '@rsa/shared';

const PLAN_SELECT = `
  SELECT p.id, p.vehicle_id, p.product_code, p.certificate_no, p.included, p.amount_paise, p.txn,
         to_char(p.start_date, 'YYYY-MM-DD') AS start, to_char(p.end_date, 'YYYY-MM-DD') AS "end",
         (v.current_plan_id = p.id) AS is_current,
         CASE WHEN current_date > p.end_date THEN 'expired'
              WHEN current_date < p.start_date THEN 'upcoming' ELSE 'active' END AS status,
         COALESCE(p.used_override, (SELECT count(*) FROM cases c WHERE c.plan_id = p.id AND c.status = 'completed'))::int AS used,
         (SELECT count(*) FROM cases c WHERE c.plan_id = p.id AND c.status = 'completed')::int AS used_auto,
         p.used_override,
         (SELECT count(*) FROM cases c WHERE c.plan_id = p.id AND c.status NOT IN ('completed','cancelled'))::int AS in_progress
    FROM plans p JOIN vehicles v ON v.id = p.vehicle_id`;

export function planView(p) {
  const remaining = p.status === 'active' ? Math.max(0, p.included - p.used - p.in_progress) : 0;
  return {
    id: p.id, vehicleId: p.vehicle_id, product: p.product_code, certificateNo: p.certificate_no,
    start: p.start, end: p.end, included: p.included, used: p.used, inProgress: p.in_progress,
    remaining, status: p.status, current: !!p.is_current,
  };
}

/** Internal (CRM) view: adds how usage is counted and the policy holder. */
export function planAdminView(p) {
  return {
    ...planView(p),
    usedAuto: p.used_auto,
    usedOverride: p.used_override,
    amountPaise: p.amount_paise,
    createdAt: p.created_at,
    customer: p.customer_id ? { id: p.customer_id, name: `${p.first_name || ''} ${p.last_name || ''}`.trim(), mobile: p.mobile } : undefined,
    vehicle: p.reg ? { id: p.vehicle_id, make: p.make, model: p.model, reg: p.reg, kind: p.kind } : undefined,
  };
}

const ADMIN_SELECT = PLAN_SELECT.replace(
  'FROM plans p JOIN vehicles v ON v.id = p.vehicle_id',
  `, p.created_at, v.make, v.model, v.reg, v.kind, cu.id AS customer_id, cu.first_name, cu.last_name, cu.mobile
    FROM plans p JOIN vehicles v ON v.id = p.vehicle_id JOIN customers cu ON cu.id = v.customer_id`,
);

export async function listPlansAdmin({ q = '', status = '', limit = 50, offset = 0 } = {}, exec = db) {
  const where = [];
  const params = [];
  if (q) {
    params.push(`%${q.toLowerCase()}%`);
    const k = `$${params.length}`;
    where.push(`(lower(coalesce(p.certificate_no,'')) LIKE ${k} OR lower(v.reg) LIKE ${k} OR cu.mobile LIKE ${k} OR lower(cu.first_name || ' ' || cu.last_name) LIKE ${k})`);
  }
  if (status === 'active') where.push('current_date BETWEEN p.start_date AND p.end_date');
  if (status === 'expired') where.push('current_date > p.end_date');
  if (status === 'upcoming') where.push('current_date < p.start_date');
  if (status === 'exhausted') {
    where.push(`current_date BETWEEN p.start_date AND p.end_date AND COALESCE(p.used_override, (SELECT count(*) FROM cases c WHERE c.plan_id = p.id AND c.status = 'completed')) >= p.included`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await exec.one(`SELECT count(*)::int AS n FROM plans p JOIN vehicles v ON v.id = p.vehicle_id JOIN customers cu ON cu.id = v.customer_id ${w}`, params);
  params.push(limit, offset);
  const rows = await exec.many(`${ADMIN_SELECT} ${w} ORDER BY p.created_at DESC, p.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { items: rows.map(planAdminView), total: total.n };
}

export async function planAdminById(id, exec = db) {
  const r = await exec.one(`${ADMIN_SELECT} WHERE p.id = $1`, [id]);
  return r ? planAdminView(r) : null;
}

export async function plansForCustomer(customerId, exec = db) {
  const rows = await exec.many(`${PLAN_SELECT} WHERE v.customer_id = $1 ORDER BY p.start_date DESC`, [customerId]);
  return rows.map(planView);
}

export async function planById(id, exec = db) {
  const r = await exec.one(`${PLAN_SELECT} WHERE p.id = $1`, [id]);
  return r ? planView(r) : null;
}

/** Coverage decision for a new request on a vehicle. */
export async function coverageFor(vehicleId, exec = db) {
  const v = await exec.one('SELECT current_plan_id FROM vehicles WHERE id = $1', [vehicleId]);
  if (!v?.current_plan_id) return { covered: false, reason: 'no_plan', plan: null };
  const plan = await planById(v.current_plan_id, exec);
  if (plan.status !== 'active') return { covered: false, reason: plan.status === 'expired' ? 'expired' : 'not_started', plan };
  if (plan.remaining <= 0) return { covered: false, reason: 'no_services', plan };
  return { covered: true, plan };
}

/** Creates a 1-year renewal starting today and makes it the vehicle's current plan. */
export async function renewPlan(tx, { vehicleId, txn, amountPaise = PLAN_PRODUCT.price.totalPaise, included = PLAN_PRODUCT.included }) {
  const row = await tx.one(
    `INSERT INTO plans (vehicle_id, product_code, certificate_no, start_date, end_date, included, amount_paise, txn)
     VALUES ($1, $2, 'RSR' || to_char(now(), 'DDMMYY') || lpad((floor(random()*1000000))::int::text, 6, '0'),
             current_date, (current_date + interval '1 year' - interval '1 day')::date, $3, $4, $5)
     RETURNING id`,
    [vehicleId, PLAN_PRODUCT.code, included, amountPaise, txn],
  );
  await tx.query('UPDATE vehicles SET current_plan_id = $1 WHERE id = $2', [row.id, vehicleId]);
  return row.id;
}
