/**
 * Vehicle → tow method master, from the Across Assist RSA Playbook (Bot), Dec 2026:
 * "Towing rules (priority order)", the car / two-wheeler / three-wheeler masters and the MIS corrections.
 *
 * Rules, safest first (the safer method always wins):
 *   1 EV (any class) → flatbed only          2 AWD / 4x4 → 4W flatbed
 *   3 Luxury / low-slung → Zero-Degree        4 Any wheel locked / damaged → flatbed or Zero-Degree
 *   5 2WD automatic → 4W flatbed              6 2WD manual, wheels free → under-lift OK (flatbed default)
 *   7 RWD / body-on-frame SUV → 4W flatbed    8 2W up to ~250 kg → 2W flatbed
 *   9 Heavy motorcycle → Mini Truck           10 3W → 3W flatbed / Mini Truck, never under-lift
 *  11 Small commercial → Mini Truck           12 Ditch / drain / overturned → Hydra first, then flatbed
 * A car not in the master is treated as "flatbed" and flagged for the weekly master-data update.
 * Under-lift is offered only when the car is known to be a 2WD manual: "Not sure" follows the safer path.
 */

const rx = (s) => new RegExp(s, 'i');

/* ---------- pattern lists (make / model text, case-insensitive) ---------- */
const EV_MODEL = rx(String.raw`\b(ev|electric|e[- ]?vitara|ebella|xuv ?400|xuv ?3xo ?ev|be ?6|xev|ioniq|kona|comet|windsor|zs ev|ec3|e-?c3|atto|seal|sealion|emax|e6\b|model [3ysx]|vf ?\d|vf mpv|ev6|ev9|ix\d?|i[457]\b|eq[abcesv]|e-?tron|recharge|c40|ex30|ex40|ex90|taycan|cooper se|countryman e|spectre|iqube|orbiter|tvs x\b|activa e|qc1|vida|chetak|ather|450[sx]|rizta|ola\b|s1\b|roadster x|revolt|rv ?400|rv ?1|rv blaze|ampere|okinawa|simple one|ultraviolette|f77|river indie|bgauss|pure ?ev|e-?luna|zing|gogo|e-?tec|e-?city|e-?xtra|e-?alfa|treo|zor|king ev|elite\+|energie|montra|super auto|super cargo|superick|osm|omega seiki|rage\+|euler|hiload|safar|altigreen|neev|lohia|humsafar|e-?rickshaw|ace ev|tiago\.?ev|tigor\.?ev|punch\.?ev|nexon\.?ev|curvv\.?ev|harrier\.?ev|sierra\.?ev)\b`);
const EV_FUEL = rx(String.raw`\b(ev|electric|battery|bev)\b`);
const HYBRID = rx(String.raw`hybrid|e:?hev|hycross|invicto|hyryder|camry`);
const AUTO_HINT = rx(String.raw`\b(amt|ags|at|cvt|ivt|dct|dsg|dca|automatic|auto)\b`);
const MANUAL_HINT = rx(String.raw`\b(mt|manual)\b`);
const AWD_HINT = rx(String.raw`4x4|4wd|awd|allgrip|4motion|quattro|xdrive|4matic|qwd|dual[- ]motor`);
const AWD_MODEL = rx(String.raw`jimny|gurkha|wrangler|land cruiser|hilux|v-?cross|d-?max|ev6|ev9|grand cherokee`);
/** Body-on-frame or rear-wheel-drive SUVs / MPVs: flatbed even in 2WD. */
const BODY_ON_FRAME = rx(String.raw`bolero|scorpio|thar|innova|fortuner|legender|endeavour|gloster|mu-?x|alturas|trax|marazzo|gurkha|hilux|land cruiser|xylo|quanto|tuv ?300|safari storme|hexa|sumo`);
const LUXURY = rx(String.raw`mercedes|\bbenz\b|\bbmw\b|audi|volvo|jaguar|land rover|range rover|lexus|porsche|\bmini\b|bentley|rolls|lamborghini|ferrari|maserati|aston|mclaren`);
const LOW_SLUNG = rx(String.raw`cyberster|\bseal\b|supra|mustang|\bgt ?86|z4\b|\bslk|\bamg gt|911|boxster|cayman`);
/** Brands / models the master puts on a flatbed only (whatever the transmission). */
const FLATBED_ONLY = rx(String.raw`\bjeep\b|compass|meridian|\bforce\b|isuzu|\bbyd\b|vinfast|tesla|tucson|kodiaq|tiguan|tayron|carnival|zr-?v|m9\b|octavia`);
/** Toyota: only these three (Maruti-built) are fine on an under-lift when manual. */
const TOYOTA_UL = rx(String.raw`glanza|taisor|rumion|etios|liva`);
/** Mahindra: only the XUV 3XO / XUV300 manual is fine on an under-lift. */
const MAHINDRA_UL = rx(String.raw`xuv ?3xo|xuv ?300|kuv ?100`);
/** Makes with a car master row (anything else is a new / unknown make → flatbed and flag it). */
const KNOWN_CAR_MAKE = rx(String.raw`maruti|suzuki|hyundai|tata|mahindra|toyota|kia|honda|renault|nissan|datsun|skoda|volkswagen|\bvw\b|\bmg\b|morris|citro[eë]n|jeep|force|isuzu|byd|vinfast|tesla|ford|chevrolet|fiat`);

const THREE_W = rx(String.raw`\b3 ?w\b|three[- ]?wheel|auto ?rickshaw|e-?rickshaw|\bre compact|maxima|\bape\b|alfa|treo|zor|tvs king|\bking (deluxe|duramax|ev)|atul|\bgem\b|shakti|montra|super auto|superick|\bosm\b|rage\+|omega seiki|euler|hiload|kinetic safar|safar|altigreen|neev|lohia|humsafar|mayuri|saera|\byc\b|gogo|re e-?tec`);
const LCV = rx(String.raw`\bace\b|intra|yodha|supro|jeeto|bolero (pik|pick|maxx|camper)|pik-?up|pickup|\bdost\b|bada dost|super carry|eicher pro|\btruck\b|\btempo\b|goods carrier`);
const HEAVY_BIKE = rx(String.raw`interceptor|continental gt|super meteor|shotgun|bear 650|\b650\b|harley|triumph (?!speed 400|scrambler 400)|kawasaki (?!ninja 300|w175)|\bbmw\b|gold ?wing|africa twin|ducati|hayabusa|\bz900|versys 1000|benelli trk 502|street glide|fat boy|pan america`);
const BIKE_MAKE_EV_DEALER = [
  [rx('iqube|orbiter|tvs x\\b'), 'TVS EV dealer'],
  [rx('ather|rizta|450[sx]'), 'Ather service centre'],
  [rx('chetak'), 'Bajaj Chetak dealer'],
  [rx('vida'), 'Hero Vida dealer'],
  [rx('activa e|qc1'), 'Honda EV dealer'],
  [rx('\\bola\\b|\\bs1\\b'), 'Ola service centre'],
];

const CODE_LABEL = {
  RSR: 'roadside repair van / technician', '2W FBT': '2-wheeler flatbed', UL: 'under-lift', '4W FBT': '4-wheeler flatbed',
  '4W ZeroDegree': 'zero-degree flatbed', 'Mini Truck': 'mini truck', '3W FBT': '3-wheeler flatbed', Hydra: 'Hydra / crane',
};

const yes = (v) => /^(y|yes|true|haan|ha|ji|1)$/i.test(String(v ?? '').trim());
const no = (v) => /^(n|no|false|nahi|nahin|0)$/i.test(String(v ?? '').trim());

/**
 * Vehicle class for towing: '4w' | '2w' | '3w' | 'lcv'.
 * @param {object} v  { kind: 'car'|'bike', type, make, model }
 */
export function vehicleClass(v = {}) {
  const t = `${v.type || ''} ${v.make || ''} ${v.model || ''}`;
  if (/3 ?wheeler|three/i.test(v.type || '') || THREE_W.test(t)) return '3w';
  if (v.kind === 'bike' || /2 ?wheeler|two/i.test(v.type || '')) return '2w';
  if (LCV.test(t)) return 'lcv';
  return '4w';
}

/** 'manual' | 'automatic' | null (unknown). */
export function transmissionOf(v = {}) {
  const t = String(v.transmission || '').toLowerCase();
  if (/auto|amt|ags|cvt|dct|dsg|ivt|at\b/.test(t)) return 'automatic';
  if (/man|mt\b/.test(t)) return 'manual';
  const m = `${v.model || ''} ${v.variant || ''}`;
  if (AUTO_HINT.test(m)) return 'automatic';
  if (MANUAL_HINT.test(m)) return 'manual';
  return null;
}

/** 'awd' | '2wd' | null (unknown). */
export function drivetrainOf(v = {}) {
  const d = String(v.drivetrain || '').toLowerCase();
  if (/awd|4x4|4wd|four|all/.test(d)) return 'awd';
  if (/2wd|fwd|rwd|two|front|rear/.test(d)) return '2wd';
  const m = `${v.make || ''} ${v.model || ''} ${v.variant || ''}`;
  if (AWD_HINT.test(m) || AWD_MODEL.test(m)) return 'awd';
  return null;
}

export function isEV(v = {}) {
  const fuel = String(v.fuel || '');
  const name = `${v.make || ''} ${v.model || ''} ${v.variant || ''}`;
  if (EV_FUEL.test(fuel)) return true;
  if (/\b(ev|electric)\b|\.ev\b/i.test(name)) return true; // the model name says so
  return !/petrol|diesel|cng|lpg|hybrid/i.test(fuel) && EV_MODEL.test(name);
}

/**
 * The tow method for one vehicle.
 * @param {object} v    vehicle { kind, type, make, model, fuel, transmission?, drivetrain?, variant? }
 * @param {object} cond what the customer told us: { wheelsRoll: 'yes'|'no', stuck: true (ditch / drain / mud / basement / overturned),
 *                      accident: true, steeringLocked: true }
 * @returns {{ cls, fleet: string[], method: string, reason: string, toEvDealer?: string, notes: string[], ask: string[], flags: object }}
 *   fleet: CAPS codes able to do this job, best first (Hydra, when needed, comes first: recovery before the tow).
 *   ask:   questions still worth asking (in the playbook's order) because the answer could change the method.
 */
export function towPlan(v = {}, cond = {}) {
  const make = String(v.make || '');
  const name = `${make} ${v.model || ''} ${v.variant || ''}`;
  const cls = vehicleClass(v);
  const ev = isEV(v);
  const hybrid = HYBRID.test(`${name} ${v.fuel || ''}`);
  const gas = /cng|lpg/i.test(v.fuel || '') || /cng|freedom/i.test(name);
  const tx = transmissionOf(v);
  const dt = drivetrainOf(v);
  const wheelsBad = no(cond.wheelsRoll) || yes(cond.wheelsLocked);
  const stuck = cond.stuck === true || yes(cond.stuck);
  const notes = [];
  const ask = [];
  const flags = { ev, hybrid, gas, awd: dt === 'awd', luxury: false, heavy: false, unknownModel: false };
  let fleet; let reason;

  if (cls === '2w') {
    flags.heavy = HEAVY_BIKE.test(name);
    if (flags.heavy) { fleet = ['Mini Truck', '2W FBT', '4W FBT']; reason = 'Heavy motorcycle (over about 250 kg): mini truck, or a flatbed with a ramp, two loaders and soft straps'; }
    else { fleet = ['2W FBT', 'Mini Truck']; reason = 'Two-wheelers are carried upright on a 2-wheeler flatbed'; }
    if (/scooty|activa|jupiter|ntorq|dio|access|burgman|fascino|rayzr|aerox|pleasure|destini|xoom|zest|vespa|aprilia sr|iqube|ather|chetak|vida|ola|rizta|scooter/i.test(name)) notes.push('Scooter: carry it on the centre-stand area; do not lift by the body panels.');
    if (cond.steeringLocked) notes.push('Handle is locked: ask the customer to unlock before loading; if the key is lost, two loaders lift it with the front wheel on a dolly.');
    if (ev) notes.push('EV: switch off and remove the key or fob before loading; never push it in reverse or park-assist mode on the ramp.');
    if (/f77|ultraviolette/i.test(name)) notes.push('Ultraviolette F77: strap carefully.');
  } else if (cls === '3w') {
    if (/montra|super auto|super cargo|superick/i.test(name)) { fleet = ['4W FBT', '3W FBT', 'Mini Truck']; reason = 'Montra electric 3-wheeler: 4-wheeler or 3-wheeler flatbed, to a Montra dealer'; }
    else if (/e-?rickshaw|mayuri|saera|\byc\b/i.test(name)) { fleet = ['Mini Truck', '3W FBT', '4W FBT']; reason = 'E-rickshaw: mini truck'; }
    else { fleet = ev ? ['3W FBT', '4W FBT', 'Mini Truck'] : ['3W FBT', 'Mini Truck', '4W FBT']; reason = 'Three-wheelers go on a 3-wheeler flatbed or mini truck, never an under-lift (the single front wheel is unstable when lifted)'; }
    notes.push('Never tow a three-wheeler on an under-lift.');
    if (gas) notes.push('CNG / LPG: check for a gas smell or hissing before loading; close the cylinder valve.');
    notes.push('Passengers must get out first (nobody rides in a towed vehicle); unload cargo if heavy.');
  } else if (cls === 'lcv') {
    fleet = ['Mini Truck', '4W FBT'];
    reason = 'Small commercial vehicle: mini truck or a heavy flatbed by gross weight';
    notes.push('Unload the cargo before towing.');
    if (gas) notes.push('CNG: check for a gas smell or hissing before loading; close the cylinder valve.');
  } else {
    // Cars — default is the 4-wheeler flatbed; under-lift only where the master allows it.
    flags.luxury = LUXURY.test(make) || LUXURY.test(name);
    const lowSlung = LOW_SLUNG.test(name);
    const known = KNOWN_CAR_MAKE.test(make) || flags.luxury;
    flags.unknownModel = !known;
    const bodyOnFrame = BODY_ON_FRAME.test(name);
    const flatOnly = FLATBED_ONLY.test(name) || (/toyota/i.test(make) && !TOYOTA_UL.test(name)) || (/mahindra/i.test(make) && !MAHINDRA_UL.test(name))
      || (/skoda|volkswagen|\bvw\b/i.test(make) && /dsg/i.test(name)) || (/ford/i.test(make) && /endeavour/i.test(name));
    if (ev) { fleet = lowSlung || flags.luxury ? ['4W ZeroDegree', '4W FBT'] : ['4W FBT', '4W ZeroDegree']; reason = 'Electric car: flatbed only (towing on the wheels can damage the motor and battery)'; notes.push('EV: put it in neutral / tow mode and switch off before loading; never tow with the driven wheels on the road.'); }
    else if (lowSlung || flags.luxury) { fleet = ['4W ZeroDegree', '4W FBT']; reason = flags.luxury ? 'Luxury car (usually AWD, often air suspension): zero-degree or flatbed, never an under-lift' : 'Low-slung car: zero-degree flatbed'; }
    else if (dt === 'awd') { fleet = ['4W FBT', '4W ZeroDegree']; reason = '4x4 / AWD: flatbed only'; }
    else if (bodyOnFrame) { fleet = ['4W FBT', '4W ZeroDegree']; reason = 'Body-on-frame / rear-wheel-drive SUV: flatbed'; }
    else if (hybrid) { fleet = ['4W FBT', '4W ZeroDegree']; reason = 'Strong hybrid: flatbed only'; }
    else if (flatOnly) { fleet = ['4W FBT', '4W ZeroDegree']; reason = 'This model is flatbed only in the vehicle master'; }
    else if (!known) { fleet = ['4W FBT', '4W ZeroDegree']; reason = 'Model not in the vehicle master yet: flatbed until ops adds it'; }
    else if (tx === 'automatic') { fleet = ['4W FBT', '4W ZeroDegree']; reason = 'Automatic: flatbed'; }
    else if (tx === 'manual') { fleet = ['4W FBT', 'UL', '4W ZeroDegree']; reason = '2WD manual: flatbed, or an under-lift with the driven (front) wheels lifted'; }
    else { fleet = ['4W FBT', '4W ZeroDegree']; reason = 'Transmission not known: flatbed (under-lift only once it is confirmed to be a manual)'; ask.push('transmission'); }
    if (dt == null && (fleet.includes('UL') || ask.includes('transmission')) && /grand vitara|harrier|tucson|4x4|awd/i.test(name)) ask.push('drivetrain');
    if (fleet.includes('UL')) notes.push('Under-lift only with the front (driven) wheels lifted, in neutral, handbrake off.');
  }

  if (cond.flatbed) {
    // The probing outcome makes the flatbed mandatory (brake / gearbox failure, wrong fuel, EV): never an under-lift.
    fleet = fleet.filter((k) => k !== 'UL');
    if (!fleet.length) fleet = cls === '2w' ? ['2W FBT'] : ['4W FBT'];
  }
  if (wheelsBad) {
    // A wheel that does not roll can never go on an under-lift.
    fleet = fleet.filter((k) => k !== 'UL');
    if (cls === '4w' && !fleet.includes('4W ZeroDegree')) fleet.push('4W ZeroDegree');
    notes.push('A wheel is jammed or damaged: load with dollies or a zero-degree flatbed; never drag it.');
    reason += '; a wheel does not roll, so no under-lift';
  } else if (cond.wheelsRoll == null && !stuck && cls !== '2w') ask.push('wheels_roll');
  if (cond.accident) notes.push('Accident vehicle: photograph the damage before loading; do not start the engine if anything leaks.');
  if (stuck) {
    fleet = ['Hydra', ...fleet.filter((k) => k !== 'Hydra' && k !== 'UL')];
    reason = `In a ditch / drain / mud / basement or overturned: Hydra or crane extraction first (usually paid — consent before dispatch), then ${CODE_LABEL[fleet[1]] || 'a flatbed'}`;
    notes.push('Recovery first: the Hydra / crane pulls it out, then load it on the carrier.');
  }

  const evDealer = ev ? (BIKE_MAKE_EV_DEALER.find(([r]) => r.test(name))?.[1] || (cls === '3w' && /montra/i.test(name) ? 'Montra dealer' : 'nearest authorised EV dealer')) : undefined;
  return {
    cls, fleet, method: fleet.map((k) => CODE_LABEL[k] || k).join(' or '), reason,
    toEvDealer: evDealer, notes: [...new Set(notes)], ask: [...new Set(ask)], flags,
  };
}

/** Short label for a fleet code. */
export const towLabel = (code) => CODE_LABEL[code] || code;

/** Conditions for towPlan from a case (intake answers + incident), so dispatch and the bots read the same facts. */
export function towConditions(c = {}) {
  const t = c.intake?.tow || {};
  const answers = (c.intake?.answers || []).map((x) => `${x?.q || ''} ${x?.a || ''}`).join(' · ');
  return {
    wheelsRoll: t.wheels_roll ?? t.wheelsRoll ?? null,
    stuck: t.stuck === true || /^(ditch|drain|mud|basement|overturned|water|yes)$/i.test(String(t.stuck || '')) || /\b(ditch|drain|nala|naala|khai|gaddha|overturn|palat)/i.test(answers),
    accident: c.issue === 'accident' || c.service === 'accident',
    steeringLocked: yes(t.steering_locked),
    // Playbook outcome said flatbed mandatory (SRV-TFB / SRV-TEV / SRV-WFA) or extraction only (SRV-WIN).
    flatbed: t.flatbed === true,
    extractOnly: t.extract_only === true,
  };
}
