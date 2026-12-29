/**
 * Per-audience views of a case. Never send raw rows to clients:
 * customers must not see vendor internals, vendors must not see customer data before accepting.
 */
import { customerStage, CASE_STATUS, vcrfDone, towPlan, towConditions, towLabel } from '@rsa/shared';
import { config } from '../config.js';

const MOVING = ['dispatched', 'enroute', 'reached', 'todrop', 'atdrop'];
/** Street polyline [[lat,lng]…] for maps, only while the partner is on the road. */
const routeOut = (r) => (r?.points?.length ? { to: r.to, points: r.points, km: r.km, min: r.min, source: r.source } : null);

const ms = (v) => (v ? new Date(v).getTime() : null);
const maskMobile = (m) => {
  const d = String(m || '').replace(/\D/g, '');
  return d.length >= 10 ? `${d.slice(0, 2)}XXX XX${d.slice(-3)}` : d;
};
const spaced = (m) => {
  const d = String(m || '').replace(/\D/g, '');
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : d;
};

/** SQL that loads a case with everything the serializers need. */
export const CASE_SELECT = `
  SELECT c.*,
         row_to_json(v)  AS vehicle_row,
         row_to_json(cu) AS customer_row,
         CASE WHEN vd.id IS NULL THEN NULL ELSE json_build_object(
           'id', vd.id, 'org', vd.org, 'ini', vd.ini, 'owner', vd.owner, 'mobile', vd.mobile,
           'rating', vd.rating, 'city', vd.city_name, 'zone', vd.zone) END AS vendor_row,
         row_to_json(a)  AS assignment_row,
         row_to_json(p)  AS plan_row
    FROM cases c
    JOIN vehicles v  ON v.id = c.vehicle_id
    JOIN customers cu ON cu.id = c.customer_id
    LEFT JOIN vendors vd ON vd.id = c.vendor_id
    LEFT JOIN assignments a ON a.id = c.assignment_id
    LEFT JOIN plans p ON p.id = c.plan_id`;

export function vehicleView(v) {
  if (!v) return null;
  return {
    id: v.id, make: v.make, model: v.model, reg: v.reg, type: v.type, kind: v.kind,
    fuel: v.fuel, color: v.color, year: v.year, engine: v.engine, chassis: v.chassis,
    transmission: v.transmission || null, drivetrain: v.drivetrain || null,
  };
}

/** The playbook's tow method for this case (vehicle master + what the customer said), for the partner and the CRM. */
export function towingView(c) {
  if (!c.tow || !c.vehicle_row) return null;
  const p = towPlan(c.vehicle_row, towConditions(c));
  return { fleet: p.fleet, method: p.method, reason: p.reason, notes: p.notes, toEvDealer: p.toEvDealer || null, ask: p.ask, labels: p.fleet.map(towLabel) };
}

function partnerView(c) {
  const vd = c.vendor_row;
  if (!vd) return null;
  const driver = c.driver || null;
  return {
    org: vd.org,
    name: driver?.name || vd.owner || vd.org,
    ini: driver?.ini || vd.ini,
    veh: c.tow_vehicle?.vtype ? vtypeLabel(c.tow_vehicle.vtype) : 'Assigning vehicle',
    plate: c.tow_vehicle?.plate || '',
    phone: driver?.phone || spaced(vd.mobile),
    rating: vd.rating != null ? Number(vd.rating).toFixed(1) : '4.5',
    dispatched: !!driver,
  };
}

const VT_LABEL = { RSR: 'Service bike', '2W FBT': '2-wheeler flatbed', UL: 'Under-lift tow truck', '4W FBT': 'Flatbed tow truck', '4W ZeroDegree': 'Zero-degree flatbed', 'Mini Truck': 'Mini truck' };
export const vtypeLabel = (k) => VT_LABEL[k] || k;

/** Customer app view. */
export function toCustomerCase(c) {
  const t = c.times || {};
  const vcrf = c.vcrf || {};
  const done = c.status === CASE_STATUS.COMPLETED;
  return {
    id: c.id,
    status: c.status,
    stage: customerStage(c.status),
    state: done ? 'done' : c.status === CASE_STATUS.CANCELLED ? 'cancelled' : 'active',
    vehicleId: c.vehicle_id,
    planId: c.plan_id,
    issue: c.issue,
    service: c.service,
    tow: c.tow,
    channel: c.source,
    paid: c.paid,
    amount: c.amount,
    method: c.pay_method,
    txn: c.txn,
    loc: c.incident,
    landmark: c.incident?.landmark || '',
    drop: c.drop_loc,
    dropLabel: c.drop_loc ? [c.drop_loc.line1, c.drop_loc.line2].filter(Boolean).join(', ') : '',
    partner: c.status === 'searching' ? null : partnerView(c),
    partnerLoc: MOVING.includes(c.status) ? c.partner_loc : null,
    partnerRoute: MOVING.includes(c.status) ? routeOut(c.partner_route) : null,
    dropRoute: c.tow ? routeOut(c.drop_route) : null,
    eta: c.eta_min,
    distanceKm: c.distance_km,
    times: {
      0: t.created, 1: t.assigned, 2: t.enroute, 3: t.reached, 4: t.todrop, 5: t.atdrop, 6: t.completed,
    },
    skip: c.tow ? [] : [4, 5],
    delayed: c.delayed,
    reassigned: c.reassign_count > 0,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    completedAt: c.completed_at,
    cancelReason: c.cancel_reason,
    cancelledBy: c.cancelled_by,
    rating: c.rating,
    vcrf: {
      status: vcrf.legacyPdf ? 'ready' : c.vcrf_status === 'ready' ? 'ready' : done ? 'generating' : 'none',
      legacyPdf: !!vcrf.legacyPdf,
    },
    incidentCity: c.incident?.city || '',
    incidentState: c.incident?.state || '',
  };
}

/** Vendor status as the partner app understands it, derived from the assignment + case. */
function vendorStatus(a, c) {
  switch (a.status) {
    case 'offered': return { status: 'offered' };
    case 'accepted': return { status: 'accepted' };
    case 'active': return { status: c.status === 'cancelled' ? 'cancelled' : c.status, cancel: c.status === 'cancelled' ? 'customer' : undefined };
    case 'completed': return { status: 'completed' };
    default: return { status: 'cancelled', cancel: a.status };
  }
}

/** Vendor app view of one assignment. `c` is a CASE_SELECT row, `a` the assignment row. */
export function toVendorCase(a, c) {
  const { status, cancel } = vendorStatus(a, c);
  const accepted = !!a.accepted_at && !['rejected', 'accept_timeout'].includes(a.status);
  const working = ['active', 'completed'].includes(a.status);
  const t = c.times || {};
  const cu = c.customer_row || {};
  const v = c.vehicle_row || {};
  const ll = (l) => (l?.lat != null ? `${l.lat},${l.lng}` : '');
  const loc = (l, withLm) => l && {
    l1: l.line1, l2: l.line2 || '', lm: withLm ? l.landmark || '' : undefined, ll: ll(l), lat: l.lat, lng: l.lng,
    state: (l.state || '').toUpperCase(), city: (l.city || '').toUpperCase(),
  };
  const vcrf = c.vcrf && Object.keys(c.vcrf).length ? c.vcrf : null;
  return {
    id: c.id,
    assignmentId: a.id,
    svc: c.service,
    tow: c.tow,
    status,
    cancel,
    channel: c.source, // app | crm | whatsapp | chat
    waUpdates: !!c.whatsapp, // customer gets status updates in their chat (AI assistant / WhatsApp)
    // What the customer told the AI assistant (no transcript, no contact details).
    intake: c.intake ? { channel: c.intake.channel, summary: c.intake.summary, emergency: !!c.intake.emergency, answers: c.intake.answers || [] } : null,
    // Playbook diagnosis for the technician: what to expect, what to bring, precautions. The finding form is
    // mandatory before closing when the case was probed.
    playbook: c.intake?.probe ? (({ outcome: o = {}, booking: b = {}, safety = [] }) => ({
      outcome: o.name || null, issues: o.issues || [], confidence: o.confidence || null, service: b.srvName || null, srv: b.srv || null,
      alternative: o.altName || null, tech: b.tech || null, equipment: b.equipment || null, precautions: b.precautions || null,
      pays: b.pays || null, safety: safety.map((x) => x.trigger),
    }))(c.intake.probe) : null,
    findingRequired: !!c.intake?.probe,
    rejectReason: a.status === 'rejected' ? a.reason : undefined,
    releaseReason: a.status === 'released' ? a.reason : undefined,
    customer: {
      name: `${cu.first_name || ''} ${cu.last_name || ''}`.trim() || 'Customer',
      mobile: accepted && !cancel ? spaced(cu.mobile) : maskMobile(cu.mobile),
      full: accepted && !cancel,
    },
    vehicle: vehicleView(v),
    towing: towingView(c),
    incident: loc(c.incident, true),
    drop: c.tow ? loc(c.drop_loc, false) : null,
    desc: c.description || '',
    remarks: c.remarks || '',
    createdAt: ms(c.created_at),
    assignedAt: ms(a.offered_at),
    acceptDeadline: ms(a.accept_deadline),
    dispatchDeadline: ms(a.dispatch_deadline),
    distKm: a.distance_km,
    dropKm: a.drop_km || 0,
    payout: a.payout,
    times: {
      assigned: ms(a.offered_at),
      accepted: ms(a.accepted_at),
      dispatched: ms(a.dispatched_at),
      ...(working ? { enroute: ms(t.enroute), reached: ms(t.reached), todrop: ms(t.todrop), atdrop: ms(t.atdrop), completed: ms(t.completed) } : {}),
      cancelled: status === 'cancelled' ? ms(a.ended_at || c.updated_at) : null,
    },
    assign: working && c.driver ? { vehicle: c.tow_vehicle, driver: c.driver } : null,
    vcrf: working ? vcrf : null,
    vcrfStatus: working ? c.vcrf_status : 'none',
    flags: working ? c.flags || [] : [],
    partnerLoc: working ? c.partner_loc : null,
    partnerRoute: working && MOVING.includes(c.status) ? routeOut(c.partner_route) : null,
    dropRoute: c.tow ? routeOut(c.drop_route) : null,
    liveKm: working ? c.distance_km : null,
    liveEta: working ? c.eta_min : null,
    movedAt: ms(a.moved_at),
    stallWarnedAt: ms(a.stall_warned_at),
    stallDeadline: config.engine.notMovingCheck && a.dispatched_at && !a.moved_at ? ms(a.dispatched_at) + config.engine.notMovingReassignMs : null, // no countdown when the check is off
    policy: c.plan_row?.certificate_no || (c.paid ? 'PAY-PER-USE' : ''),
    paid: c.paid,
  };
}

/** CRM view — complete, for internal staff. */
export function toCrmCase(c) {
  const cu = c.customer_row || {};
  return {
    ...toCustomerCase(c),
    status: c.status,
    source: c.source,
    whatsapp: c.whatsapp || null,
    waStatus: c.wa_status || null,
    intake: c.intake || null,
    needsAttention: c.needs_attention,
    // Playbook: probing record (intake.probe), hold (D1 / D9 / not responding), closure code + technician finding.
    hold: c.hold || null,
    resolution: c.resolution || null,
    finding: c.finding || null,
    contactAttempts: c.contact_attempts || [],
    customer: { id: cu.id, name: `${cu.first_name || ''} ${cu.last_name || ''}`.trim(), mobile: cu.mobile, email: cu.email, city: cu.city },
    vehicle: vehicleView(c.vehicle_row),
    towing: towingView(c),
    vendor: c.vendor_row,
    driver: c.driver,
    towVehicle: c.tow_vehicle,
    assignment: c.assignment_row
      ? {
          id: c.assignment_row.id,
          vendorId: c.assignment_row.vendor_id,
          status: c.assignment_row.status,
          acceptDeadline: c.assignment_row.accept_deadline,
          dispatchDeadline: c.assignment_row.dispatch_deadline,
          distanceKm: c.assignment_row.distance_km,
        }
      : null,
    plan: c.plan_row ? { id: c.plan_row.id, certificateNo: c.plan_row.certificate_no, start: c.plan_row.start_date, end: c.plan_row.end_date } : null,
    description: c.description,
    remarks: c.remarks,
    flags: c.flags,
    rawTimes: c.times,
    vcrfStatus: c.vcrf_status,
    vcrfDone: vcrfDone(c.vcrf, c.tow),
    // Automation journey
    journey: {
      owner: c.owner || 'bot',
      safety: !!c.safety,
      baseEtaMin: c.base_eta_min ?? null,
      promisedEtaMin: c.promised_eta_min ?? null,
      promisedBy: c.promised_by ?? null,
      breachCount: c.breach_count ?? 0,
      reassignCount: c.reassign_count ?? 0,
      escalatedAt: c.escalated_at ?? null,
      escalationReason: c.escalation_reason ?? null,
      summary: c.ai_summary ?? null,
      language: c.language ?? null,
      onsiteContact: c.onsite_contact ?? null,
      arrivalConfirmed: c.arrival_confirmed ?? null,
      closureConfirmed: c.closure_confirmed ?? null,
      csatComment: c.csat_comment ?? null,
    },
  };
}
