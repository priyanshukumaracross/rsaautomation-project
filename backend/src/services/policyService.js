/**
 * Policy (plan) administration from the CRM:
 *  - issue a policy — finds or creates the customer (by mobile) and the vehicle (by registration)
 *  - adjust the service cap, the used-service count, and the validity window
 * Every change is audited in case_events and the customer is notified (their app refreshes live).
 */
import { PLAN_PRODUCT, normPlate } from '@rsa/shared';
import { withOutbox } from './outbox.js';
import { planAdminById } from './planService.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { kick } from './dispatchEngine.js';

/** Transmission / drivetrain for the vehicles table (cars only; '' = not known). */
const gearOf = (v) => (v.kind === 'bike' ? null : ({ manual: 'manual', automatic: 'automatic' })[String(v.transmission || '').toLowerCase()] || null);
const driveOf = (v) => (v.kind === 'bike' ? null : ({ '2wd': '2wd', awd: 'awd', '4x4': 'awd' })[String(v.drivetrain || '').toLowerCase()] || null);

const regKey = (r) => String(r || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const fmt = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

/** The vehicle's current plan: the active one, else the next upcoming one, else the latest expired one. */
async function syncCurrentPlan(tx, vehicleId) {
  await tx.query(
    `UPDATE vehicles SET current_plan_id = (
       SELECT id FROM plans WHERE vehicle_id = $1
        ORDER BY (end_date >= current_date) DESC, (start_date <= current_date) DESC, start_date DESC, id DESC LIMIT 1)
     WHERE id = $1`,
    [vehicleId],
  );
}

export async function createPolicy(input, user) {
  const { customer: c, vehicle: v } = input;
  if (input.end < input.start) throw badRequest('End date must be after the start date.');

  const planId = await withOutbox(async (tx, ob) => {
    /* customer — by mobile */
    let cu = await tx.one('SELECT * FROM customers WHERE mobile = $1 FOR UPDATE', [c.mobile]);
    if (!cu) {
      cu = await tx.one(
        `INSERT INTO customers (mobile, first_name, last_name, email, city, state, pin, address)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [c.mobile, c.first, c.last || '', c.email || null, c.city || null, c.state || null, c.pin || null, c.address || null],
      );
    } else {
      // Fill blanks only — never overwrite what the customer already has on file.
      await tx.query(
        `UPDATE customers SET first_name = COALESCE(NULLIF(first_name,''), $2), last_name = COALESCE(NULLIF(last_name,''), $3),
                email = COALESCE(email, $4), city = COALESCE(city, $5), state = COALESCE(state, $6), pin = COALESCE(pin, $7), address = COALESCE(address, $8)
          WHERE id = $1`,
        [cu.id, c.first, c.last || '', c.email || null, c.city || null, c.state || null, c.pin || null, c.address || null],
      );
    }

    /* vehicle — by registration within this customer */
    const vehicles = await tx.many('SELECT * FROM vehicles WHERE customer_id = $1 FOR UPDATE', [cu.id]);
    let veh = vehicles.find((x) => regKey(x.reg) === regKey(v.reg));
    if (!veh) {
      const other = await tx.one(`SELECT v.id FROM vehicles v WHERE upper(regexp_replace(v.reg, '[^A-Za-z0-9]', '', 'g')) = $1 AND v.customer_id <> $2 LIMIT 1`, [regKey(v.reg), cu.id]);
      if (other) throw conflict(`Vehicle ${v.reg} is registered to another customer.`);
      veh = await tx.one(
        `INSERT INTO vehicles (customer_id, make, model, reg, type, kind, fuel, color, year, engine, chassis, transmission, drivetrain)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [cu.id, v.make, v.model, normPlate(v.reg) || v.reg.toUpperCase(), v.kind === 'bike' ? '2 Wheeler' : '4 Wheeler', v.kind, v.fuel || null, v.color || null, v.year || null, v.engine || null, v.chassis || null, gearOf(v), driveOf(v)],
      );
    } else if (gearOf(v) || driveOf(v)) {
      // Fill blanks only: the tow method depends on these (playbook vehicle master).
      veh = await tx.one('UPDATE vehicles SET transmission = COALESCE(transmission, $2), drivetrain = COALESCE(drivetrain, $3) WHERE id = $1 RETURNING *', [veh.id, gearOf(v), driveOf(v)]);
    }

    /* no overlapping policies on one vehicle */
    const overlap = await tx.one(
      `SELECT certificate_no FROM plans WHERE vehicle_id = $1 AND start_date <= $3::date AND end_date >= $2::date LIMIT 1`,
      [veh.id, input.start, input.end],
    );
    if (overlap) throw conflict(`${veh.reg} already has a policy (${overlap.certificate_no || 'no certificate no.'}) covering these dates.`);

    const plan = await tx.one(
      `INSERT INTO plans (vehicle_id, product_code, certificate_no, start_date, end_date, included, amount_paise, txn)
       VALUES ($1, $2, COALESCE(NULLIF($3,''), 'RSR' || to_char(now(), 'DDMMYY') || lpad((floor(random()*1000000))::int::text, 6, '0')),
               $4::date, $5::date, $6, $7, $8) RETURNING id, certificate_no`,
      [veh.id, PLAN_PRODUCT.code, input.certificateNo || '', input.start, input.end, input.included, input.amountPaise ?? PLAN_PRODUCT.price.totalPaise, input.reference || null],
    );
    await syncCurrentPlan(tx, veh.id);

    await ob.event(tx, {
      type: 'policy.created', actor: `crm:${user.sub}`, tone: 'g',
      detail: `${user.name}: ${plan.certificate_no} · ${veh.make} ${veh.model} ${veh.reg} · ${fmt(input.start)} – ${fmt(input.end)} · ${input.included} services`,
    });
    await ob.notify(tx, {
      audience: 'customer', recipient: cu.id, kind: 'ok', title: 'Your RSA plan is active',
      body: `${veh.make} ${veh.model} (${veh.reg}) is covered from ${fmt(input.start)} to ${fmt(input.end)} with ${input.included} services.`,
    });
    return plan.id;
  });
  kick(); // a waiting case might now be covered
  return planAdminById(planId);
}

/**
 * patch: { included?, usedOverride? (number | null = count automatically), start?, end?, reason }
 */
export async function updatePolicy(id, patch, user) {
  await withOutbox(async (tx, ob) => {
    const p = await tx.one(
      `SELECT p.*, to_char(p.start_date,'YYYY-MM-DD') AS s, to_char(p.end_date,'YYYY-MM-DD') AS e, v.customer_id, v.reg, v.make, v.model,
              (SELECT count(*) FROM cases c WHERE c.plan_id = p.id AND c.status = 'completed')::int AS used_auto,
              (SELECT count(*) FROM cases c WHERE c.plan_id = p.id AND c.status NOT IN ('completed','cancelled'))::int AS in_progress
         FROM plans p JOIN vehicles v ON v.id = p.vehicle_id WHERE p.id = $1 FOR UPDATE OF p`,
      [id],
    );
    if (!p) throw notFound('Policy not found.');
    const included = patch.included ?? p.included;
    const usedOverride = patch.usedOverride === undefined ? p.used_override : patch.usedOverride;
    const used = usedOverride ?? p.used_auto;
    const start = patch.start ?? p.s;
    const end = patch.end ?? p.e;
    if (end < start) throw badRequest('End date must be after the start date.');
    if (included < used + p.in_progress) {
      throw badRequest(`The cap can't go below services already used (${used}) plus in progress (${p.in_progress}).`);
    }
    if (patch.start || patch.end) {
      const overlap = await tx.one(`SELECT certificate_no FROM plans WHERE vehicle_id = $1 AND id <> $2 AND start_date <= $4::date AND end_date >= $3::date LIMIT 1`, [p.vehicle_id, id, start, end]);
      if (overlap) throw conflict(`Those dates overlap policy ${overlap.certificate_no}.`);
    }
    await tx.query('UPDATE plans SET included = $2, used_override = $3, start_date = $4::date, end_date = $5::date WHERE id = $1', [id, included, usedOverride, start, end]);
    if (patch.start || patch.end) await syncCurrentPlan(tx, p.vehicle_id);

    const changes = [];
    if (included !== p.included) changes.push(`cap ${p.included} → ${included}`);
    if (usedOverride !== p.used_override) changes.push(`used ${p.used_override ?? `auto (${p.used_auto})`} → ${usedOverride ?? `auto (${p.used_auto})`}`);
    if (start !== p.s) changes.push(`start ${fmt(p.s)} → ${fmt(start)}`);
    if (end !== p.e) changes.push(`end ${fmt(p.e)} → ${fmt(end)}`);
    if (!changes.length) return;
    await ob.event(tx, { type: 'policy.updated', actor: `crm:${user.sub}`, tone: 'o', detail: `${user.name}: ${p.certificate_no} (${p.reg}) · ${changes.join(' · ')} · reason: ${patch.reason}` });
    const remaining = Math.max(0, included - used - p.in_progress);
    await ob.notify(tx, {
      audience: 'customer', recipient: p.customer_id, kind: 'info', title: 'Your RSA plan was updated',
      body: `${p.make} ${p.model} (${p.reg}): ${remaining} of ${included} services available · valid till ${fmt(end)}.`,
    });
  });
  kick();
  return planAdminById(id);
}
