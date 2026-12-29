// Customer conversation: Gen AI understands free text, a deterministic state machine decides the
// next step. Order of the claim flow (advance()):
//   identify (CRM lookup by WhatsApp number → else registered number + OTP)
//   → vehicle → active plan check → problem → mandatory questions → location → confirm
//   → CRM case → dealer assignment
// The customer can jump in anywhere (e.g. first message "my tyre burst on NH48, no spare") and ask
// service questions or ask for an agent mid-flow; the flow resumes where it left off.
import { config } from '../config.js';
import { log } from '../lib/log.js';
import { save } from '../lib/store.js';
import { maskPhone, phone10, randomDigits } from '../lib/util.js';
import { getCategory, questionsFor, answerLabel, vehicleClassOf, tyreOutcome } from '../data/catalogue.js';
import { crm } from '../integrations/crm.js';
import { sendOtp } from '../integrations/sms.js';
import * as wa from '../channels/whatsapp.js';
import * as ai from '../ai/index.js';
import { matchOption, detectConcern, detectBehaviour } from '../ai/rules.js';
import { setStage, resetFlow, emptyDraft, recentHistory, transcriptOf } from './sessions.js';
import { t, STATUS_LABEL, SERVICE_LABEL, LANGUAGES, chooseLanguageText, dayGreeting } from './i18n.js';
import { createHandoff, forwardToAgent } from './handoff.js';
import { askRating } from './caseEvents.js';
import { probeOf, probeStep, sayNewSafety, askProbe, recordAnswer, matchTyped, raiseFromText, answersForCrm, trackEmotion, prefillFromText, inLang, BOT_CODE } from './probe.js';
import { CLOSING_TIPS } from '@rsa/shared/playbook';

/** How the customer is addressed (script A0): first name, with "जी" in Hindi. No Mr./Ms. is guessed. */
function honorific(s) {
  const first = String(s.customerName || s.profileName || '').trim().split(/\s+/)[0] || '';
  if (!first) return '';
  return s.lang === 'hi' ? `${first} जी` : first;
}
/** t() with the customer's name filled in. */
const tt = (s, key, vars = {}) => t(s.lang, key, { name: honorific(s), ...vars });

const menuButtons = (lang) => [
  { id: 'MENU_REGISTER', title: t(lang, 'btnRegister') },
  { id: 'MENU_TRACK', title: t(lang, 'btnTrack') },
  { id: 'MENU_AGENT', title: t(lang, 'btnAgent') },
];

const MID_FLOW = new Set(['await_registered_phone', 'await_otp', 'await_vehicle', 'await_problem', 'await_field', 'await_probe', 'await_location', 'await_confirm', 'await_change']);
const inFlow = (s) => MID_FLOW.has(s.stage);

// Rough geocoding for typed addresses (dealer ranking). Production: a geocoding API.
const CITY_COORDS = [
  [/gurgaon|gurugram|cyber hub|golf course|sohna/i, { lat: 28.4595, lng: 77.0266 }],
  [/manesar|nh ?48|kherki/i, { lat: 28.3575, lng: 76.9395 }],
  [/noida|greater noida/i, { lat: 28.5355, lng: 77.391 }],
  [/delhi|connaught|dwarka|saket|karol bagh/i, { lat: 28.6139, lng: 77.209 }],
];
const approxCoords = (text) => CITY_COORDS.find(([re]) => re.test(text))?.[1] || {};

// ── Identification ──────────────────────────────────────────────────────────

async function loadCustomer(s) {
  return s.customerId ? crm.getCustomer(s.customerId) : null;
}

async function issueOtp(s, registeredPhone) {
  s.otp = { code: randomDigits(config.otp.length), phone: registeredPhone, expiresAt: Date.now() + config.otp.ttlMs, attempts: 0 };
  save();
  await sendOtp(registeredPhone, s.otp.code);
}

async function identify(s) {
  const c = await crm.findCustomerByPhone(s.phone);
  if (c) {
    Object.assign(s, { customerId: c.id, customerName: c.name, verified: true });
    save();
    log(s.phone, 'crm', `CRM: customer matched by WhatsApp number`, `${c.name} · ${c.id} — WhatsApp number = registered number, so no OTP needed`);
    await wa.sendText(s.phone, tt(s, 'identified'));
    return true;
  }
  log(s.phone, 'crm', `CRM: WhatsApp number not registered`, 'Asking for the registered mobile number + OTP');
  setStage(s, 'await_registered_phone');
  await wa.sendText(s.phone, tt(s, 'askRegisteredPhone'));
  return false;
}

async function onRegisteredPhone(s, text) {
  const p = phone10(text);
  if (p.length !== 10) return wa.sendText(s.phone, tt(s, 'invalidPhone'));
  const c = await crm.findCustomerByPhone(p);
  if (!c) {
    s.lookupFailures += 1;
    save();
    if (s.lookupFailures >= 3) {
      await wa.sendText(s.phone, tt(s, 'tooManyFailures'));
      return createHandoff(s, 'Could not find customer in CRM after 3 attempts', { notifyCustomer: true });
    }
    return wa.sendText(s.phone, tt(s, 'phoneNotFound', { phone: p }));
  }
  s.pendingPhone = p;
  await issueOtp(s, p);
  setStage(s, 'await_otp');
  return wa.sendText(s.phone, tt(s, 'otpSent', { masked: maskPhone(p) }));
}

async function onOtp(s, text) {
  const code = String(text).replace(/\D/g, '');
  if (!s.otp) return identify(s);
  if (Date.now() > s.otp.expiresAt) {
    await issueOtp(s, s.otp.phone);
    return wa.sendText(s.phone, tt(s, 'otpExpired'));
  }
  if (code !== s.otp.code) {
    s.otp.attempts += 1;
    save();
    const left = config.otp.maxAttempts - s.otp.attempts;
    log(s.phone, 'otp', `Wrong OTP (${s.otp.attempts}/${config.otp.maxAttempts})`);
    if (left <= 0) {
      s.otp = null;
      await wa.sendText(s.phone, tt(s, 'tooManyFailures'));
      return createHandoff(s, 'OTP verification failed 3 times');
    }
    return wa.sendText(s.phone, tt(s, 'otpWrong', { left }));
  }
  const c = await crm.findCustomerByPhone(s.otp.phone);
  Object.assign(s, { customerId: c.id, customerName: c.name, verified: true, otp: null, pendingPhone: null });
  save();
  log(s.phone, 'otp', `OTP verified — ${c.name} (${c.id})`);
  await wa.sendText(s.phone, tt(s, 'verified'));
  return advance(s);
}

// ── Steps ───────────────────────────────────────────────────────────────────

async function askVehicle(s, customer) {
  setStage(s, 'await_vehicle');
  return wa.sendList(
    s.phone,
    tt(s, 'chooseVehicle'),
    tt(s, 'chooseVehicleBtn'),
    customer.vehicles.map((v) => ({ id: `VEH:${v.registration}`, title: v.registration, description: `${v.makeModel} · ${v.policy.plan} · ${v.policy.status}` })),
  );
}

async function announceVehicle(s, v) {
  log(s.phone, 'crm', `Vehicle ${v.registration}: plan ${v.policy.plan} (${v.policy.status})`, `Policy ${v.policy.number}, valid till ${v.policy.validTill}`);
  return wa.sendText(s.phone, tt(s, 'vehicleSelected', { model: v.makeModel, reg: v.registration, plan: v.policy.plan, till: v.policy.validTill }));
}

// "Stop asking, just send someone" (script scenario 30): only whether the vehicle moves, then the location.
const MINIMAL_FIELDS = new Set(['vehicle_drivable']);

/** Questions that apply to this vehicle (a scooter is never asked about a stepney) and to the answers so far. */
const qsFor = (s, cat = getCategory(s.draft.categoryCode)) => questionsFor(cat, s.vehicleCls || null, s.draft.answers);
/** Every question that could apply to this vehicle (for accepting answers given out of order). */
const allQsFor = (s, cat = getCategory(s.draft.categoryCode)) => questionsFor(cat, s.vehicleCls || null);

/** On-spot repair or tow, decided from the answers (playbook tyre trees). Null for other services. */
function planFor(s) {
  if (s.draft.categoryCode !== 'FLAT_TYRE') return null;
  return tyreOutcome(s.vehicleCls || '4w', s.draft.answers);
}

function nextMissingQuestion(s) {
  return (
    qsFor(s).find((q) => q.required && (!s.draft.minimal || MINIMAL_FIELDS.has(q.field)) && !String(s.draft.answers[q.field] ?? '').trim()) || null
  );
}

/** "Got it, thanks." before the next question when the customer's typed answer was understood. */
function withAck(s, text) {
  const kind = s.ackNext;
  if (!kind) return text;
  s.ackNext = false;
  // Script A2 step 3 / A3 S5: an unsafe spot gets safety advice, "no one hurt" gets relief — instead of a plain thank-you.
  if (kind === 'hazard') return `${tt(s, 'hazardAdvice')}\n\n${text}`;
  if (kind === 'relief') return `${tt(s, 'safeRelief')}\n\n${text}`;
  const acks = tt(s, 'ack');
  const ack = acks[Math.floor(Math.random() * acks.length)];
  return ack ? `${ack} ${text}` : text;
}

/** Thank-you to use for an answer just given (script A1: thank after every answer). */
function ackFor(field, value) {
  if (field === 'customer_safe' && value === 'no') return 'hazard';
  if (field === 'injuries' && value === 'no_injury') return 'relief';
  return true;
}

async function askQuestion(s, q, prefix = '') {
  s.pendingField = q.field;
  setStage(s, 'await_field');
  const text = prefix ? `${prefix} ${q[s.lang] || q.en}` : withAck(s, q[s.lang] || q.en);
  if (!q.options) return wa.sendText(s.phone, text);
  const opts = q.options.map((o) => ({ id: `ANS:${q.field}:${o.id}`, title: o[s.lang] || o.en }));
  return opts.length <= 3 ? wa.sendButtons(s.phone, text, opts) : wa.sendList(s.phone, text, s.lang === 'hi' ? 'चुनें' : 'Choose', opts);
}

function confirmText(s, customer, step = null) {
  const v = customer.vehicles.find((x) => x.registration === s.vehicleReg);
  const cat = getCategory(s.draft.categoryCode) || getCategory('OTHER_MECHANICAL');
  const b = step?.booking;
  const hi = s.lang === 'hi';
  const lines = step
    ? step.path.filter((x) => x.a && !x.auto && !/^SAF-/.test(x.q)).slice(-6).map((x) => `• ${x.qText.replace(/\?.*$/, '')}: *${x.aText}*`)
    : [];
  if (b) {
    lines.push(`• ${hi ? 'मदद' : 'Help planned'}: *${b.srvName}*${b.hold ? (hi ? ' (पहले एक्सपर्ट कॉल करेंगे)' : ' (an expert calls you first)') : b.kind === 'scheduled' ? (hi ? ' (बाद का समय तय होगा)' : ' (for later — we confirm the time)') : ''}`);
    if (b.pays && !/^nothing$/i.test(b.pays.trim())) lines.push(`• ${hi ? 'मौके पर भुगतान' : 'Paid on the spot'}: *${b.pays}*${hi ? ' — कन्फ़र्म करने का मतलब है आप सहमत हैं' : ' — confirming means you agree'}`);
  }
  return tt(s, 'confirm', {
    vehicle: `${v.makeModel} (${v.registration})`,
    category: step?.complaint?.name || cat[s.lang] || cat.en,
    summary: s.draft.summary || '-',
    address: s.draft.location.address || `${s.draft.location.lat}, ${s.draft.location.lng}`,
    answers: lines.join('\n'),
    priority: s.draft.emergency || step?.priority === 'P0',
  });
}

/** Decide and send the next step. The single source of truth for flow order. */
async function advance(s) {
  // 1. Identify + verify
  if (!s.customerId || !s.verified) {
    const ok = await identify(s);
    if (!ok) return;
  }
  const customer = await loadCustomer(s);

  // Track-only goal ends here.
  if (s.goal === 'track') {
    s.goal = null;
    setStage(s, 'idle');
    return showTracking(s);
  }

  // 2. Vehicle
  let vehicle = customer.vehicles.find((v) => v.registration === s.vehicleReg);
  if (!vehicle) {
    if (customer.vehicles.length > 1) return askVehicle(s, customer);
    vehicle = customer.vehicles[0];
    s.vehicleReg = vehicle.registration;
    save();
    await announceVehicle(s, vehicle);
  }
  s.vehicleCls = vehicleClassOf(vehicle);

  // Playbook U-01: safety comes before everything, coverage included — never hand over without the safety advice.
  if (vehicle.policy.status !== 'active' && (s.draft.emergency || s.draft.answers.injuries === 'injured') && !s.draft.emergencyNoted) return safetyInterrupt(s, 'Safety interrupt: injury / fire / danger (plan not active)');

  // 3. Plan must be active — otherwise a human takes over (no automatic case). Playbook O-COV-PAID: never refuse —
  //    the colleague offers a paid service with the rate card.
  if (vehicle.policy.status !== 'active') {
    log(s.phone, 'rule', `Plan ${vehicle.policy.status} — automatic registration blocked`);
    await wa.sendText(
      s.phone,
      vehicle.policy.status === 'expired'
        ? tt(s, 'policyExpired', { reg: vehicle.registration, till: vehicle.policy.validTill })
        : tt(s, 'policyInactive', { reg: vehicle.registration, status: vehicle.policy.status }),
    );
    return createHandoff(s, `Plan ${vehicle.policy.status} for ${vehicle.registration} — playbook O-COV-PAID: offer a paid service (quote the rate card, record consent), then continue the probing`, { notifyCustomer: false });
  }

  // 4. Problem
  if (!s.draft.categoryCode) {
    setStage(s, 'await_problem');
    return wa.sendText(s.phone, tt(s, 'askProblem'));
  }
  const cat = getCategory(s.draft.categoryCode);
  if (!s.draft.announced) {
    s.draft.announced = true;
    save();
    await wa.sendText(s.phone, tt(s, 'understood', { category: cat[s.lang] || cat.en }));
  }
  // Script A3 — safety interrupt: injury, fire, smoke or danger → 112 advice and a senior colleague, at any step.
  if ((s.draft.emergency || s.draft.answers.injuries === 'injured') && !s.draft.emergencyNoted) return safetyInterrupt(s, 'Safety interrupt: injury / fire / danger');

  // 5. Playbook probing (Across Assist RSA Playbook): safety → where → vehicle data if missing → location →
  //    attended? → passengers / goods → the probing tree for this complaint and vehicle → outcome.
  const step = probeStep(s, vehicle);
  s.pendingField = null;
  await sayNewSafety(s, step);
  if (step.handoff && !s.draft.probeHandoff) {
    s.draft.probeHandoff = true;
    if (s.draft.emotion) s.draft.emotion.handover_reason = step.handoff.reason;
    save();
    log(s.phone, 'rule', `Playbook hand-over: ${step.handoff.reason}`, step.handoff.to);
    if (step.type !== 'outcome' || !step.booking.dispatch) {
      await wa.sendText(s.phone, tt(s, 'probeHandoff'));
      return createHandoff(s, `Playbook: ${step.handoff.reason} (${step.handoff.to})`, { notifyCustomer: false, priority: step.priority === 'P0' || step.priority === 'P1' });
    }
  }
  if (step.type === 'error') {
    log(s.phone, 'rule', `Playbook engine error: ${step.error}`);
    return createHandoff(s, `Probing could not continue (${step.error})`, { notifyCustomer: true });
  }
  if (step.type === 'question' && step.id === 'U-06') {
    setStage(s, 'await_location');
    return wa.requestLocation(s.phone, withAck(s, tt(s, 'askLocation')));
  }
  if (step.type === 'question') return askProbe(s, step, s.ackNext ? withAck(s, '').trim() : '');
  if (step.type === 'safety') {
    // A safety rule that stops the flow: the instruction is out, a colleague takes over now.
    log(s.phone, 'rule', `Safety hold ${step.id}: ${step.rule.trigger}`, step.rule.emergency);
    s.draft.emergency = true;
    s.draft.emergencyNoted = true;
    save();
    return createHandoff(s, `Playbook ${step.id} ${step.rule.trigger} — ${step.rule.supervisor}`, { notifyCustomer: true, priority: true });
  }

  // 6. Outcome
  const b = step.booking;
  log(s.phone, 'rule', `Playbook outcome ${step.outcome.id}: ${step.outcome.name}`, `${b.srv} · ${b.dispatchClass} · ${step.outcome.confidence}`);
  if (!b.dispatch && !b.hold && b.kind !== 'scheduled') return closeWithoutDispatch(s, step, customer, vehicle);
  if (!s.draft.location) {
    setStage(s, 'await_location');
    return wa.requestLocation(s.phone, withAck(s, tt(s, 'askLocation')));
  }

  // 7. Confirm (paid items stated before dispatch; the tap is the customer's consent)
  s.ackNext = false;
  setStage(s, 'await_confirm');
  return wa.sendButtons(s.phone, confirmText(s, customer, step), [
    { id: 'CONFIRM_YES', title: tt(s, 'btnConfirm') },
    { id: 'CONFIRM_CHANGE', title: tt(s, 'btnChange') },
    { id: 'CONFIRM_CANCEL', title: tt(s, 'btnCancel') },
  ]);
}

/** Playbook D0 outcomes: phone fix, workshop referral or an enquiry — nobody is sent; the CRM still gets the record. */
async function closeWithoutDispatch(s, step, customer, vehicle) {
  const o = step.outcome;
  const b = step.booking;
  const id = o.id;
  crm.logInteraction({
    extId: `chat:probe:${s.phone}:${s.draft.flowId}`, phone: s.phone, channel: s.channel === 'web' ? 'web' : 'whatsapp', direction: 'in', endedAt: new Date().toISOString(),
    summary: `Playbook ${id} — ${o.name} (${b.srv}, no dispatch)`, intent: b.kind, sentiment: s.draft.emotion?.emotion || 'calm', transcript: transcriptOf(s).slice(-20000),
    meta: { language: s.lang, probe: { complaint: step.complaint, path: step.path, outcome: o, booking: b, safety: step.safety.map((x) => x.id) }, emotion: s.draft.emotion || null },
  }).catch((e) => log(s.phone, 'crm', 'interaction not logged', e.message));
  const done = async (key, vars = {}) => {
    s.draft = emptyDraft();
    setStage(s, 'idle');
    // Customer-facing version of the outcome note (e.g. "replace the fob battery soon"), never the agent note itself.
    const tip = CLOSING_TIPS[id] ? (await inLang(s, [CLOSING_TIPS[id]]))[0] : '';
    await wa.sendText(s.phone, [tt(s, key, vars), tip].filter(Boolean).join(' '));
    return wa.sendButtons(s.phone, tt(s, 'anythingElse'), menuButtons(s.lang));
  };
  if (id === 'O-STATUS') { s.draft = emptyDraft(); setStage(s, 'idle'); return showTracking(s); }
  if (id === 'O-COMPLAINT') { s.draft = emptyDraft(); return createHandoff(s, 'Complaint about a service (playbook O-COMPLAINT → escalation desk)'); }
  if (id === 'O-ENQ-COV') return done('pbCoverage', { reg: vehicle.registration, status: vehicle.policy.status, till: vehicle.policy.validTill });
  if (id.startsWith('O-CANCEL-')) {
    const open = await crm.listOpenCases(s.customerId).catch(() => []);
    const reason = { 'O-CANCEL-FIXED': 'Vehicle started / fixed itself', 'O-CANCEL-OWN': 'Arranged my own help', 'O-CANCEL-CHG': 'Charges not acceptable' }[id] || 'Other reason';
    if (!open.length) return done('pbNothingToCancel');
    await crm.updateCase(open[0].caseId, { cancel: { reason } }).catch((e) => log(s.phone, 'crm', 'cancel failed', e.message));
    log(s.phone, 'crm', `Cancelled ${open[0].caseId}: ${reason}`);
    return done(id === 'O-CANCEL-FIXED' ? 'pbCancelledFixed' : 'pbCancelled', { caseId: open[0].caseId });
  }
  if (b.kind === 'phone_fix') return done('pbPhoneFix');
  if (b.kind === 'workshop_referral') return done('pbReferral');
  if (id === 'O-ENQ-POLICE') return done('pbPolice');
  return done('pbEnquiry');
}

/** Create the case in the CRM (idempotent per flow) and start dealer assignment. */
async function registerCase(s) {
  const customer = await loadCustomer(s);
  const v = customer.vehicles.find((x) => x.registration === s.vehicleReg);
  const cat = getCategory(s.draft.categoryCode) || getCategory('OTHER_MECHANICAL');
  // Server-side validation — independent of what the AI said. The playbook must have reached a bookable outcome.
  const step = v ? probeStep(s, v) : null;
  const bookable = step?.type === 'outcome' && (step.booking.dispatch || step.booking.hold || step.booking.kind === 'scheduled');
  if (!s.verified || !v || v.policy.status !== 'active' || !bookable || !s.draft.location) {
    log(s.phone, 'rule', 'Validation blocked case creation — resuming flow');
    return advance(s);
  }
  await wa.sendText(s.phone, tt(s, 'creating'));
  const b = step.booking;
  const pr = probeOf(s);
  const paid = b.pays && !/^nothing$/i.test(b.pays.trim());
  const payload = {
    channel: s.channel === 'web' ? 'Chat' : 'WhatsApp',
    priority: Boolean(s.draft.emergency) || step.priority === 'P0' || step.priority === 'P1',
    customer: { id: customer.id, name: customer.name, phone: customer.phone, whatsapp: s.phone },
    vehicle: { registration: v.registration, makeModel: v.makeModel, fuel: v.fuel, policyNumber: v.policy.number, plan: v.policy.plan },
    service: { code: BOT_CODE[b.issue] || 'OTHER_MECHANICAL', name: b.srvName, type: 'RSA' },
    summary: s.draft.summary || step.outcome.name,
    answers: answersForCrm(step),
    // The API replays these through the same playbook engine and books what the outcome says.
    probe: { answers: pr.answers, complaint: step.complaint?.id || null, raise: pr.raise },
    ...(paid ? { consent: { items: b.pays } } : {}),
    ...(s.draft.emotion ? { emotion: s.draft.emotion } : {}),
    location: s.draft.location,
    language: s.lang,
  };
  let record;
  try {
    record = await crm.createCase(payload, { idempotencyKey: s.draft.flowId });
  } catch (err) {
    log(s.phone, 'crm', `CRM: case creation failed`, err.message);
    await wa.sendText(s.phone, tt(s, 'caseFailed'));
    return createHandoff(s, `CRM case creation failed: ${err.message}`, { notifyCustomer: false });
  }
  log(s.phone, 'crm', `CRM: case ${record.caseId} created`, `${step.outcome.id} → ${b.srvName} · ${v.registration} · ${payload.location.address || ''}`);
  s.lastCaseId = record.caseId;
  s.vehicleReg = null; // next request re-confirms the vehicle
  s.draft = emptyDraft();
  s.pendingField = null;
  setStage(s, 'idle');
  // Vendor-led ETA: no arrival time at registration — it comes with "partner confirmed" (partner's ETA + buffer).
  await wa.sendText(s.phone, tt(s, 'caseCreated', { caseId: record.caseId }));
  // One timeline across channels: this chat becomes an interaction on the case.
  crm.logInteraction({
    extId: `chat:${payload.channel}:${s.phone}:${record.caseId}`, caseId: record.caseId, phone: s.phone, channel: s.channel === 'web' ? 'web' : 'whatsapp',
    direction: 'in', endedAt: new Date().toISOString(), summary: `Registered ${b.srvName} for ${v.registration} (playbook ${step.outcome.id})${payload.priority ? ' (priority)' : ''}`,
    sentiment: s.angerCount ? 'frustrated' : 'calm', intent: 'register_case', transcript: transcriptOf(s).slice(-20000),
    meta: { language: s.lang, botDetected: (s.draft.concerns || []).includes('robot') },
  }).catch((e) => log(s.phone, 'crm', 'interaction not logged', e.message));
}

async function showTracking(s) {
  const cases = await crm.listOpenCases(s.customerId);
  if (!cases.length) return wa.sendButtons(s.phone, tt(s, 'trackNone'), menuButtons(s.lang).filter((b) => b.id !== 'MENU_TRACK'));
  const lines = cases.slice(0, 5).map((c) => {
    const dealer = c.dealer ? `\n👨‍🔧 ${c.dealer.name} · ${c.dealer.phone}${c.status === 'DEALER_ASSIGNED' ? ` · ETA ~${c.dealer.etaMinutes ?? "-"} min` : ''}` : '';
    return `*${c.caseId}* — ${SERVICE_LABEL[s.lang]?.[c.service.code] || c.service.name}\n🚗 ${c.vehicle.registration} · ${STATUS_LABEL[s.lang][c.status] || c.status}${dealer}`;
  });
  return wa.sendText(s.phone, `${tt(s, 'trackHeader')}\n\n${lines.join('\n\n')}`);
}

/** Re-send whatever the current step was asking for (after a side question). */
async function resumeFlow(s) {
  await wa.sendText(s.phone, tt(s, 'resume'));
  if (s.stage === 'await_registered_phone') return wa.sendText(s.phone, tt(s, 'askRegisteredPhone'));
  if (s.stage === 'await_otp') return wa.sendText(s.phone, tt(s, 'otpSent', { masked: maskPhone(s.otp?.phone) }));
  return advance(s);
}

function mergeUnderstanding(s, u) {
  const d = s.draft;
  if (u.categoryCode && (!d.categoryCode || ['idle', 'await_problem'].includes(s.stage))) {
    if (d.categoryCode !== u.categoryCode) d.announced = false;
    d.categoryCode = u.categoryCode;
  }
  if (u.summary && (!d.summary || s.stage === 'await_problem' || s.stage === 'idle')) d.summary = u.summary;
  const cat = getCategory(d.categoryCode);
  const valid = new Set(allQsFor(s, cat).map((q) => q.field));
  for (const [field, value] of Object.entries(u.answers || {})) {
    const q = allQsFor(s, cat).find((x) => x.field === field);
    if (!valid.has(field)) continue;
    // Option fields only take a known option id.
    if (q?.options && !q.options.some((o) => o.id === value)) continue;
    d.answers[field] = value;
  }
  if (u.emergency) d.emergency = true;
  save();
}

// ── Entry point ─────────────────────────────────────────────────────────────

export async function handleCustomer(s, inbound, msg) {
  // While with a live agent the bot stays silent.
  if (s.mode !== 'bot') return forwardToAgent(s, msg);

  const id = inbound.replyId || '';

  // ── Language: chosen once at the start, then fixed until the customer changes it ──
  if (id.startsWith('LANG:')) return setLanguage(s, id.slice(5) === 'hi' ? 'hi' : 'en');
  if (id === 'LANG_MENU') return askLanguage(s);
  if (!s.langChosen) {
    // Keep what they wrote first, so it is handled as soon as the language is picked.
    const text = (inbound.text || '').trim();
    if (inbound.type !== 'text' || (text && !GREETING.test(text))) s.langPendingInbound = { ...inbound };
    const asked = languageAsked(text);
    if (asked) return setLanguage(s, asked);
    return askLanguage(s);
  }
  const switchTo = languageAsked((inbound.type === 'text' && inbound.text) || '');
  if (switchTo) return setLanguage(s, switchTo);

  // Ratings can arrive any time after completion.
  if (id.startsWith('RATE:')) {
    const [, caseId, n] = id.split(':');
    await crm.rateCase(caseId, Number(n));
    log(s.phone, 'crm', `Customer rated ${caseId}: ${'⭐'.repeat(Number(n))}`);
    // The open question is asked once per request, even if they tap the stars again.
    if ((s.feedbackAsked ||= []).includes(caseId)) return wa.sendText(s.phone, tt(s, 'feedbackThanks'));
    s.feedbackAsked = [...s.feedbackAsked, caseId].slice(-20);
    // Stage 11: one open question after the score. An empty "what's the problem?" step left over from earlier
    // is dropped, so the answer is taken as feedback and not as a new breakdown.
    if (s.stage === 'await_problem' && !s.draft.categoryCode) setStage(s, 'idle');
    s.awaitingFeedback = caseId;
    save();
    return wa.sendButtons(s.phone, tt(s, 'feedbackQ'), [{ id: `FEEDBACK_SKIP:${caseId}`, title: tt(s, 'btnSkip') }]);
  }
  if (id.startsWith('FEEDBACK_SKIP:')) {
    s.awaitingFeedback = null;
    save();
    return wa.sendText(s.phone, tt(s, 'rated'));
  }
  // Stage 9 / 10: the customer confirms arrival and closure (one tap).
  if (id.startsWith('ARRIVED:')) {
    const [, caseId, ans] = id.split(':');
    await crm.updateCase(caseId, { arrived: ans === 'yes' }).catch((e) => log(s.phone, 'crm', 'arrival update failed', e.message));
    log(s.phone, 'crm', `Arrival ${ans === 'yes' ? 'confirmed' : 'DISPUTED'} for ${caseId}`);
    return wa.sendText(s.phone, tt(s, ans === 'yes' ? 'arrivedThanks' : 'arrivedNo'));
  }
  if (id.startsWith('RESOLVED:')) {
    const [, caseId, ans] = id.split(':');
    await crm.updateCase(caseId, { resolved: ans === 'yes' }).catch((e) => log(s.phone, 'crm', 'closure update failed', e.message));
    log(s.phone, 'crm', `Closure ${ans === 'yes' ? 'confirmed' : 'REJECTED'} for ${caseId}`);
    if (ans !== 'yes') return wa.sendText(s.phone, tt(s, 'resolvedNo'));
    return askRating(s, caseId);
  }

  // ── Button / list replies (deterministic) ──
  if (id === 'MENU_REGISTER') {
    if (!inFlow(s)) resetFlow(s);
    s.goal = 'register';
    return advance(s);
  }
  if (id === 'MENU_TRACK') {
    s.goal = 'track';
    return advance(s);
  }
  if (id === 'MENU_AGENT') return createHandoff(s, 'Customer asked for an agent');
  if (id.startsWith('VEH:')) {
    const customer = await loadCustomer(s);
    const v = customer?.vehicles.find((x) => x.registration === id.slice(4));
    if (!v) return advance(s);
    s.vehicleReg = v.registration;
    save();
    await announceVehicle(s, v);
    return advance(s);
  }
  if (id.startsWith('PB:')) {
    const [, q, a] = id.split(':');
    return onProbeAnswer(s, q, a, '');
  }
  if (id.startsWith('ANS:')) {
    const [, field, value] = id.split(':');
    s.draft.answers[field] = value;
    s.ackNext = ackFor(field, value);
    save();
    return advance(s);
  }
  if (id === 'CONFIRM_YES') return s.stage === 'await_confirm' ? registerCase(s) : advance(s);
  if (id === 'CONFIRM_CANCEL' || id === 'CANCEL_YES') {
    resetFlow(s);
    log(s.phone, 'rule', 'Request cancelled by the customer (confirmed)');
    return wa.sendText(s.phone, tt(s, 'cancelled'));
  }
  if (id === 'CANCEL_NO') return resumeFlow(s);
  if (id === 'CONFIRM_CHANGE') {
    setStage(s, 'await_change');
    const customer = await loadCustomer(s);
    return wa.sendButtons(s.phone, tt(s, 'whatToChange'), [
      { id: 'CHANGE_PROBLEM', title: tt(s, 'changeProblem') },
      { id: 'CHANGE_LOCATION', title: tt(s, 'changeLocation') },
      ...(customer.vehicles.length > 1 ? [{ id: 'CHANGE_VEHICLE', title: tt(s, 'changeVehicle') }] : []),
    ]);
  }
  if (id === 'CHANGE_PROBLEM') {
    s.draft = { ...emptyDraft(), flowId: s.draft.flowId, location: s.draft.location };
    save();
    return advance(s);
  }
  if (id === 'CHANGE_LOCATION') {
    s.draft.location = null;
    save();
    return advance(s);
  }
  if (id === 'CHANGE_VEHICLE') {
    s.vehicleReg = null;
    save();
    return advance(s);
  }

  // ── Location ──
  // On a voice call we sent a "share location" link; a WhatsApp pin answers it just as well.
  if (inbound.type === 'location' && s.locationRequest && s.locationRequest.expiresAt > Date.now() && !inFlow(s)) {
    const { token } = s.locationRequest;
    s.locationRequest = null;
    save();
    try {
      const r = await crm.submitLocation(token, { lat: inbound.location.lat, lng: inbound.location.lng, address: inbound.location.address || null });
      log(s.phone, 'crm', 'Location for the call received', r?.address);
      return wa.sendText(s.phone, tt(s, 'locationThanks', { address: r?.address || `${inbound.location.lat.toFixed(5)}, ${inbound.location.lng.toFixed(5)}` }));
    } catch (e) {
      log(s.phone, 'crm', 'Location for the call could not be saved', e.message);
    }
  }
  if (inbound.type === 'location') {
    const loc = inbound.location;
    s.draft.location = { lat: loc.lat, lng: loc.lng, address: loc.address || `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`, source: s.channel === 'web' ? 'chat_gps' : 'whatsapp_pin' };
    save();
    log(s.phone, 'rule', 'Live location received', s.draft.location.address);
    await wa.sendText(s.phone, tt(s, 'locationReceived', { address: s.draft.location.address }));
    if (s.stage === 'idle') s.goal = 'register';
    return advance(s);
  }

  // ── Free text ──
  const text = (inbound.text || '').trim();
  if (!text) return;
  if (s.awaitingFeedback && !inFlow(s)) {
    const caseId = s.awaitingFeedback;
    s.awaitingFeedback = null;
    save();
    await crm.updateCase(caseId, { comment: text.slice(0, 1000) }).catch((e) => log(s.phone, 'crm', 'feedback not saved', e.message));
    log(s.phone, 'crm', `Feedback for ${caseId}`, text.slice(0, 120));
    return wa.sendText(s.phone, tt(s, 'feedbackThanks'));
  }
  // Playbook: "Something else" needs the customer's own words.
  const pr = probeOf(s);
  if (s.stage === 'await_probe' && pr.awaitFree) return onProbeAnswer(s, pr.awaitFree.q, pr.awaitFree.a, text);
  // Safety the trees don't ask about (aggression / police, a medical emergency, self-harm) can come up at any time.
  const raised = raiseFromText(s, text);
  if (s.draft.categoryCode || ['idle', 'await_problem', 'await_probe'].includes(s.stage)) prefillFromText(s, text);
  if (raised.includes('SELF_HARM')) {
    await wa.sendText(s.phone, tt(s, 'selfHarm'));
    return createHandoff(s, 'Customer mentioned self-harm — trained colleague and supervisor now', { notifyCustomer: false, priority: true });
  }
  if (s.stage === 'await_registered_phone' && /\d{10}/.test(text.replace(/[\s-]/g, ''))) return onRegisteredPhone(s, text);
  if (s.stage === 'await_otp' && /^\D*\d{4,8}\D*$/.test(text)) return onOtp(s, text);
  // Typed "ok / yes / haan" on the summary = Confirm.
  if (s.stage === 'await_confirm' && /^(ok|okay|yes|yep|y|confirm|confirmed|done|sure|haan|han|ha|ji|ji haan|theek hai|thik hai|sahi hai|हाँ|हां|जी|ठीक है)\b[\s!.👍✅]*$/i.test(text)) return registerCase(s);

  // Behaviour playbook (script Part C): safety, abuse, threats, disputes, "are you a robot?"…
  const behaviour = detectBehaviour(text.toLowerCase(), text);
  if (behaviour) {
    log(s.phone, 'rule', `Behaviour: ${behaviour}`);
    const done = await onBehaviour(s, behaviour, text);
    if (done) return;
  }

  // Gen AI understanding
  const probeNow = s.stage === 'await_probe' ? await currentProbeStep(s) : null;
  const pendingQuestion = probeNow?.type === 'question'
    ? { probe: true, field: probeNow.id, en: probeNow.text, options: probeNow.options.map((o) => ({ id: o.id, en: o.text })) }
    : s.pendingField ? allQsFor(s).find((q) => q.field === s.pendingField) : null;
  const u = await ai.understand({ text, stage: s.stage, pendingQuestion, currentCategory: s.draft.categoryCode, history: recentHistory(s), lang: s.lang });
  // The reply language is the customer's choice (s.lang); detection is only logged.
  // Safety net for typed option answers (and situations) the AI did not pick up.
  const emo = trackEmotion(s, u, text);
  if (u.complaintCode && !pr.complaint && ['idle', 'await_problem'].includes(s.stage)) pr.complaint = u.complaintCode;
  // Playbook hand-over table: severe emotion (panic, crying, abuse, refusal) → a person now.
  if (emo.intensity >= 3 && !s.draft.emotionHandoff) {
    s.draft.emotionHandoff = true;
    s.draft.emotion.handover_reason = 'Intensity 3 (crying, panic, abuse or refusal)';
    save();
    await wa.sendText(s.phone, tt(s, 'probeHandoff'));
    return createHandoff(s, `Customer ${emo.emotion}, intensity 3 — live agent now`, { notifyCustomer: false, priority: true });
  }
  if (!pendingQuestion?.probe && pendingQuestion?.options && !u.answers[pendingQuestion.field]) {
    const m = matchOption(text.toLowerCase(), pendingQuestion);
    if (m) u.answers[pendingQuestion.field] = m;
  }
  if (!u.note && !u.concern) u.concern = detectConcern(text.toLowerCase());
  save();
  const extracted = Object.entries(u.answers).map(([k, v]) => `${k}=${v}`).join(', ');
  log(
    s.phone,
    'ai',
    `${u.engine === 'claude' ? 'Claude' : 'Rules'}: intent “${u.intent}”${u.categoryCode ? ` · ${u.categoryCode}` : ''}`,
    [`lang=${u.language}`, `sentiment=${u.sentiment}`, u.emergency ? 'EMERGENCY' : null, extracted ? `extracted: ${extracted}` : null, `${u.ms} ms`, u.aiError ? `fallback: ${u.aiError}` : null].filter(Boolean).join(' · '),
  );

  // Respond to the person first (highway, fear, urgency, anger), the way an agent would — once per situation.
  const noteSent = await empathize(s, u);
  if (noteSent === 'handoff') return;

  // A typed answer to the pending playbook question.
  if (probeNow?.type === 'question' && !['talk_to_agent', 'cancel', 'track_case', 'service_question', 'greeting'].includes(u.intent)) {
    const pick = matchTyped(probeNow, text, u.probeAnswer);
    if (pick) return onProbeAnswer(s, probeNow.id, pick, text);
    if (!noteSent) return missedProbe(s, probeNow);
    return askProbe(s, probeNow);
  }

  switch (u.intent) {
    case 'talk_to_agent':
      return createHandoff(s, u.sentiment === 'angry' ? 'Customer frustrated — asked for an agent' : 'Customer asked for an agent', { priority: u.emergency });
    case 'cancel':
      // Never discard a request on a guess — a typed "cancel" mid-flow is confirmed with buttons first.
      if (inFlow(s)) {
        return wa.sendButtons(s.phone, tt(s, 'confirmCancel'), [
          { id: 'CANCEL_YES', title: tt(s, 'btnYesCancel') },
          { id: 'CANCEL_NO', title: tt(s, 'btnNoContinue') },
        ]);
      }
      resetFlow(s);
      return wa.sendText(s.phone, tt(s, 'cancelled'));
    case 'track_case':
      s.goal = 'track';
      return advance(s);
    case 'service_question': {
          const a = await ai.answerQuestion({ question: text, lang: s.lang, history: recentHistory(s) });
      log(s.phone, 'ai', `${a.engine === 'claude' ? 'Claude' : 'Rules'} knowledge answer — ${a.inScope ? 'in scope' : 'out of scope'}`, `${a.ms} ms`);
      if (!a.inScope) return outOfScope(s);
      await wa.sendText(s.phone, a.answer);
      if (inFlow(s)) return resumeFlow(s);
      return wa.sendButtons(s.phone, tt(s, 'anythingElse'), menuButtons(s.lang));
    }
    case 'out_of_scope':
      // At steps that expect free text, treat it as the answer rather than refusing.
      if (s.stage === 'await_location') return takeTypedAddress(s, text);
      if (s.stage === 'await_field' && pendingQuestion && !pendingQuestion.options) return takeFreeTextAnswer(s, text);
      if (s.stage === 'await_field' && pendingQuestion?.options) return noteSent ? askQuestion(s, pendingQuestion) : missedAnswer(s, pendingQuestion);
      return outOfScope(s);
    case 'greeting':
      if (inFlow(s)) return resumeFlow(s);
      return greet(s);
    case 'smalltalk':
      if (inFlow(s)) return resumeFlow(s);
      return wa.sendText(s.phone, tt(s, 'smalltalk'));
    case 'register_case':
    case 'provide_details':
    default: {
      if (s.stage === 'await_location' && !u.categoryCode) return takeTypedAddress(s, text);
      if (s.stage === 'await_vehicle') {
        const customer = await loadCustomer(s);
        const norm = (x) => x.toLowerCase().replace(/\s/g, '');
        const v = customer?.vehicles.find((x) => norm(text).includes(norm(x.registration)) || norm(text).includes(norm(x.makeModel.split(' ').pop())));
        if (v) {
          s.vehicleReg = v.registration;
          save();
          await announceVehicle(s, v);
        }
      }
      if (s.stage === 'await_change' || s.stage === 'await_confirm') setStage(s, 'await_problem');
      if (['idle', 'await_problem'].includes(s.stage) && !s.draft.problemText) s.draft.problemText = text.slice(0, 300);
      const before = s.pendingField ? s.draft.answers[s.pendingField] : undefined;
      mergeUnderstanding(s, u);
      // Free-text question with nothing extracted → take the text itself as the answer.
      if (s.stage === 'await_field' && pendingQuestion && !pendingQuestion.options && s.draft.answers[s.pendingField] === before) {
        return takeFreeTextAnswer(s, text);
      }
      if (s.stage === 'await_field' && pendingQuestion?.options && !s.draft.answers[s.pendingField]) {
        if (!noteSent) return missedAnswer(s, pendingQuestion);
        return askQuestion(s, pendingQuestion);
      }
      if (pendingQuestion && before === undefined && s.draft.answers[pendingQuestion.field] !== undefined && !noteSent) {
        s.ackNext = ackFor(pendingQuestion.field, s.draft.answers[pendingQuestion.field]);
      }
      if (s.stage === 'await_problem' && !s.draft.categoryCode) {
        // Problem described but not classifiable → keep the text, use the catch-all category.
        s.draft.categoryCode = 'OTHER_MECHANICAL';
        s.draft.summary = text.slice(0, 300);
        s.draft.answers.symptoms = text.slice(0, 300);
        save();
      }
      if (s.stage === 'idle' && !s.draft.categoryCode && u.intent !== 'register_case') {
        return wa.sendButtons(s.phone, tt(s, 'welcome'), menuButtons(s.lang));
      }
      s.goal = 'register';
      return advance(s);
    }
  }
}

/** Current playbook step for this chat (needs the customer's vehicle). */
async function currentProbeStep(s) {
  const customer = await loadCustomer(s);
  const v = customer?.vehicles.find((x) => x.registration === s.vehicleReg);
  return v ? probeStep(s, v) : null;
}

async function onProbeAnswer(s, q, a, text) {
  const step = await currentProbeStep(s);
  if (!step || step.id !== q) return advance(s); // an old button: carry on from where the flow is
  const r = recordAnswer(s, step, a, text);
  if (r === 'need_text') return wa.sendText(s.phone, tt(s, 'probeFreeText'));
  if (!r) return askProbe(s, step);
  log(s.phone, 'rule', `Playbook ${q} → ${a}`, step.options.find((o) => o.id === a)?.text);
  s.ackNext = !text ? false : true;
  return advance(s);
}

/** Playbook: the bot fails to understand twice → a person takes over. */
async function missedProbe(s, step) {
  const pr = probeOf(s);
  pr.misses = (pr.misses || 0) + 1;
  save();
  if (pr.misses >= 2) {
    await wa.sendText(s.phone, tt(s, 'secondMiss'));
    return createHandoff(s, `Could not understand the answer to playbook ${step.id} "${step.text}" twice`, { notifyCustomer: false });
  }
  return askProbe(s, step, tt(s, 'notUnderstood'));
}

/** "sent", "done", "ok"… are not addresses (geocoding them lands in a random town). */
function looksLikeAddress(text) {
  const t = String(text || '').trim();
  if (t.length < 6 || !/\p{L}/u.test(t)) return false;
  if (/^(sent|send|done|shared|ok|okay|yes|no|here|location|my location|current location|bhej diya|bhej di|de diya|sent it|already sent|location sent|i sent( it)?|भेज दिया|भेज दी)[.!\s]*$/i.test(t)) return false;
  return t.split(/[\s,]+/).filter(Boolean).length >= 2 || /\d/.test(t);
}

async function takeTypedAddress(s, text) {
  if (!looksLikeAddress(text)) {
    log(s.phone, 'rule', 'Typed text is not an address — asked for the location again', text.slice(0, 60));
    return wa.requestLocation(s.phone, tt(s, 'locationNotReceived'));
  }
  s.draft.location = { ...approxCoords(text), address: text.slice(0, 200), source: 'typed' };
  save();
  log(s.phone, 'rule', 'Address typed by customer', text.slice(0, 120));
  await wa.sendText(s.phone, tt(s, 'locationReceived', { address: s.draft.location.address }));
  return advance(s);
}

async function takeFreeTextAnswer(s, text) {
  s.draft.answers[s.pendingField] = text.slice(0, 300);
  s.ackNext = true;
  if (!s.draft.summary) s.draft.summary = text.slice(0, 200);
  save();
  return advance(s);
}

/** Second failed attempt at the same question → a person takes over (script A5). */
async function missedAnswer(s, q) {
  const misses = (s.draft.misses ||= {});
  misses[q.field] = (misses[q.field] || 0) + 1;
  save();
  if (misses[q.field] >= 2) {
    await wa.sendText(s.phone, tt(s, 'secondMiss'));
    return createHandoff(s, `Could not understand the answer to "${q.en}" twice`, { notifyCustomer: false });
  }
  return askQuestion(s, q, tt(s, 'notUnderstood'));
}

/** Script A3: 112 advice, then a senior colleague (priority). */
async function safetyInterrupt(s, reason) {
  s.draft.emergency = true;
  s.draft.emergencyNoted = true;
  save();
  await wa.sendText(s.phone, tt(s, 'safetyInterrupt'));
  return createHandoff(s, reason, { notifyCustomer: false, priority: true });
}

/** One fact for the L-A-S-T "Solve" step: the live status of the open request, if there is one. */
async function statusFact(s) {
  const open = s.customerId ? await crm.listOpenCases(s.customerId).catch(() => []) : [];
  const c = open[0];
  if (!c) return tt(s, 'angerNoCase');
  const label = STATUS_LABEL[s.lang][c.status] || c.status;
  const who = c.dealer?.name ? ` · ${c.dealer.name}${c.dealer.etaMinutes != null ? ` (~${c.dealer.etaMinutes} min)` : ''}` : '';
  return tt(s, 'angerStatus', { status: `*${c.caseId}* — ${label}${who}` });
}

/**
 * Behaviour playbook (script Part C). Returns true when the message has been fully handled.
 *  - safety / unwell / unsafe with partner → 112 + senior colleague (priority)
 *  - abuse: 1st ignore the words, 2nd one polite boundary, 3rd senior colleague
 *  - threats, compensation, extra money demanded, misconduct → acknowledge + senior colleague (never promise)
 *  - "are you a robot?" / "is this recorded?" → honest answer, then continue
 *  - "stop asking, just send someone" → minimum-details path
 *  - typing while driving → stop safely first
 */
async function onBehaviour(s, b, text) {
  const handover = async (key, reason, priority = false) => {
    await wa.sendText(s.phone, tt(s, key));
    await createHandoff(s, reason, { notifyCustomer: false, priority });
    return true;
  };
  switch (b) {
    case 'unsupported_language':
      return handover('unsupportedLanguage', 'Customer writes in a language the assistant does not support');
    case 'unsafe_partner':
      return handover('unsafePartner', 'EMERGENCY — customer feels unsafe with the service partner', true);
    case 'unwell':
      return handover('unwell', 'EMERGENCY — customer unwell while stranded', true);
    case 'safety':
      await safetyInterrupt(s, 'Safety interrupt: injury / fire / smoke reported');
      return true;
    case 'abuse': {
      s.abuseCount = (s.abuseCount || 0) + 1;
      save();
      if (s.abuseCount >= 3) return handover('abuseHandover', 'Abusive language continued after a polite boundary');
      if (s.abuseCount === 2) await wa.sendText(s.phone, tt(s, 'abuseBoundary'));
      return false; // 1st: ignore the words and respond to the problem
    }
    case 'threat':
      return handover('threat', 'Customer threatens legal action / social media — complaint to register');
    case 'compensation':
      return handover('compensation', 'Customer demands compensation — complaint to register');
    case 'extra_money':
      return handover('extraMoney', 'Customer reports extra money demanded by the partner');
    case 'misconduct':
      return handover('misconduct', 'Customer reports partner misconduct / damage');
    case 'robot':
    case 'recording':
      await wa.sendText(s.phone, tt(s, b));
      if (inFlow(s)) await resumeFlow(s);
      else await wa.sendButtons(s.phone, tt(s, 'anythingElse'), menuButtons(s.lang));
      return true;
    case 'impatient': {
      if (s.draft.minimal) return false;
      s.draft.minimal = true;
      if (!s.draft.categoryCode) {
        s.draft.categoryCode = 'OTHER_MECHANICAL';
        s.draft.summary = s.draft.summary || text.slice(0, 200);
        s.draft.announced = true;
      }
      s.goal = 'register';
      save();
      await wa.sendText(s.phone, tt(s, 'minimalPath'));
      return advance(s).then(() => true);
    }
    case 'driving':
      await wa.sendText(s.phone, tt(s, 'driving'));
      return true;
    default:
      return false;
  }
}

const EMPATHY_INTENTS = new Set(['register_case', 'provide_details', 'out_of_scope', 'talk_to_agent']);

/** Sends a short human acknowledgement when the message carries a feeling or a risky situation. */
async function empathize(s, u) {
  if (!EMPATHY_INTENTS.has(u.intent) || (u.emergency && !s.draft.emergencyNoted)) return false;
  const said = (s.draft.concerns ||= []);
  let text = '';
  if (u.concern === 'angry' || u.sentiment === 'angry') {
    // L-A-S-T (script Part C): acknowledge + apologise with ownership, one fact, a timeline. If anger rises
    // again after a full cycle, a senior colleague takes over.
    s.angerCount = (s.angerCount || 0) + 1;
    save();
    if (s.angerCount >= 2) {
      await createHandoff(s, 'Customer still upset after de-escalation (L-A-S-T)');
      return 'handoff';
    }
    text = `${u.note || tt(s, 'concern_angry')}\n\n${await statusFact(s)}`;
  } else if (u.note) {
    if (said.includes(u.note)) return false;
    text = u.note;
  } else if (u.concern) {
    if (said.includes(u.concern)) return false;
    text = tt(s, `concern_${u.concern}`);
  }
  if (!text) return false;
  said.push(u.note || u.concern);
  save();
  log(s.phone, 'ai', `Empathy: ${u.note ? 'AI note' : u.concern}`);
  await wa.sendText(s.phone, text);
  return true;
}

async function outOfScope(s) {
  s.outOfScopeCount += 1;
  save();
  log(s.phone, 'guardrail', 'Out-of-scope message declined (domain restriction)');
  await wa.sendText(s.phone, tt(s, 'outOfScope'));
  if (inFlow(s)) return resumeFlow(s);
  return wa.sendButtons(s.phone, tt(s, 'anythingElse'), menuButtons(s.lang));
}

// ── Language selection ─────────────────────────────────────────────────────

const GREETING = /^(hi+|hello|hey|hola|namaste|नमस्ते|good (morning|afternoon|evening))[!. ]*$/i;

/** "Hindi me baat karo", "हिंदी", "speak in English"… → 'hi' | 'en' | null. Only short messages, so a problem
 *  description that merely mentions a language is not mistaken for a switch request. */
export function languageAsked(text) {
  const t0 = String(text || '').toLowerCase().trim();
  if (!t0 || t0.length > 60) return null;
  if (/hindi|हिंदी|हिन्दी/.test(t0)) return 'hi';
  if (/english|इंग्लिश|अंग्रेज़ी|अंग्रेजी|angrezi/.test(t0)) return 'en';
  return null;
}

async function askLanguage(s) {
  save();
  return wa.sendButtons(s.phone, chooseLanguageText, LANGUAGES);
}

async function setLanguage(s, lang) {
  const first = !s.langChosen;
  s.lang = lang;
  s.langChosen = true;
  const pending = s.langPendingInbound;
  s.langPendingInbound = null;
  save();
  log(s.phone, 'rule', `Language set to ${lang === 'hi' ? 'Hindi' : 'English'}`);
  await wa.sendText(s.phone, t(lang, 'langSet'));
  if (s.mode !== 'bot') return;
  // First message (e.g. "my tyre is flat") was held back until the language was known.
  if (first && pending && !languageAsked(pending.text)) return handleCustomer(s, pending, null);
  if (inFlow(s)) return resumeFlow(s);
  return greet(s);
}

/** First contact / idle reset greeting. */
export async function greet(s) {
  // Repeat customer with an open (or just-closed) case: open with its live state, never with registration.
  const ctx = await crm.context?.(s.phone).catch(() => null);
  const opening = ctx?.opening?.[s.lang];
  if (opening && !ctx.multipleOpen) {
    log(s.phone, 'crm', 'Repeat customer — opened with the live case state');
    const hello = s.lang === 'hi' ? 'नमस्ते' : dayGreeting();
    return wa.sendButtons(s.phone, `${hello} ${opening}`, menuButtons(s.lang));
  }
  return wa.sendButtons(s.phone, tt(s, 'welcome'), menuButtons(s.lang));
}
