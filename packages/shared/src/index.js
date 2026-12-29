/**
 * @rsa/shared — domain model shared by the API, the Customer PWA, the Vendor PWA and the CRM.
 * Pure ESM, no dependencies, safe to import from Node and from the browser.
 */
import { towPlan, towConditions } from './towing.js';

/* ------------------------------------------------------------------ *
 * Case lifecycle
 * ------------------------------------------------------------------ */

/** Authoritative case statuses stored on `cases.status`. */
export const CASE_STATUS = Object.freeze({
  SEARCHING: 'searching', // created — the engine is finding / offering to a partner
  ASSIGNED: 'assigned', // a partner accepted, vehicle not yet dispatched
  DISPATCHED: 'dispatched', // vehicle + driver dispatched, trip not yet started
  ENROUTE: 'enroute', // on the way to the incident
  REACHED: 'reached', // at the incident location
  TODROP: 'todrop', // towing to the drop location
  ATDROP: 'atdrop', // reached the drop location
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

export const ACTIVE_CASE_STATUSES = ['searching', 'assigned', 'dispatched', 'enroute', 'reached', 'todrop', 'atdrop'];
export const TERMINAL_CASE_STATUSES = ['completed', 'cancelled'];

/** Ordered operational flow driven by the vendor (after acceptance). */
export const FLOW = [
  { k: 'assigned', t: 'Case accepted', cust: 'Partner assigned' },
  { k: 'dispatched', t: 'Vehicle dispatched', cust: 'Partner assigned' },
  { k: 'enroute', t: 'On the way to incident', cust: 'On the way to you' },
  { k: 'reached', t: 'Reached incident location', cust: 'Reached your location' },
  { k: 'todrop', t: 'On the way to drop location', cust: 'On the way to drop', tow: true },
  { k: 'atdrop', t: 'Reached drop location', cust: 'Drop completed', tow: true },
  { k: 'completed', t: 'Case completed', cust: 'Case completed' },
];

/** Returns the next operational status for a case, skipping tow-only steps for on-spot services. */
export function nextCaseStatus(status, tow) {
  const i = FLOW.findIndex((f) => f.k === status);
  if (i < 0) return null;
  for (let j = i + 1; j < FLOW.length; j++) {
    if (FLOW[j].tow && !tow) continue;
    return FLOW[j].k;
  }
  return null;
}

/** Customer app — seven stages (index 0..6). */
export const STAGES = [
  { k: 'created', t: 'Case created', msg: 'Your request has been received.', more: "We're finding the nearest assistance partner for you. This usually takes a few minutes." },
  { k: 'assigned', t: 'Partner assigned', msg: "We've assigned an assistance partner to your request.", more: "They'll set off shortly. You can call them any time." },
  { k: 'enroute', t: 'On the way to you', msg: 'Your assistance partner is on the way.', more: "Stay with your vehicle if it's safe. Switch on your hazard lights." },
  { k: 'reached', t: 'Reached your location', msg: 'Your assistance partner has reached you.', more: "They'll check your vehicle and record its condition in the Vehicle Condition Report (VCRF) before starting work." },
  { k: 'todrop', t: 'On the way to drop', msg: 'Your vehicle is on the way to the drop location.', more: '' },
  { k: 'dropped', t: 'Drop completed', msg: 'Your vehicle has reached the drop location.', more: 'The condition of your vehicle has been verified at drop-off.' },
  { k: 'done', t: 'Case completed', msg: 'Your assistance request has been completed.', more: 'Your Vehicle Condition Report (VCRF) is being prepared.' },
];

/** Maps an authoritative case status to the customer stage index (0..6). */
export function customerStage(status) {
  switch (status) {
    case 'searching': return 0;
    case 'assigned':
    case 'dispatched': return 1;
    case 'enroute': return 2;
    case 'reached': return 3;
    case 'todrop': return 4;
    case 'atdrop': return 5;
    case 'completed': return 6;
    default: return 0;
  }
}

/** Assignment (vendor offer) statuses. */
export const ASSIGNMENT_STATUS = Object.freeze({
  OFFERED: 'offered',
  ACCEPTED: 'accepted',
  ACTIVE: 'active', // dispatched and working the case
  COMPLETED: 'completed',
  REJECTED: 'rejected',
  ACCEPT_TIMEOUT: 'accept_timeout',
  DISPATCH_TIMEOUT: 'dispatch_timeout',
  RELEASED: 'released',
  CUSTOMER_CANCELLED: 'customer',
  REVOKED: 'revoked', // CRM took it away / reassigned manually
  NO_MOVEMENT: 'no_movement', // dispatched but the vehicle never started moving — auto-reassigned
});
export const LIVE_ASSIGNMENT_STATUSES = ['offered', 'accepted', 'active'];

/** Reason copy shown in the vendor app for closed assignments. */
export const CANCEL = {
  rejected: { t: 'Rejected by you', kind: 'grey' },
  accept_timeout: { t: 'Not accepted in time — reassigned', kind: 'bad' },
  dispatch_timeout: { t: 'Vehicle not dispatched in time — reassigned', kind: 'bad' },
  no_movement: { t: 'Vehicle did not start moving after dispatch — reassigned', kind: 'bad' },
  released: { t: 'Released by you before dispatch — reassigned', kind: 'grey' },
  customer: { t: 'Cancelled by customer', kind: 'grey' },
  revoked: { t: 'Reassigned by Across Assist', kind: 'grey' },
};

export const REJECT_REASONS = ['No vehicle available right now', 'Incident location is too far', 'Driver not available', 'Service type not supported', 'Other'];
export const RELEASE_REASONS = ['Vehicle broke down', 'Driver became unavailable', 'Customer asked to cancel', 'Other'];
export const CUSTOMER_CANCEL_REASONS = ['My vehicle started working', 'I got help elsewhere', "It's taking too long", 'I requested by mistake', 'Other'];

/* ------------------------------------------------------------------ *
 * SLA
 * ------------------------------------------------------------------ */
/**
 * Defaults only — the API is the source of truth (env: ACCEPT_SLA_SEC, DISPATCH_SLA_SEC, NOT_MOVING_*),
 * and sends the live values to the partner app in /api/vendor/me → sla.
 */
export const SLA = Object.freeze({
  ACCEPT_MS: 30_000,
  DISPATCH_MS: 120_000,
  NOT_MOVING_WARN_MS: 60_000, // after dispatch with no movement → alarm on the partner's phone
  NOT_MOVING_REASSIGN_MS: 120_000, // after dispatch with no movement → case reassigned
  MOVE_THRESHOLD_M: 150, // GPS displacement that counts as "the vehicle is moving"
  GEOFENCE_KM: 0.3,
  AVG_SPEED_KMPH: 22,
});
/** Warning lead time for a window: a third of it, capped (10 s for a 30 s window, 20 s for 1 min, 60 s for long windows). */
export const warnLeadMs = (totalMs, capMs = 60_000) => Math.min(capMs, Math.round(totalMs / 3));
/** "30 seconds", "1 minute", "1 min 30 s", "10 minutes" */
export function fmtWindow(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} seconds`;
  const m = Math.floor(s / 60), r = s % 60;
  if (r) return `${m} min ${r} s`;
  return m === 1 ? '1 minute' : `${m} minutes`;
}

/* ------------------------------------------------------------------ *
 * Issues (customer language) and services (vendor language)
 * ------------------------------------------------------------------ */
export const ISSUES = {
  breakdown: { t: "Vehicle won't move", sub: 'Mechanical or electrical breakdown', ic: 'wrench', service: 'Towing to a workshop', benefit: 'Towing (Mechanical / Electrical Failure)', tow: true, svc: 'tow_bd' },
  accident: { t: 'Accident', sub: 'Vehicle needs to be towed', ic: 'alert', service: 'Towing to a workshop', benefit: 'Towing (Accident)', tow: true, svc: 'tow_acc' },
  tyre: { t: 'Flat tyre', sub: 'Puncture or damaged tyre', ic: 'tyre', service: 'Flat tyre support on the spot', benefit: 'Flat tyre support', tow: false, svc: 'tyre' },
  battery: { t: 'Battery dead', sub: "Vehicle won't start", ic: 'battery', service: 'Battery jump start on the spot', benefit: 'Battery Jump Start', tow: false, svc: 'battery' },
  fuel: { t: 'Out of fuel', sub: 'Up to 5 litres delivered', ic: 'fuel', service: 'Fuel delivery (up to 5 L, paid basis)', benefit: 'Fuel Delivery (up to 5 Ltr) – Paid basis', tow: false, svc: 'fuel' },
  key: { t: 'Lost my key', sub: 'Spare key arrangement', ic: 'key', service: 'Arrangement of spare key', benefit: 'Key Loss Support – Arrangement of spare key', tow: false, svc: 'key' },
  // Playbook D3/D4 on-site services (SRV-MEC minor repair, SRV-ELE electrical, SRV-INS inspection, SRV-EVA / SRV-EVC EV help):
  // a mechanic or technician fixes it where it stands — no tow. Booked by the bots from the probing outcome and by the CRM.
  repair: { t: 'On-site repair', sub: 'A mechanic checks and fixes it on the spot', ic: 'wrench', service: 'Mechanic / inspection on the spot', benefit: 'Breakdown Support – on-site repair', tow: false, svc: 'repair' },
  other: { t: "Not sure what's wrong", sub: 'An expert will call you first, then send the right help', ic: 'help', service: 'Breakdown support over phone, then on-site help', benefit: 'Breakdown Support Over Phone', tow: true, svc: 'tow_bd' },
};
export const ISSUE_KEYS = Object.keys(ISSUES);

export const SERVICES = {
  tow_bd: { t: 'Towing — breakdown', short: 'Towing', ic: 'tow', tow: true, benefit: 'Towing (Mechanical / Electrical Failure)', base: 1450 },
  tow_acc: { t: 'Towing — accident', short: 'Accident towing', ic: 'alert', tow: true, benefit: 'Towing (Accident)', base: 1850 },
  tyre: { t: 'Flat tyre support', short: 'Flat tyre', ic: 'tyre', tow: false, benefit: 'Flat tyre support', base: 450 },
  battery: { t: 'Battery jump start', short: 'Jump start', ic: 'battery', tow: false, benefit: 'Battery Jump Start', base: 500 },
  fuel: { t: 'Fuel delivery (up to 5 L)', short: 'Fuel delivery', ic: 'fuel', tow: false, benefit: 'Fuel Delivery (up to 5 Ltr) – Paid basis', base: 400 },
  key: { t: 'Key loss — spare key', short: 'Key loss', ic: 'key', tow: false, benefit: 'Key Loss Support – Arrangement of spare key', base: 650 },
  repair: { t: 'On-site repair / inspection', short: 'On-site repair', ic: 'wrench', tow: false, benefit: 'Breakdown Support – on-site repair', base: 600 },
};
export const SERVICE_KEYS = Object.keys(SERVICES);

/** Pay-per-service rate card (incl. GST) — SAMPLE prices from the prototype. */
export const PRICES = {
  breakdown: { car: 2499, bike: 1299, note: 'Up to 25 km included. Extra distance ₹45/km (₹25/km for 2-wheelers), confirmed with you before the drop.' },
  accident: { car: 2499, bike: 1299, note: 'Up to 25 km included. Extra distance ₹45/km (₹25/km for 2-wheelers), confirmed with you before the drop.' },
  tyre: { car: 699, bike: 399, note: 'Puncture repair or spare wheel fitment on the spot. New tyres or tubes are extra.' },
  battery: { car: 699, bike: 399, note: 'Jump start on the spot. A replacement battery, if needed, is extra.' },
  fuel: { car: 499, bike: 399, note: 'Delivery fee. Fuel (up to 5 litres) is paid separately at pump price.' },
  key: { car: 999, bike: 599, note: 'Arrangement fee. The cost of a new key, if any, is extra.' },
  repair: { car: 799, bike: 449, note: 'Mechanic visit and labour on the spot. Parts, if needed, are extra and confirmed with you first.' },
  other: { car: 0, bike: 0, note: "Diagnosis over the phone is free. We'll confirm the price before sending help." },
};
export const priceFor = (issue, kind) => (PRICES[issue] ? PRICES[issue][kind === 'bike' ? 'bike' : 'car'] : 0);

/** Fleet capabilities (vendor master). */
export const CAPS = [
  ['RSR', 'Roadside repair (on-spot)'],
  ['2W FBT', '2-wheeler flatbed'],
  ['UL', 'Under-lift'],
  ['4W FBT', '4-wheeler flatbed'],
  ['4W ZeroDegree', '4-wheeler zero-degree flatbed'],
  ['Mini Truck', 'Mini truck'],
  ['3W FBT', '3-wheeler flatbed'],
  ['Hydra', 'Hydra / crane (extraction)'],
];

/**
 * Fleet types able to serve a case, best first. With the vehicle (make, model, fuel, transmission…) it follows the
 * playbook's vehicle master (towing.js): EV / AWD / luxury / automatic → flatbed, 3W → 3W flatbed, heavy bikes → mini
 * truck, ditch → Hydra first. Without it, the old kind-only lists.
 */
export function fleetTypesFor({ tow, kind, vehicle, cond }) {
  if (!tow) return ['RSR'];
  if (cond?.extractOnly) return ['Hydra']; // playbook SRV-WIN without a tow: winch / crane extraction only
  if (vehicle && (vehicle.make || vehicle.model)) {
    const fleet = towPlan({ kind, ...vehicle }, cond || {}).fleet;
    // Extraction is a separate vehicle; the carrier is what the partner must have.
    return fleet[0] === 'Hydra' && fleet.length > 1 ? fleet.slice(1) : fleet;
  }
  return kind === 'bike' ? ['2W FBT', 'Mini Truck'] : ['4W FBT', '4W ZeroDegree', 'UL', 'Mini Truck'];
}
export function suggestVT(c, caps = []) {
  const v = c.vehicle || {};
  const pref = fleetTypesFor({ tow: c.tow, kind: v.kind, vehicle: { make: v.make, model: v.model, fuel: v.fuel, type: v.type, transmission: v.transmission, drivetrain: v.drivetrain }, cond: towConditions(c) });
  return pref.find((x) => caps.includes(x)) || caps[0];
}
export { towPlan, towConditions, towLabel, vehicleClass, transmissionOf, drivetrainOf, isEV } from './towing.js';

/* ------------------------------------------------------------------ *
 * Plan product (from the supplied policy certificate)
 * ------------------------------------------------------------------ */
export const HELP = {
  lines: ['0120-4501405', '080-65211405'],
  email: 'customer.service@acrossassist.com',
  feedback: 'support@acrossassist.com',
  privacy: 'acrossassist.com/privacy',
  office: 'Plot 91, Sector 44, Gurugram, Haryana – 122003',
  partnerSupport: '0120-4501405',
};

export const PLAN_PRODUCT = {
  code: 'RSA_MED_ACC_1Y',
  title: 'Road-Side Assistance + Medical Assistance + Complimentary Accident Cover',
  sub: 'Personal Accident + Accident Hospi-Cash + Accident Hospitalization',
  short: 'RSA + Medical Assistance',
  provider: 'Across Assist Private Limited',
  insurer: 'Zurich Kotak General Insurance',
  insCert: 'RSR070726001065',
  price: { plan: '₹276.27', tax: '₹49.73', taxLabel: 'IGST (18%)', total: '₹326', totalPaise: 32600 },
  term: '1 Yr',
  included: 4,
};

export const RSA_BENEFITS = [
  { k: 'tow', ic: 'tow', t: 'Towing', d: 'Mechanical / electrical failure or accident' },
  { k: 'tyre', ic: 'tyre', t: 'Flat tyre support', d: 'Help with a puncture or flat tyre' },
  { k: 'battery', ic: 'battery', t: 'Battery jump start', d: "When your vehicle won't start" },
  { k: 'fuel', ic: 'fuel', t: 'Fuel delivery', d: 'Up to 5 litres · paid basis' },
  { k: 'key', ic: 'key', t: 'Key loss support', d: 'Arrangement of spare key' },
  { k: 'phone', ic: 'headset', t: 'Breakdown support over phone', d: 'Talk to an expert first' },
  { k: 'emsg', ic: 'megaphone', t: 'Emergency message transmission', d: 'We inform your contacts' },
  { k: 'sms', ic: 'msg', t: 'SMS / WhatsApp service', d: 'Updates on SMS and WhatsApp' },
];
export const MED_BENEFITS = [
  { ic: 'heart', t: 'Doctor on call', d: 'Family of 6 members · 2 consultations / year' },
  { ic: 'ambulance', t: 'Ambulance assistance', d: 'Assistance only' },
  { ic: 'hotel', t: 'Hotel assistance', d: 'Assistance only' },
  { ic: 'car', t: 'Taxi assistance', d: 'Assistance only' },
  { ic: 'scale', t: 'Legal assistance', d: 'Assistance only' },
  { ic: 'flask', t: 'Discounts on diagnostics', d: 'Up to 30% discount' },
  { ic: 'pill', t: 'Discounts on prescribed pharmacy', d: 'Up to 15% discount' },
];
export const ACC_BENEFITS = [
  { ic: 'umbrella', t: 'Complimentary Personal Accident', d: '₹15 Lakh' },
  { ic: 'hospital', t: 'Complimentary Accident Hospitalisation', d: '₹1 Lakh · OPD up to ₹5,000' },
  { ic: 'hospital', t: 'Complimentary Accident HospiCash', d: '₹500 per day · up to 10 days' },
];

/* ------------------------------------------------------------------ *
 * VCRF (Vehicle Condition Report Form) — mirrors the 4-page PDF
 * ------------------------------------------------------------------ */
export const PARTS = {
  '2 Wheeler': ['Headlight', 'Tail Lamp', 'Indicators', 'Rear View Mirrors', 'Seat', 'Side Panels', 'Fuel Tank Cap', 'Battery', 'Tyres', 'Rims / Hub Caps', 'Registration Plate', 'Accessories (Helmet / Tool Kit / Documents)'],
  '2 Wheeler EV': ['Headlight', 'Tail Lamp', 'Indicators', 'Rear View Mirrors', 'Seat', 'Side Panels', 'Battery Pack', 'Portable Charger', 'Tyres', 'Rims / Hub Caps', 'Registration Plate', 'Accessories (Helmet / Tool Kit / Documents)'],
  '4 Wheeler': ['Headlights', 'Tail Lamps', 'Indicators', 'Rear View Mirrors', 'Wipers', 'Windshield & Glass', 'Bumpers', 'Fuel Tank Cap', 'Battery', 'Tyres', 'Spare Wheel, Jack & Tools', 'Rims / Wheel Caps', 'Registration Plates', 'Accessories (Tool Kit / Documents)'],
  '4 Wheeler EV': ['Headlights', 'Tail Lamps', 'Indicators', 'Rear View Mirrors', 'Wipers', 'Windshield & Glass', 'Bumpers', 'Charging Port Cover', 'Portable Charger / Charging Cable', 'Tyres', 'Spare Wheel, Jack & Tools', 'Rims / Wheel Caps', 'Registration Plates', 'Accessories (Tool Kit / Documents)'],
};
export const vehicleCategory = (v) => (v?.kind === 'bike' ? '2 Wheeler' : '4 Wheeler') + (v?.fuel === 'Electric' ? ' EV' : '');
export const partsFor = (v) => PARTS[vehicleCategory(v)];

export const VCRF_TERMS = [
  ['Forced Entry Authorisation', "The customer confirms they are the vehicle's owner or an authorised driver, and has asked the Across Assist team to open the vehicle by force where no key is available. The customer accepts responsibility for any minor damage to locks or trim that results solely from this process."],
  ['Data & Privacy Consent', "The customer agrees that their personal and vehicle details may be shared with Across Assist's service partners, towing operators and insurance providers solely to deliver this assistance, handled under Across Assist's privacy policy at acrossassist.com/privacy."],
  ['Service Eligibility', 'The customer confirms that, to the best of their knowledge, they are eligible for this assistance service. If it is later found that they were not eligible, they agree to bear the cost of the assistance provided.'],
  ['Towing & Recovery Authorisation', 'The customer authorises Across Assist and its service partner to load, secure and tow the vehicle using the method explained, and accepts that ordinary handling risks apply during loading, transit and unloading.'],
  ['Vehicle Condition Acknowledgement', 'The customer confirms that any existing damage has been pointed out and recorded on the Vehicle Damage Mapping page before pickup, and understands this is a visual check at pickup rather than a full workshop inspection.'],
  ['Temporary / Spare Wheel Notice', 'Where a space-saver or temporary wheel is fitted, the customer understands it is for short-distance use only and must be replaced with a permanent wheel at the earliest opportunity; related dashboard warnings do not indicate a new fault.'],
  ['Non-Standard Fitments', 'Where non-standard parts, wheels or accessories are fitted, the customer has asked the team to remove them where necessary to safely load or transport the vehicle, and accepts responsibility for any resulting damage.'],
  ['Valuables & Personal Items', 'The customer confirms they have removed all personal belongings and valuables from the vehicle before handover. Across Assist is not responsible for items left inside the vehicle during pickup, transit or drop-off.'],
  ['Service Satisfaction', 'The customer confirms they are satisfied with the service provided by Across Assist at the time of this handover. Feedback can be shared at support@acrossassist.com.'],
];

export const PHOTO_GROUPS = {
  inc: { t: 'At incident location', n: 4 },
  load: { t: 'Vehicle loading', n: 3 },
  drop: { t: 'At drop location', n: 3 },
};

export const emptyVcrf = () => ({
  pickup: { done: false, items: {}, photos: { inc: [], load: [] } },
  drop: { done: false, items: {}, photos: { drop: [] } },
  signoff: {},
});
export const vcrfDone = (vcrf, tow) => !!(vcrf?.pickup?.done && (!tow || vcrf?.drop?.done));

/* ------------------------------------------------------------------ *
 * Realtime events (Socket.IO)
 * ------------------------------------------------------------------ */
export const EVENTS = Object.freeze({
  CASE_UPDATE: 'case:update', // customer + vendor: full case for that audience
  CASE_LOCATION: 'case:location', // partner location ping for a case
  NOTIFICATION: 'notification',
  VENDOR_OFFER: 'vendor:offer', // vendor: new case offered
  VENDOR_ASSIGNMENT_CLOSED: 'vendor:assignment-closed',
  CRM_CASE: 'crm:case', // CRM: summary row changed
  CRM_EVENT: 'crm:event', // CRM: audit event
  CRM_VENDOR: 'crm:vendor', // CRM: vendor online / location changed
  CRM_WA: 'crm:wa', // CRM: WhatsApp live-chat conversation / message
  CRM_TASK: 'crm:task', // CRM: human-queue task opened / taken / closed (automation journey)
  VOICE_RING: 'voice:ring', // customer + vendor: Across Assist is calling (in-app outbound call) — { ring } or { cancelled: id }
  CHAT_MESSAGE: 'chat:message', // customer: message from the AI assistant / agent (in-house chat app)
  SUBSCRIBE_CASE: 'subscribe:case',
  UNSUBSCRIBE_CASE: 'unsubscribe:case',
  VENDOR_LOCATION: 'vendor:location', // vendor -> server GPS ping
  VENDOR_ALARM: 'vendor:alarm', // server -> vendor: e.g. vehicle not moving after dispatch
});

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */
export function haversineKm(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
/** Straight-line distance inflated by a typical urban road factor. */
export const roadKm = (a, b) => {
  const d = haversineKm(a, b);
  return d == null ? null : +(d * 1.3).toFixed(1);
};
export const etaMinutes = (km) => (km == null ? null : Math.max(1, Math.round((km / SLA.AVG_SPEED_KMPH) * 60)));

export const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
export const initials = (n) => String(n || '').trim().split(/\s+/).map((x) => x[0] || '').join('').slice(0, 2).toUpperCase();
export const isIndianMobile = (m) => /^[6-9]\d{9}$/.test(String(m || ''));
export const normalizeMobile = (m) => {
  let d = String(m || '').replace(/\D/g, '');
  if (d.length > 10 && /^(91|0)/.test(d)) d = d.replace(/^(91|0)/, '');
  return d.slice(0, 10);
};
export const normPlate = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  .replace(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/, (m, a, b, c, d) => [a, b, c, d].filter(Boolean).join(' '));
