/**
 * Across Assist RSA Playbook (Bot), Dec 2026 — the probing questionnaire as an engine.
 *
 * data.json is generated from the PDF by packages/shared/scripts/playbook-extract.py:
 * 163 questions (U- universal opening, R- system routers, the probing trees), 876 answers, 221 outcomes (O-…),
 * 18 safety rules (SAF-…), 28 services (SRV-…), the complaint dictionary (C01–C23) and the issue → service matrix.
 *
 * diagnose() is stateless: give it the vehicle and every answer so far ({ q, a, text }) and it replays the tree
 * from U-01 and returns the next step — a question, a safety rule, or the outcome with its service, dispatch
 * class, confidence and what to book. Chat bot, voice bot and the API all call the same function, so every
 * channel asks the same questions in the same order and lands on the same service.
 *
 * Playbook rules built in:
 *  - Safety first (U-01, U-02); a safety rule that stops the flow is a step of its own; a flag (SAF-09/10/13/16, CVM-…)
 *    is said and the flow continues. A rule already given is never repeated.
 *  - Routers (R-…) are never shown: they pick the tree from the vehicle master (category, power, drive type).
 *  - A question whose display rule does not match the vehicle is skipped along its "Not sure" (safer) path.
 *  - U-05A/B/C are asked only when the vehicle master lacks the fuel, gearbox or drivetrain.
 *  - U-07 "nobody will be at the vehicle" → O-SCHED (no dispatch). KY-02 "not sure" → SAF-15.
 *  - "Something else" needs the customer's own words and goes to the technical desk (O-ESC-UNCLEAR).
 *  - Three "Not sure" answers in a row → live agent.
 */
import { createRequire } from 'node:module';
import { vehicleClass, transmissionOf, drivetrainOf, isEV } from '../towing.js';

const data = createRequire(import.meta.url)('./data.json');
export const PLAYBOOK = data;
export const PLAYBOOK_VERSION = 'RSA Playbook (Bot) · Dec 18, 2026';

const Q = new Map(data.questions.map((q) => [q.id, q]));
const O = new Map(data.outcomes.map((o) => [o.id, o]));
const S = new Map(data.safety.map((s) => [s.id, s]));
const SRV = new Map(data.services.map((s) => [s.id, s]));
const ISSUE = new Map(data.issues.map((i) => [i.id, i]));
export const question = (id) => Q.get(id) || null;
export const outcome = (id) => O.get(id) || null;
export const safetyRule = (id) => S.get(id) || null;
export const service = (code) => SRV.get(code) || null;
export const issue = (id) => ISSUE.get(id) || null;
export const COMPLAINTS = data.complaints.map(({ id, name }) => ({ id, name }));
const codeOf = (s) => String(s || '').trim().split(/\s+/)[0];

/* Reference codes (CRM blueprint, pp. 217–223) live in codes.js so the browser apps can use them without the data. */
import { CONFIDENCE, DISPATCH, TECH_LEVEL, RESOLUTION_CODES, ROOT_CAUSES, CANCEL_REASONS, EMOTIONS, EMOTION_TRENDS } from './codes.js';
export { CONFIDENCE, DISPATCH, TECH_LEVEL, RESOLUTION_CODES, ROOT_CAUSES, CANCEL_REASONS, EMOTIONS, EMOTION_TRENDS };

/* ------------------------------------------------------------------ *
 * Vehicle profile — what the display rules and routers read
 * ------------------------------------------------------------------ */
const SCOOTER = /scoot|activa|jupiter|ntorq|\bdio\b|access|burgman|fascino|ray ?zr|aerox|pleasure|destini|maestro|xoom|zest|vespa|aprilia sr|iqube|ather|450[sx]|rizta|chetak|vida|\bola\b|\bs1\b|qc1|avenis|grazia|wego|pep|ntorq|zoom|simple one|ampere|okinawa|bgauss|river indie/i;
const MOTORCYCLE = /splendor|passion|hf ?deluxe|glamour|xtreme|xpulse|shine|unicorn|hornet|\bsp ?125|cb ?\d|h'?ness|pulsar|platina|\bct ?1|avenger|dominar|apache|raider|radeon|star city|ronin|\bfz\b|mt-?\d|r15|r3\b|duke|\brc ?\d|classic|bullet|meteor|hunter|himalayan|interceptor|continental|scram|guerrilla|jawa|yezdi|\bbsa\b|harley|triumph|kawasaki|ninja|ducati|hayabusa|gixxer|v-?strom|f77|revolt|rv ?400|roadster|motorcycle|bike/i;
/** SUVs / pickups sold with 4x4 or AWD variants: U-05C is asked when the drivetrain is not on record. */
const SUV_4X4 = /thar|scorpio|xuv ?7|xuv ?700|fortuner|hilux|v-?cross|d-?max|gurkha|jimny|endeavour|gloster|tucson|wrangler|compass|meridian|grand vitara|hyryder|land cruiser|legender|harrier|safari|kodiaq|tiguan|alturas|pickup|pik-?up|\bsuv\b/i;
const TAXI = /taxi|cab\b|commercial|fleet|yellow|tourist/i;

const POWER_ANSWER = { 'U-05A-A1': 'petrol', 'U-05A-A2': 'diesel', 'U-05A-A3': 'gas', 'U-05A-A4': 'ev', 'U-05A-A5': 'hybrid' };

function powerOf(v) {
  const f = String(v.power || v.fuel || '').toLowerCase();
  const name = `${v.make || ''} ${v.model || ''} ${v.makeModel || ''} ${v.variant || ''}`;
  if (/^(ev|electric|battery|bev)$|electric/.test(f)) return 'ev';
  if (/hybrid|hev/.test(f)) return 'hybrid';
  if (/cng|lpg|gas/.test(f)) return 'gas';
  if (/diesel/.test(f)) return 'diesel';
  if (/petrol|gasoline/.test(f)) return 'petrol';
  if (isEV({ fuel: v.fuel, make: v.make, model: v.model || v.makeModel, variant: v.variant })) return 'ev';
  if (/hybrid|e:?hev|hycross|hyryder|invicto/i.test(name)) return 'hybrid';
  return null;
}

/**
 * @param {object} v  vehicle as any channel knows it: { cls?, kind, type, make, model, makeModel, fuel, power?,
 *                    transmission, drivetrain, variant, usage?, commercial?, scooter? }
 */
export function profile(v = {}) {
  const name = `${v.make || ''} ${v.model || ''} ${v.makeModel || ''} ${v.variant || ''}`.trim();
  const cls = v.cls || vehicleClass({ kind: v.kind, type: v.type, make: v.make || '', model: v.model || v.makeModel || '' });
  const cat = cls === '2w' ? '2W' : cls === '3w' ? '3W' : '4W';
  const power = powerOf(v);
  let transmission = cat === '4W' ? transmissionOf({ transmission: v.transmission, model: v.model || v.makeModel, variant: v.variant }) : null;
  if (cat === '4W' && power === 'ev') transmission = 'automatic'; // single-speed: no clutch pedal
  const drivetrain = cat === '4W' ? drivetrainOf({ drivetrain: v.drivetrain, make: v.make, model: v.model || v.makeModel, variant: v.variant }) : null;
  const scooter = cat !== '2W' ? false : v.scooter != null ? !!v.scooter : SCOOTER.test(name) ? true : MOTORCYCLE.test(name) ? false : null;
  const commercial = v.commercial != null ? !!v.commercial : cls === '3w' || cls === 'lcv' || TAXI.test(`${v.usage || ''} ${v.type || ''} ${v.policyClass || ''}`);
  return { cls, cat, power, transmission, drivetrain, scooter, commercial, suv: cat === '4W' && SUV_4X4.test(name), name };
}

/* ------------------------------------------------------------------ *
 * Display rules ("Shown when") and routers
 * ------------------------------------------------------------------ */
function vehicleTokenOk(tok, p) {
  const t = tok.trim().toLowerCase();
  if (t === '2w') return p.cat === '2W';
  if (t === '3w') return p.cat === '3W';
  if (t === '4w') return p.cat === '4W';
  if (t.startsWith('2w motorcycle')) return p.cat === '2W' && p.scooter !== true;
  if (t.startsWith('2w scooter')) return p.cat === '2W' && p.scooter !== false;
  if (t.startsWith('4w manual')) return p.cat === '4W' && p.transmission !== 'automatic' && p.power !== 'ev';
  if (t.startsWith('4w automatic')) return p.cat === '4W' && (p.transmission !== 'manual' || p.power === 'hybrid');
  if (t.startsWith('4w (suv')) return p.cat === '4W';
  if (t.startsWith('4w taxi')) return p.cat === '4W' && p.commercial;
  return true;
}
function powerOk(spec, p) {
  if (!p.power) return true; // not known: ask rather than guess
  const s = spec.toLowerCase();
  if (/\ball\b/.test(s)) return true;
  const ok = new Set();
  if (/\bice\b/.test(s)) ['petrol', 'diesel', 'gas'].forEach((x) => ok.add(x));
  if (/hybrid/.test(s)) ok.add('hybrid');
  if (/\bev\b/.test(s)) ok.add('ev');
  if (/petrol/.test(s)) ok.add('petrol');
  if (/diesel/.test(s)) ok.add('diesel');
  if (/cng|lpg/.test(s)) ok.add('gas');
  return ok.has(p.power);
}
export function shownFor(q, p) {
  const s = q.shown || '';
  if (/^Auto/.test(s)) return false;
  if (/^All EV/.test(s)) return !p.power || p.power === 'ev';
  const m = s.match(/^Vehicle in (.+?); power in ([^;]+)/);
  if (!m) return true;
  return m[1].split(',').some((tok) => vehicleTokenOk(tok, p)) && powerOk(m[2], p);
}

const byPower = (p, ev, other) => (p.power === 'ev' ? ev : other);
const ROUTERS = {
  'R-C01': (p) => (p.power === 'ev' ? 'A1' : p.power === 'hybrid' ? 'A2' : 'A3'),
  'R-C02': (p) => byPower(p, 'A1', 'A2'),
  'R-C06': (p) => byPower(p, 'A1', 'A2'),
  'R-C08': (p) => byPower(p, 'A1', 'A2'),
  'R-C12': (p) => byPower(p, 'A1', 'A2'),
  'R-C20': (p) => byPower(p, 'A1', 'A2'),
  'R-C09': (p) => (p.power === 'ev' ? 'A1' : p.power === 'gas' ? 'A2' : 'A3'),
  'R-TY': (p) => ({ '2W': 'A1', '3W': 'A2', '4W': 'A3' }[p.cat]),
  'R-NS07': (p) => ({ '2W': 'A1', '3W': 'A2', '4W': 'A3' }[p.cat]),
  'R-NE02': (p) => (p.cat === '4W' ? 'A1' : 'A2'),
  // Gearbox not known on a car: the automatic tree (selector / shift-lock) is the safer one.
  'R-MV': (p) => (p.cat === '2W' ? (p.scooter ? 'A1' : 'A2') : p.cat === '3W' ? 'A2' : p.transmission === 'manual' ? 'A2' : 'A3'),
};

/* ------------------------------------------------------------------ *
 * Safety rules: what happens after each one (the "Flow after the rule" column)
 * ------------------------------------------------------------------ */
// hold: the flow waits (live agent joins) until one of `resume` is true. direct: say it and go straight on.
const SAF_FLOW = {
  // Resume at AC-02 after medical help; someone hurt in a ditch (ST-03) is already a crane recovery.
  'SAF-01': { hold: [['A1', 'Medical help is arranged; continue with the vehicle', (origin) => (origin === 'ST-03' ? 'O-RECOVERY-HEAVY' : 'AC-02')]] },
  'SAF-02': { hold: [['A1', 'Fire services have cleared the scene', 'O-FIRE-CLEARED']] },
  'SAF-03': { hold: [['A1', 'The smoke has stopped', (origin) => (origin === 'U-01' ? 'U-02' : '@SMOKE-TOW')], ['A2', 'Smoke is increasing or flames appeared', 'SAF-02']] },
  'SAF-04': { hold: [['A1', 'Everyone is away and the area is safe', 'O-FUEL-LEAK']] },
  'SAF-05': { hold: [['A1', 'The gas smell has cleared', 'O-GAS-LEAK']] },
  'SAF-06': { hold: [['A1', 'No smoke or flames now', 'O-ELEC-BURN'], ['A2', 'Smoke or flames now', 'SAF-02']] },
  'SAF-07': { hold: [['A1', 'Fire services have cleared the scene', 'O-EV-THERMAL-EVENT']] },
  'SAF-08': { direct: 'O-EV-ISO' },
  'SAF-11': { direct: 'O-BRK-FAIL' },
  'SAF-12': { direct: 'O-WHEEL-LOOSE' },
  'SAF-14': { direct: 'O-RECOVERY-HEAVY' },
  'SAF-15': { direct: 'O-KEY-LOCKOUT', priority: 'P0' },
  'SAF-18': { hold: [['A1', 'Medical help is arranged; the vehicle can be handled later', 'O-SCHED']] },
};
const SMOKE_TOW = {
  id: 'O-SAF03-TOW', name: 'Smoke from the vehicle – tow once it has stopped (SAF-03)', issues: '', confidence: 'Symptoms identified – fault unknown',
  primary: 'SRV-TOW Towing – method by vehicle rules', alt: '-', dispatch: 'D6 – Tow (method by rule)', escalation: 'No', notes: 'SAF-03: hold 10 min with a live agent, then tow',
};
const handoffOf = (rule) => (/live agent|supervisor|expert/i.test(rule?.supervisor || '') ? rule.supervisor : null);
const ruleView = (r) => r && ({ id: r.id, trigger: r.trigger, say: r.say, emergency: r.emergency, rsa: r.rsa, tow: r.tow, supervisor: r.supervisor, priority: r.priority, flow: r.flow, handoff: handoffOf(r) });

/* ------------------------------------------------------------------ *
 * Outcome → what to book
 * ------------------------------------------------------------------ */
const ISSUE_OF_SRV = {
  'SRV-JMP': 'battery', 'SRV-BAT': 'battery', 'SRV-PNC': 'tyre', 'SRV-TUB': 'tyre', 'SRV-SPR': 'tyre', 'SRV-INF': 'tyre', 'SRV-FUL': 'fuel',
  'SRV-KEY': 'key', 'SRV-KLO': 'key', 'SRV-MEC': 'repair', 'SRV-ELE': 'repair', 'SRV-INS': 'repair', 'SRV-EVA': 'repair', 'SRV-EVC': 'repair',
  'SRV-TOW': 'breakdown', 'SRV-TYR': 'breakdown', 'SRV-TFB': 'breakdown', 'SRV-TFL': 'breakdown', 'SRV-TEV': 'breakdown', 'SRV-WFA': 'breakdown',
  'SRV-WIN': 'breakdown', 'SRV-ACR': 'accident',
};
const NO_DISPATCH_KIND = { 'SRV-PHN': 'phone_fix', 'SRV-REF': 'workshop_referral', 'SRV-ENQ': 'enquiry', 'SRV-SCH': 'scheduled' };

/** What a channel should do with an outcome: book (issue + tow facts), hold for the technical desk, or close without dispatch. */
export function bookingFor(o, p = {}) {
  const primary = codeOf(o.primary);
  const alt = codeOf(o.alt);
  const cls = (o.dispatch.match(/^D\d/) || ['D1'])[0];
  const srv = SRV.get(primary) || {};
  const base = { outcome: o.id, srv: primary, srvName: srv.name || o.primary, alt: alt && alt !== '-' ? alt : null, altName: SRV.get(alt)?.name || null, dispatchClass: cls, dispatchLabel: o.dispatch, tech: srv.tech || null, equipment: srv.equipment || null, pays: srv.pays || null, limits: srv.limits || null, precautions: srv.safety || null };
  if (cls === 'D0') return { ...base, dispatch: false, kind: NO_DISPATCH_KIND[primary] || 'enquiry' };
  if (cls === 'D1' || cls === 'D9') return { ...base, dispatch: false, hold: true, kind: 'tech_desk', issue: 'other' };
  const issueKey = ISSUE_OF_SRV[primary] || 'breakdown';
  const tow = {};
  if (primary === 'SRV-TFL') tow.wheels_roll = false;
  if (primary === 'SRV-TFB' || primary === 'SRV-WFA' || primary === 'SRV-TEV') tow.flatbed = true;
  if (primary === 'SRV-WIN') { tow.stuck = true; if (!alt || alt === '-') tow.extract_only = true; }
  if (/RECOVERY|OVERTURN|DITCH/.test(o.id)) tow.stuck = true;
  return { ...base, dispatch: true, kind: 'dispatch', issue: issueKey, tow: Object.keys(tow).length ? tow : null };
}

/*
 * Customer-facing guidance for the phone-guidance outcomes (SRV-PHN) whose fix has not been confirmed yet.
 * Outcome names and notes in the playbook are written for the agent; these are what the customer hears.
 */
export const PHONE_GUIDANCE = {
  'O-ENG-FLOODED': 'The engine has likely got too much petrol from repeated tries. Please do not crank it again for now: wait 10 to 15 minutes, then try once using the flooded-start steps in your owner’s manual.',
  'O-PHN-CHGPLUG': 'The vehicle will not drive while the charging cable is connected. Please unplug the cable from the vehicle, then switch it off and on again.',
  'O-EV-SW': 'A software update is running. Please let it finish without switching off, following the wait time shown on the screen or in the maker’s app.',
  'O-COOL-DEMAND': 'Please stop in a safe place, switch off the AC and let the engine cool for 30 minutes. Check the coolant level only once it is cold, and never open the radiator cap while it is hot.',
  'O-2W-HOT': 'Please rest the vehicle in the shade for 30 minutes to let the engine cool, then check the engine oil level.',
  'O-COOL-LOW': 'Once the engine is cold (about 30 minutes), top up the coolant reservoir with clean water up to the MAX mark, then drive gently to a workshop for a check.',
  'O-FUELCAP': 'Please use the manual release for the fuel cap or flap (your owner’s manual shows where it is, often near the driver’s seat or inside the boot).',
  'O-REMOTE': 'Please use the metal key blade hidden inside your remote key to unlock the driver’s door by hand.',
  'O-STUCK-PUSH': 'Only if it is safe: with the engine off, two people can gently push the vehicle out onto firm ground. Never stand behind a spinning wheel.',
  'O-FLOOD-SHALLOW': 'Please drive out slowly in a low gear without stopping, and do not switch off while you are in the water.',
  'O-DPF-REGEN': 'The diesel filter needs to clean itself. Only if it is safe and your owner’s manual allows it, drive steadily at a constant speed on an open road until the light goes off.',
  'O-DEF-LOW': 'AdBlue is running low. Please top it up at the nearest fuel pump within the distance shown on the display.',
  'O-EV-REGEN': 'Reduced regenerative braking is normal when the battery is full or cold. Your normal brakes work as usual, so please drive normally.',
  'O-SMOKE-NORMAL': 'Light white vapour on a cold morning is normal condensation and clears as the engine warms up.',
  'O-AC-WATER': 'Clear water dripping under the front passenger side with the AC on is normal AC condensation. There is nothing to worry about.',
  'O-CONN-STUCK': 'Please use the manual connector release shown in your vehicle manual (often a small pull cord in the boot or under the bonnet).',
  'O-SOCKET': 'The vehicle and charger are fine; the problem is that socket. Please charge from the socket that works and get the other one checked by an electrician.',
  'O-INFRA-INCOMPAT': 'That charger does not fit your vehicle. Please use a charger with the right connector type for your vehicle (your vehicle app lists compatible chargers).',
  'O-INFRA-APP': 'Please restart the charging app or retry the payment, or use the help number or QR code on the charging station.',
  'O-PHN-EVMODE': 'Please switch the drive mode to Normal (out of Eco or a limited mode) and try again.',
};
// Answers that already confirm the phone fix worked ("Yes, it starts now") — no need to ask again.
const CONFIRMED = /\b(now|clears|engages|rolls|released|kick starts it|works on another socket|still running)\b|^yes$/i;

function fixCheck(o, booking, last) {
  if (booking.kind === 'workshop_referral') {
    return { text: 'From what you have told me, it is safe to drive gently to the nearest workshop. Can you drive it there?', options: [{ id: 'FIX-A1', text: 'Yes, I will drive to a workshop' }, { id: 'FIX-A2', text: 'No, I need help sent' }] };
  }
  if (booking.kind !== 'phone_fix') return null;
  const guidance = PHONE_GUIDANCE[o.id];
  if (!guidance || (last?.aText && CONFIRMED.test(last.aText) && !/^O-(STUCK|FLOOD)/.test(o.id))) return null;
  return { guidance, text: `${guidance} Did that help?`, options: [{ id: 'FIX-A1', text: 'Yes, that solved it' }, { id: 'FIX-A2', text: 'No, I still need help' }] };
}

// What the customer is told when the call or chat closes without a dispatch (customer-facing versions of the outcome notes).
export const CLOSING_TIPS = {
  'O-PHN-AMTRESET': 'Please get the gearbox checked at a workshop soon.',
  'O-PHN-EVRESET': 'Please get it checked at your dealer within the next few days.',
  'O-PHN-FOB': 'The key fob battery is weak; please replace it soon.',
  'O-PHN-CNGSWITCH': 'You are running on petrol now; please refill CNG at the nearest CNG station.',
  'O-COOL-LOW': 'Please get the cooling system checked at a workshop.',
  'O-EV-LOWSOC': 'Please charge the vehicle soon.',
  'O-CEL-STEADY': 'Please get it checked at a workshop soon.',
  'O-SRS': 'You can drive normally; please get the airbag system checked at a workshop soon.',
  'O-SD-RESTART': 'Please get it checked at a workshop today.',
  'O-BRK-PADS-METAL': 'Please drive a short distance at low speed only, straight to the workshop.',
  'O-CHG-FAIL': 'Please switch off the AC and any lights you do not need on the way.',
  'O-LIMP': 'Please drive gently, and only if it is safe.',
  'O-ACC-MINOR': 'Please take photos of the damage before moving the vehicle; your insurer may need them, and a police report if another vehicle was involved.',
  'O-CNG-FAULT': 'Please run on petrol to a CNG kit workshop.',
  'O-NS-START2W': 'Please ride it to a workshop in daylight.',
  'O-HEV-COOL': 'Please check that the hybrid battery air vent near the rear seat is not blocked.',
  'O-CANCEL-FIXED': 'If any warning light is still on, please get it checked at a workshop.',
};

function outcomeView(o) {
  return { id: o.id, name: o.name, issues: o.issues ? o.issues.split(/,\s*/) : [], confidence: o.confidence, primary: codeOf(o.primary), primaryName: o.primary.replace(/^SRV-\w+\s*/, ''), alt: codeOf(o.alt) === '-' ? null : codeOf(o.alt), altName: o.alt.replace(/^SRV-\w+\s*/, '') || null, dispatch: o.dispatch, escalation: o.escalation, notes: o.notes };
}

/* ------------------------------------------------------------------ *
 * The engine
 * ------------------------------------------------------------------ */
const NOT_SURE = (a) => /^not sure$/i.test(a.text);
const SOMETHING_ELSE = (a) => /^something else/i.test(a.text);
// Answers that only apply to one kind of vehicle. The vehicle is known from the policy, so the others are not offered.
const EV_ONLY = new Set(['U-01-A8', 'U-09-A18', 'WE-01-A6', 'SM-01-A8', 'AC-03-A4']);
const TWO_THREE_ONLY = new Set(['NS-14-A4', 'GC-02-A1', 'ST-02-A1']);
const TWO_ONLY = new Set(['BR-03-A4', 'OH-03-A4', 'KY-01-A2', 'KY-08-A2', 'GC-01-A7', 'WS-01-A5', 'MV-04-A2']);
const FOUR_ONLY = new Set(['ST-02-A2']);
const AUTOMATIC_ONLY = new Set(['GC-01-A5', 'GC-01-A6', 'SM-03-A4']);
export function optionFits(id, p = {}) {
  if (EV_ONLY.has(id)) return !['petrol', 'diesel', 'gas'].includes(p.power);
  if (TWO_THREE_ONLY.has(id)) return p.cat !== '4W';
  if (TWO_ONLY.has(id)) return p.cat === '2W';
  if (FOUR_ONLY.has(id)) return p.cat === '4W';
  if (AUTOMATIC_ONLY.has(id)) return p.cat !== '2W' && p.transmission !== 'manual';
  return true;
}
const optionsOf = (q, p) => q.answers.filter((a) => !p || optionFits(a.id, p)).map((a) => ({ id: a.id, text: a.text, ...(SOMETHING_ELSE(a) ? { freeText: true } : {}) }));

/**
 * @param {object} input
 *   vehicle   see profile()
 *   answers   [{ q: 'U-01', a: 'U-01-A1', text?: customer words }]; a SAF step is answered as { q: 'SAF-03', a: 'SAF-03-A1' }
 *   ctx       { verified (default true), location (bool — U-06 answered by the channel), complaint ('C03'),
 *               raise: ['SAF-17'|'SAF-18'|…] safety rules spotted in free text, coverage: 'active'|'expired'|'none' }
 * @returns {object} { type: 'question'|'safety'|'outcome', ... , path, safety, flags, handoff, profile }
 */
export function diagnose({ vehicle = {}, answers = [], ctx = {} } = {}) {
  const p = profile(vehicle);
  const given = new Map();
  for (const x of answers || []) if (x && x.q) given.set(String(x.q), { a: String(x.a || ''), text: x.text ? String(x.text).slice(0, 500) : '' });
  const path = [];
  const safety = []; // rules said so far, in order (each once)
  const flags = new Set();
  const said = new Set();
  let handoff = null;
  let priority = null;
  let notSureRun = 0;
  let origin = null;
  const raise = (id, why) => {
    const r = S.get(id);
    if (!r) { if (/^CVM-/.test(id)) flags.add(id); return; }
    flags.add(id);
    if (!said.has(id)) { said.add(id); safety.push({ ...ruleView(r), raisedBy: why }); }
    if (r.priority === 'P0' || (r.priority === 'P1' && priority !== 'P0')) priority = r.priority;
    if (handoffOf(r) && !handoff && SAF_FLOW[id]?.hold) handoff = { reason: `${id} ${r.trigger}`, to: r.supervisor };
  };
  const done = (step) => ({ ...step, path, safety, flags: [...flags], priority, handoff, profile: p, complaint: complaintOfPath(path) });
  const ask = (q, extra = {}) => done({ type: 'question', id: q.id, text: q.text.replace(/\s*\((Bot|Agent)\b[^)]*\)\s*$/, ''), options: q.id === 'U-09' ? COMPLAINTS.map((c, i) => ({ id: q.answers[i]?.id, text: c.name, complaint: c.id })).filter((o) => optionFits(o.id, p)).concat([{ id: 'U-09-A24', text: 'Something else', freeText: true }]) : optionsOf(q, p), note: q.note || null, section: q.section, ...extra });

  // Free-text safety (SAF-17 aggression / police, SAF-18 medical not caused by the vehicle, …) is raised first.
  let cur = 'U-01';
  for (const id of ctx.raise || []) {
    if (id === 'SAF-18' && !given.has('SAF-18')) { cur = 'SAF-18'; break; }
    raise(id, 'free text');
    if (id === 'SAF-17') handoff ||= { reason: 'SAF-17 Aggression, police dispute or crowd at the scene', to: 'Supervisor' };
  }
  if (ctx.raise?.includes('SAF-18') && given.has('SAF-18')) raise('SAF-18', 'free text');

  for (let steps = 0; steps < 300; steps++) {
    if (cur === '@SMOKE-TOW') return done({ type: 'outcome', outcome: outcomeView(SMOKE_TOW), booking: bookingFor(SMOKE_TOW, p) });
    if (cur.startsWith('O-')) {
      const o = O.get(cur);
      if (!o) return done({ type: 'error', error: `unknown outcome ${cur}` });
      if (o.id === 'O-ESC-UNCLEAR' || o.id === 'O-ESC-VERIFY' || o.id === 'O-COMPLAINT') handoff ||= { reason: o.name, to: o.escalation };
      const booking = bookingFor(o, p);
      // "Phone guidance, then RSR check": guide first, confirm it worked, else switch to the outcome's other service.
      const fix = fixCheck(o, booking, path.at(-1));
      if (fix) {
        const g = given.get('FIX');
        if (!g || !['FIX-A1', 'FIX-A2'].includes(g.a)) {
          return done({ type: 'question', id: 'FIX', text: fix.text, options: fix.options, guidance: fix.guidance || null, outcome: outcomeView(o), section: 'Phone guidance / referral check' });
        }
        path.push({ q: 'FIX', a: g.a, qText: fix.text, aText: fix.options.find((x) => x.id === g.a).text, ...(g.text ? { text: g.text } : {}) });
        if (g.a === 'FIX-A2') {
          const alt = codeOf(o.alt);
          const fb = alt && alt !== '-' ? bookingFor({ ...o, primary: o.alt, alt: '-', dispatch: alt === 'SRV-REF' ? 'D0 – No dispatch' : 'D2 – Dispatch after phone guidance did not resolve' }, p) : null;
          if (!fb) handoff ||= { reason: `${o.id}: ${booking.kind === 'phone_fix' ? 'phone guidance did not resolve' : 'customer cannot drive to a workshop'} and no other service is listed`, to: 'Live agent' };
          return done({ type: 'outcome', outcome: outcomeView(o), booking: fb ? { ...fb, outcome: o.id, fallbackFrom: booking.srv } : { ...booking, kind: 'handoff' } });
        }
      }
      return done({ type: 'outcome', outcome: outcomeView(o), booking });
    }
    if (cur.startsWith('SAF-')) {
      const rule = S.get(cur);
      raise(cur, origin);
      const flow = SAF_FLOW[cur] || {};
      if (flow.priority) priority = flow.priority;
      if (cur === 'SAF-15') handoff ||= { reason: `${cur} ${rule.trigger}`, to: rule.supervisor };
      if (flow.direct) { path.push({ q: cur, auto: 'safety' }); origin = cur; cur = flow.direct; continue; }
      const opts = (flow.hold || []).map(([a, text, next]) => ({ id: `${cur}-${a}`, text, next: typeof next === 'function' ? next(origin) : next }));
      const g = given.get(cur);
      const pick = g && opts.find((o) => o.id === g.a);
      if (!pick) return done({ type: 'safety', id: cur, rule: ruleView(rule), text: rule.say, options: opts.map(({ id, text }) => ({ id, text })), hold: true });
      path.push({ q: cur, a: pick.id, qText: rule.trigger, aText: pick.text });
      cur = pick.next || 'U-02';
      continue;
    }
    const q = Q.get(cur);
    if (!q) return done({ type: 'error', error: `unknown step ${cur}` });

    // ---- System routers and the universal opening's automatic steps
    if (ROUTERS[q.id]) {
      const a = q.answers.find((x) => x.id === `${q.id}-${ROUTERS[q.id](p)}`) || q.answers[q.answers.length - 1];
      path.push({ q: q.id, a: a.id, auto: 'router', qText: q.text, aText: a.text });
      cur = a.next.split(' ')[0];
      continue;
    }
    if (q.id === 'U-03' && !given.has('U-03')) {
      const a = ctx.coverage === 'expired' || ctx.coverage === 'none' ? 'U-03-A3' : ctx.verified === false ? 'U-03-A2' : 'U-03-A1';
      if (a !== 'U-03-A3' || ctx.stopOnUncovered) { given.set('U-03', { a, auto: true }); }
      else { given.set('U-03', { a: 'U-03-A1', auto: true }); flags.add('PAID'); } // never refuse: paid service, rate card stated before dispatch
    }
    if (q.id === 'U-04') {
      const next = !p.power && !given.has('U-05A') ? 'U-05A' : 'U-05B';
      path.push({ q: 'U-04', auto: 'router', aText: next === 'U-05A' ? 'Fuel/power type missing' : 'Vehicle master checked' });
      cur = next;
      continue;
    }
    if (q.id === 'U-05A' && p.power && !given.has('U-05A')) { cur = 'U-05B'; continue; }
    if (q.id === 'U-05B' && (p.cat !== '4W' || p.transmission || p.power === 'ev') && !given.has('U-05B')) { cur = 'U-05C'; continue; }
    if (q.id === 'U-05C' && !(p.cat === '4W' && p.suv && !p.drivetrain) && !given.has('U-05C')) { cur = 'U-06'; continue; }
    if (q.id === 'U-06' && ctx.location && !given.has('U-06')) given.set('U-06', { a: 'U-06-A1', auto: true });
    if (q.id === 'U-08' && !(p.cat === '3W' || (p.cat === '4W' && p.commercial)) && !given.has('U-08')) { cur = 'U-09'; continue; }
    if (q.id === 'U-09' && !given.has('U-09') && ctx.complaint) {
      const i = COMPLAINTS.findIndex((c) => c.id === ctx.complaint);
      if (i >= 0) given.set('U-09', { a: q.answers[i].id, auto: true });
    }

    // ---- Display rule: a question that does not apply to this vehicle follows its "Not sure" (safer) path.
    if (!q.id.startsWith('U-') && !shownFor(q, p) && !given.has(q.id)) {
      const a = q.answers.find(NOT_SURE) || q.answers.find((x) => !SOMETHING_ELSE(x));
      path.push({ q: q.id, a: a.id, auto: 'hidden', qText: q.text, aText: a.text });
      cur = a.next.split(' ')[0];
      continue;
    }

    const g = given.get(q.id);
    if (!g) return ask(q);
    const a = q.answers.find((x) => x.id === g.a);
    if (!a) return ask(q, { error: 'unknown_answer' });
    if (SOMETHING_ELSE(a) && !g.text && !g.auto) return ask(q, { error: 'free_text_required' });
    path.push({ q: q.id, a: a.id, qText: q.text, aText: a.text, ...(g.text ? { text: g.text } : {}), ...(g.auto ? { auto: 'known' } : {}) });

    // Vehicle master updates from the opening questions.
    if (POWER_ANSWER[a.id]) p.power = POWER_ANSWER[a.id];
    if (a.id === 'U-05B-A1') p.transmission = 'manual';
    if (a.id === 'U-05B-A2') p.transmission = 'automatic';
    if (a.id === 'U-05C-A1' || a.id === 'U-05C-A3') p.drivetrain = 'awd'; // not sure = AWD (safer)
    if (a.id === 'U-05C-A2') p.drivetrain = '2wd';
    if (a.saf) a.saf.split(/[,\s]+/).filter(Boolean).forEach((id) => raise(id, a.id));
    if (a.id === 'U-07-A2') flags.add('UNATTENDED');

    if (NOT_SURE(a) && !g.auto) {
      notSureRun += 1;
      if (notSureRun >= 3 && !handoff) handoff = { reason: 'Three "Not sure" answers in a row', to: 'Live agent within 1 minute' };
    } else notSureRun = 0;

    origin = q.id;
    const next = a.next.split(' ')[0];
    // A safety rule already given is not repeated: its resolution is applied again.
    if (next.startsWith('SAF-') && given.has(next) && said.has(next)) { cur = next; continue; }
    cur = next;
  }
  return done({ type: 'error', error: 'loop' });
}

function complaintOfPath(path) {
  const step = path.find((x) => x.q === 'U-09' && x.a);
  if (!step) return null;
  const i = Number(step.a.split('-A')[1]) - 1;
  return COMPLAINTS[i] || null;
}

/** Answer id for a reply the customer typed or spoke ("2", "haan", "tubeless", the option text, "pata nahi"). */
export function matchAnswer(stepOrQ, reply) {
  const opts = stepOrQ.options || optionsOf(stepOrQ);
  const raw = String(reply || '').trim();
  if (!raw) return null;
  const n = raw.match(/^\s*(\d{1,2})\s*[.)]?\s*$/);
  if (n && opts[Number(n[1]) - 1]) return opts[Number(n[1]) - 1].id;
  const t = norm(raw);
  const direct = opts.find((o) => o.id.toLowerCase() === raw.toLowerCase() || norm(o.text) === t);
  if (direct) return direct.id;
  for (const [id, re] of SYNONYMS) if (opts.some((o) => o.id === id) && re.test(t)) return id;
  if (/\b(not sure|pata nahi|pata nhi|maloom nahi|malum nahi|nahi pata|nhi pata|dont know|don t know|no idea|shayad)\b/.test(t)) return opts.find((o) => /^not sure$/i.test(o.text))?.id || null;
  const yes = /^(yes|y|haan|han|ha|ji|ji haan|hanji|haanji|sahi|correct|bilkul)\b/.test(t);
  const no = /^(no|n|nahi|nahin|nhi|na|nope)\b/.test(t);
  if (yes || no) {
    const hit = opts.find((o) => (yes ? /^yes\b/i : /^no\b/i).test(o.text));
    if (hit) return hit.id;
  }
  // Best word overlap with an option (ignores "Not sure" / "Something else").
  const words = new Set(t.split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
  let best = null; let score = 0;
  for (const o of opts) {
    if (/^(not sure|something else)/i.test(o.text)) continue;
    const ow = norm(o.text).split(' ').filter((w) => w.length > 2 && !STOP.has(w));
    if (!ow.length) continue;
    const hits = ow.filter((w) => words.has(w) || [...words].some((x) => x.length > 4 && (x.startsWith(w) || w.startsWith(x)))).length;
    const s = hits / ow.length + hits * 0.01;
    if (hits && s > score) { best = o; score = s; }
  }
  return score >= 0.34 ? best.id : null;
}
/** Plain replies to the opening questions ("we're safe", "highway pe hoon", "manual hai"). */
const SYNONYMS = [
  ['U-01-A1', /\b(everyone|everybody|we are|we re|i am|i m|all|sab|hum|main)\b.{0,20}\b(safe|fine|ok|okay|theek|thik|surakshit)\b|^(yes|haan|han|ji|ha)\b.{0,25}\bsafe\b|^safe\b|no one (is )?(hurt|injured)|nobody (is )?(hurt|injured)|koi (chot|ghayal) nahi|sab (log )?theek/],
  ['U-02-A1', /\b(home|ghar|office|parking|society|basement parking)\b/],
  ['U-02-A3', /\b(highway|expressway|nh ?\d+|e-?way)\b/],
  ['U-02-A4', /\b(flyover|traffic lane|beech road|middle of the road|blind turn)\b/],
  ['U-02-A2', /\b(city road|main road|road side|roadside|side of the road|sadak|market|on the road)\b/],
  ['U-05B-A1', /\b(manual|clutch pedal hai|clutch hai|mt)\b/],
  ['U-05B-A2', /\b(automatic|auto gear|amt|cvt|dct|at|no clutch)\b/],
  ['U-07-A1', /\b(i will (be|stay)|i ll (be|stay)|main (yahin|yahi|rahunga|rahungi|hoon)|someone will|haan.{0,10}(rahunga|rahungi|hoon))\b/],
  ['U-07-A2', /\b(nobody|no one|koi nahi rahega|unattended|chhod ke|leave it)\b/],
];
const STOP = new Set(['is', 'it', 'my', 'to', 'at', 'on', 'in', 'of', 'me', 'ho', 'the', 'and', 'but', 'with', 'from', 'for', 'are', 'was', 'its', 'not', 'any', 'all', 'can', 'you', 'your', 'has', 'have', 'this', 'that', 'one', 'only', 'still', 'does', 'did', 'into', 'out', 'off', 'mera', 'meri', 'hai', 'hain', 'raha', 'rahi', 'gaya', 'gayi', 'kya', 'aur']);
const norm = (s) => String(s).toLowerCase().replace(/[’']/g, ' ').replace(/[^a-z0-9\u0900-\u097f]+/g, ' ').trim();

/** Complaint (C01–C23) from the customer's own words, using the playbook's English / Hinglish / Hindi dictionary. */
export function classifyComplaint(text) {
  const words = norm(text).split(' ').filter(Boolean);
  if (!words.length) return null;
  const has = (w) => words.some((x) => x === w || (w.length >= 4 && x.length >= 4 && (x.startsWith(w) || w.startsWith(x))));
  let best = null; let score = 0;
  for (const c of data.complaints) {
    for (const phrase of `${c.en};${c.hinglish};${c.hi}`.split(';')) {
      const ws = norm(phrase).split(' ').filter((w) => w.length > 1 && !STOP.has(w));
      if (!ws.length) continue;
      const hitWords = ws.filter(has);
      const hits = hitWords.length;
      // Longer words carry the meaning ("brake", "clutch"); "nahi", "lag" alone do not.
      const weight = (list) => list.reduce((n, w) => n + Math.min(w.length, 8), 0);
      const s = hits === ws.length ? 1 + ws.length * 0.1 : hits >= 2 ? weight(hitWords) / weight(ws) : 0;
      if (s > score) { score = s; best = c; }
    }
  }
  return score >= 0.66 ? { id: best.id, name: best.name, score: +score.toFixed(2) } : null;
}

/** Safety rules spotted in free text at any point of a conversation (works for English, Hinglish and Hindi). */
export function detectSafety(text) {
  const t = ` ${String(text || '').toLowerCase()} `;
  const out = [];
  const add = (id, re) => { if (re.test(t)) out.push(id); };
  add('SAF-01', /injur|hurt|bleed|unconscious|chot|ghayal|zakhm|khoon|behosh|चोट|घायल/);
  add('SAF-02', /\bfire\b|flames?|\baag\b|jal rahi|jal raha|आग/);
  add('SAF-03', /smoke|dhua|dhuan|dhuaan|धुआ/);
  add('SAF-04', /petrol (smell|leak)|diesel (smell|leak)|fuel (smell|leak)|petrol ki (smell|badbu)|tank leak|पेट्रोल.*(लीक|गंध)/);
  add('SAF-05', /gas (smell|leak)|cng (smell|leak)|lpg|hiss|gas ki (smell|badbu)|सीएनजी/);
  add('SAF-06', /burning (smell|plastic)|electrical smell|wire jal|jalne ki (smell|badbu)|plastic jal/);
  add('SAF-07', /battery (smoke|swell|phool|fat|garam|pop)|battery se dhu/);
  add('SAF-09', /highway|expressway|\bnh ?\d|national highway|yamuna|e-?way/);
  add('SAF-10', /flyover|live lane|beech road|middle of the road|blind turn|traffic lane/);
  add('SAF-13', /flood|water( is)? rising|paani (bhar|mein|me)|doob|पानी/);
  add('SAF-15', /(child|baby|kid|bachch?a|bachchi|pet|dog|kutta).{0,30}(locked|inside|andar|band)|(locked|andar|band).{0,30}(child|baby|kid|bachch?a|bachchi|pet|dog)/);
  add('SAF-16', /alone|akeli|akela|isolated|sunsaan|sunsan|raat.{0,10}(akeli|akela|sunsaan)|darr lag|scared/);
  add('SAF-17', /police|crowd|bheed|jhagda|jhagra|fight|maar|threat|dhamki|mob/);
  add('SAF-18', /heart attack|chest pain|faint|chakkar|dizzy|unwell|tabiyat|seizure|labour pain|pregnan|medical emergency|ambulance/);
  if (/suicide|kill myself|end my life|marna chahta|marna chahti|khudkushi|aatmhatya/.test(t)) out.push('SELF_HARM');
  return [...new Set(out)];
}

/** Short case record for the CRM: the question log (Q-IDs + answer IDs, in order), outcome, confidence, service, dispatch. */
export function probeRecord(result, { channel, at = new Date().toISOString(), answers = [] } = {}) {
  const byQ = new Map((answers || []).map((x) => [x.q, x]));
  return {
    version: PLAYBOOK_VERSION, channel, at,
    complaint: result.complaint, profile: result.profile,
    path: result.path.map((x) => ({ ...x, ...(byQ.get(x.q)?.at ? { at: byQ.get(x.q).at } : {}) })),
    outcome: result.outcome || null, booking: result.booking || null,
    safety: result.safety.map((s) => ({ id: s.id, trigger: s.trigger, priority: s.priority })),
    flags: result.flags, priority: result.priority, handoff: result.handoff,
  };
}
