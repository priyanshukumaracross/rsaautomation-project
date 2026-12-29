/**
 * Voice orchestration for the ElevenLabs agent (Build Summary → Phase 2). Holds no customer data of its own:
 * every tool reads / writes the CRM case through caseService + journeyService.
 *
 *   initiation webhook  caller ID → dynamic variables + a first message that already knows the open case
 *   server tools        verify policy, WhatsApp location link, read-back, create case, status, update, cancel,
 *                       escalate, safety flag, vendor accept / decline (vendor acceptance calls)
 *   post-call webhook   transcript → interactions; drop detection → WhatsApp within seconds + one callback
 */
import crypto from 'node:crypto';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { ISSUES, SERVICES, CAPS, towPlan, towConditions, normalizeMobile, isIndianMobile, normPlate } from '@rsa/shared';
import * as cases from './caseService.js';
import * as journey from './journeyService.js';
import { findCustomerByPhone, issueForService, callBot, botConfigured } from './botService.js';
import { loadCase } from './broadcast.js';
import { withOutbox } from './outbox.js';
import { sendOtp, verifyOtp } from './otpService.js';
import * as rings from './ringService.js';
import { isAbusive, learnedFor, reviewCall } from './learningService.js';
import { on } from './eventBus.js';
import { log } from '../lib/logger.js';
import { HttpError } from '../lib/errors.js';
import * as probe from './probeService.js';
import { matchAnswer, detectSafety, CANCEL_REASONS, CLOSING_TIPS } from '@rsa/shared/playbook';

const V = () => config.voice;

/* Numbers are always spoken in English words ("forty-four", "five hundred", "zero zero eight one") — Hindi number
 * words are easy to fumble. IDs, phone-like and leading-zero numbers are read digit by digit. */
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
export function enNum(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${enNum(n % 100)}` : ''}`;
  return String(n).split('').map((d) => ONES[d]).join(' ');
}
export const digitsEn = (text) => String(text).replace(/\d+/g, (m) => (m.length >= 4 || (m.length > 1 && m[0] === '0') ? m.split('').map((d) => ONES[d]).join(' ') : enNum(Number(m))));
/** "HR26AB1234" → "H R two six A B one two three four" */
export const plateEn = (p) => String(p).replace(/[\s-]+/g, '').toUpperCase().split('').map((ch) => (/\d/.test(ch) ? ONES[ch] : ch)).join(' ');
/** Amounts as words: 1460 → "one thousand four hundred sixty" (digitsEn would read it digit by digit). */
export const amountEn = (n) => {
  const v = Math.round(Number(n) || 0);
  if (v < 1000) return enNum(v);
  if (v < 100000) return `${enNum(Math.floor(v / 1000))} thousand${v % 1000 ? ` ${enNum(v % 1000)}` : ''}`;
  return String(v).split('').map((d) => ONES[d]).join(' ');
};
/** Distance for speech: "less than one kilometre", "three point five kilometre", "twelve kilometre". */
const kmEn = (km) => {
  const v = Number(km);
  if (!Number.isFinite(v)) return null;
  if (v < 1) return 'ek kilometre se kam';
  if (v < 10 && Math.round(v * 10) % 10) return `${enNum(Math.floor(v))} point ${enNum(Math.round(v * 10) % 10)} kilometre`;
  return `${enNum(Math.round(v))} kilometre`;
};
/** "HUDA, Sector 45, Gurgaon, Haryana, 122022" → "HUDA, Sector 45, Gurgaon" (no PIN code / state read out). */
const STATES = /^(haryana|delhi|new delhi|uttar pradesh|up|rajasthan|punjab|maharashtra|karnataka|tamil nadu|telangana|gujarat|india|west bengal|madhya pradesh|bihar|kerala)$/i;
const shortPlace = (loc) => {
  const parts = String(loc?.line1 || '').split(',').map((x) => x.replace(/\b\d{6}\b/g, '').trim()).filter((x) => x && !STATES.test(x));
  if (!parts.length && loc?.city) parts.push(loc.city);
  return [...parts.slice(0, 3), loc?.landmark ? `near ${loc.landmark}` : null].filter(Boolean).join(', ');
};
/** Fleet code → what to call it on a call: "4W FBT" → "four-wheeler flatbed tow truck". */
const fleetLabel = (code) => {
  const t = (CAPS.find(([k]) => k === code) || [])[1];
  if (!t) return code ? `service vehicle (${code})` : null;
  return /flatbed|lift|truck/i.test(t) ? `${t.replace(/truck/i, '').trim()} tow truck`.replace(/\s+/g, ' ') : t;
};
/** "Ajay Ji" → "Ajay" (the voice adds "जी" itself). */
const nameOf = (n) => (n ? String(n).trim().replace(/\s+(ji|जी)$/i, '') : null);
/** Address string for read-back, without PIN code / state ("…Haryana, 122022" made callers think it was wrong). */
const shortAddr = (a) => (a ? shortPlace({ line1: a }) || String(a) : a);
const mask = (m) => (m ? `${m.slice(0, 2)}XXXXXX${m.slice(-2)}` : '-');

/** Recording disclosure, said once on every bot call, right after the introduction. */
export const RECORDING_LINE = {
  hi: 'यह call quality और गुणवत्ता के लिए record की जा रही है।',
  en: 'This call is being recorded for quality purposes.',
  roman: 'Ye call quality aur gunvatta ke liye record ki ja rahi hai.', // partner calls (Roman Hinglish)
};
/** "<introduction>. <recording line> <rest>" — the introduction is the first sentence of every opening. */
export const withRecordingLine = (text, lang = 'hi') => {
  const line = RECORDING_LINE[lang] || RECORDING_LINE.hi;
  const t = String(text || '');
  const m = t.match(/^(.*?[।.?!])(\s+|$)/);
  return m ? `${m[1]} ${line}${t.slice(m[0].length) ? ` ${t.slice(m[0].length)}` : ''}` : `${t} ${line}`.trim();
};

/* ------------------------------------------------------------------ *
 * Per-call state (in memory; the durable copy is the interactions row meta)
 * ------------------------------------------------------------------ */
const calls = new Map(); // conversation_id → { phone, startedAt, verifyFails, verifiedAt, caseId, verifiedMobile }
const CALL_TTL_MS = 2 * 3600_000;
function callState(conversationId, init = {}) {
  if (!conversationId) return { ...init };
  let s = calls.get(conversationId);
  if (!s) {
    s = { startedAt: Date.now(), verifyFails: 0, ...init };
    calls.set(conversationId, s);
    if (calls.size > 5000) for (const [k, v] of calls) if (Date.now() - v.startedAt > CALL_TTL_MS) calls.delete(k);
  }
  return s;
}
/** The vehicle this call is about: owner verified by OTP, the registration said, or the caller's only vehicle. */
async function callVehicle(p, st) {
  const callerMobile = p.session?.k === 'c' ? p.session.phone : normalizeMobile(p.registered_mobile || st.verifiedMobile || p.caller_id);
  if (st.ownerVerified) return { id: st.ownerVerified.vehicleId };
  const cust = isIndianMobile(callerMobile) ? await db.one('SELECT id FROM customers WHERE mobile = $1', [callerMobile]) : null;
  if (!cust) return null;
  const reg = normPlate(p.vehicle_registration || st.probeReg || '');
  if (reg) st.probeReg = reg;
  const vehicles = await db.many('SELECT id, reg FROM vehicles WHERE customer_id = $1 ORDER BY id', [cust.id]);
  return vehicles.find((v) => reg && (normPlate(v.reg) === reg || normPlate(v.reg).endsWith(reg))) || (vehicles.length === 1 ? vehicles[0] : null);
}

/** One engine step → what the voice agent says next. */
function voiceStep(step, st) {
  const fresh = (step.safety || []).filter((r) => !st.probe.said.includes(r.id));
  st.probe.said.push(...fresh.map((r) => r.id));
  const safetyFirst = fresh.map((r) => `${r.id}: ${r.say}`);
  const base = { safety_to_say: safetyFirst, priority: step.priority, handoff: step.handoff ? step.handoff.reason : null };
  const pre = safetyFirst.length ? `First say the safety instruction(s) calmly in their language: ${safetyFirst.join(' / ')}. ` : '';
  const hand = step.handoff ? ` A colleague must join (${step.handoff.to}): after this, call escalate (trigger ${/SAF-/.test(step.handoff.reason) ? 'not_safe' : 'not_understood_twice'}, priority ${step.priority === 'P0'}).` : '';
  if (step.type === 'question' && step.id === 'FIX') {
    return { ...base, step: 'question', question_id: 'FIX', question: step.text, options: step.options.map((o) => ({ answer_id: o.id, text: o.text })),
      say_hint: `${pre}${step.guidance ? `Guide them through this, one step at a time, and wait while they try it: "${step.guidance}" Then ask if it worked.` : `Ask: "${step.text}"`} Call diagnose with question_id FIX: FIX-A1 if it is solved / they will drive to the workshop, FIX-A2 if they still need help (the playbook then sends its other service).${hand}` };
  }
  if (step.type === 'question') {
    return { ...base, step: 'question', question_id: step.id, question: step.text, options: step.options.map((o) => ({ answer_id: o.id, text: o.text })), note: step.note,
      say_hint: `${pre}Ask in the caller's language, short and natural (do not read the option list like a menu unless they are unsure): "${step.text}". Then call diagnose with question_id ${step.id} and their answer (answer_id, or reply in their words). "Something else" needs their own words in reply.${hand}` };
  }
  if (step.type === 'safety') {
    return { ...base, step: 'safety_hold', question_id: step.id, rule: step.rule.trigger, emergency: step.rule.emergency, options: step.options.map((o) => ({ answer_id: o.id, text: o.text })),
      say_hint: `${pre || `Say now, calmly: ${step.rule.say} `}Emergency: ${step.rule.emergency}. Stay with them; ${step.rule.supervisor}.${hand || ' Call escalate (trigger not_safe, priority true).'} When the situation is resolved, call diagnose with question_id ${step.id} and the matching answer_id.` };
  }
  if (step.type === 'outcome') {
    const b = step.booking;
    const o = step.outcome;
    const what = b.dispatch ? `Book it: call create_case (service is decided by the server: ${b.srvName}). ${b.pays && !/^nothing$/i.test(b.pays) ? `Before booking, tell them what is paid on the spot (${b.pays}) and ask if that is okay; pass paid_consent.` : ''}`
      : b.hold ? `This needs the technical desk before anyone is sent (${b.srvName}): call create_case (it is held for an expert call-back) and tell them an expert will call within minutes.`
        : b.kind === 'phone_fix' ? `Resolved on the phone: no partner is needed. Say you are glad it is working${CLOSING_TIPS[o.id] ? `, and advise: "${CLOSING_TIPS[o.id]}"` : ''}. (Internal, never read out: ${o.name}.)`
          : b.kind === 'workshop_referral' ? `Safe to drive to a workshop: no partner needed. Advise driving gently to the nearest workshop${CLOSING_TIPS[o.id] ? `, and: "${CLOSING_TIPS[o.id]}"` : ''}; if anything gets worse on the way, stop safely and call again. (Internal, never read out: ${o.name}.)`
            : b.kind === 'scheduled' ? 'Service later (nobody at the vehicle / book for later): call create_case — it is held as scheduled and a colleague confirms the time.'
              : `Enquiry (${o.name}): answer it; no partner needed.`;
    return { ...base, step: 'outcome', outcome_id: o.id, outcome: o.name, confidence: o.confidence, service: b.srvName, alternative: b.altName, dispatch_class: b.dispatchClass, dispatch: b.dispatch, hold: !!b.hold,
      say_hint: `${pre}${what} Confidence "${o.confidence}": never present a probable cause as certain.${hand}` };
  }
  return { ...base, step: 'error', say_hint: 'Continue with the usual questions and create_case.' };
}

const extId = (conversationId) => (conversationId ? `el:${conversationId}` : null);

/* ------------------------------------------------------------------ *
 * Web (in-browser) calls — the pilot runs "online only", no telephony.
 * The browser starts the conversation with a short-lived ElevenLabs token we fetch server-side (the agent stays
 * private) and passes dynamic variables. Those are client-supplied and NOT trusted: the only one the tools rely on
 * is `session_key`, an HMAC-signed blob that binds the call to the logged-in customer / partner. It is stateless,
 * so it survives an API restart mid-call.
 * ------------------------------------------------------------------ */
const SESSION_TTL_MS = 2 * 3600_000;
// Keyed on VOICE_TOOL_SECRET (shared by every API that serves the tools, e.g. a local API starting the call and
// Render answering the tools); falls back to the JWT secret when voice isn't configured.
const sessionSig = (body) => crypto.createHmac('sha256', `voice-session:${V().toolSecret || config.jwtSecret}`).update(body).digest('base64url').slice(0, 32);

export function signSession(data) {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  return `${body}.${sessionSig(body)}`;
}

/** → { k: 'c'|'v', phone, cid?, vid?, aid?, lt? } or null (forged / expired / missing). */
export function readSession(key) {
  const [body, sig] = String(key || '').split('.');
  if (!body || !sig) return null;
  const want = sessionSig(body);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const d = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return d.exp > Date.now() ? d : null;
  } catch {
    return null;
  }
}

export const webCallsReady = (kind = 'customer') => !!(V().apiKey && (kind === 'vendor' ? V().vendorAgentId : V().agentId));

/** ElevenLabs WebRTC conversation token for a private agent (the API key never reaches the browser). */
async function conversationToken(agentId, participant) {
  const u = new URL(`${V().apiBase}/v1/convai/conversation/token`);
  u.searchParams.set('agent_id', agentId);
  if (participant) u.searchParams.set('participant_name', participant);
  const res = await fetch(u, { headers: { 'xi-api-key': V().apiKey }, signal: AbortSignal.timeout(10000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new HttpError(502, 'voice_unavailable', `Voice service error (${res.status}): ${data.detail?.message || data.detail || 'no token'}`);
  return data.token;
}

/**
 * Customer taps "Call" in the chat app. Optional browser GPS is captured up front as an already-received location
 * request, so the agent only reads it back ("I can see you're near … — is that right?").
 */
export async function startCustomerWebCall(customerId, { lat, lng, accuracy, ringId = null } = {}) {
  if (!webCallsReady('customer')) throw new HttpError(503, 'voice_not_configured', 'Voice calls are not set up yet.');
  const cu = await db.one('SELECT id, mobile FROM customers WHERE id = $1', [Number(customerId)]);
  if (!cu) throw new HttpError(404, 'not_found', 'Account not found.');
  const phone = normalizeMobile(cu.mobile);
  if (ringId != null) return answerCustomerRing(cu, phone, ringId);
  let lt = null;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    try {
      const r = await journey.createLocationRequest({ phone, send: false });
      await journey.receiveLocation(r.token, { lat, lng, accuracy: Number.isFinite(accuracy) ? accuracy : null });
      lt = r.token;
    } catch (e) {
      log.warn(`[voice] web call location capture failed: ${e.message}`);
    }
  }
  const init = await initiationFor(phone, { purpose: 'web' });
  const vars = { ...init.dynamic_variables, first_message: init.conversation_config_override.agent.first_message, language: init.conversation_config_override.agent.language, channel: 'web' };
  if (lt) {
    const lr = await journey.getLocationRequest(lt);
    vars.pending_location = `received: ${lr?.address || 'GPS shared from the app'} (token ${lt})`;
  }
  vars.session_key = signSession({ k: 'c', phone, cid: Number(cu.id), lt });
  const token = await conversationToken(V().agentId, `customer-${cu.id}`);
  log.info(`[voice] web call ${mask(phone)} · known=${vars.caller_known} · gps=${lt ? 'yes' : 'no'}`);
  return { conversationToken: token, connectionType: 'webrtc', dynamicVariables: vars };
}

/** Customer answers "Across Assist calling…" in the chat app: the agent opens with the update itself. */
async function answerCustomerRing(cu, phone, ringId) {
  const r = await rings.claimRing(ringId, 'customer', cu.id);
  if (!r) throw new HttpError(409, 'call_over', 'This call has ended. Your update is in the chat.');
  const init = await initiationFor(phone, { purpose: r.purpose });
  const upd = await customerUpdate(r.caseId, r.purpose);
  if (!upd) throw new HttpError(409, 'call_over', 'This call has ended. Your update is in the chat.');
  const vars = { ...init.dynamic_variables, call_purpose: r.purpose, first_message: upd.first, language: upd.lang, channel: 'web', case_facts: upd.facts };
  vars.session_key = signSession({ k: 'c', phone, cid: Number(cu.id), cs: r.caseId });
  const token = await conversationToken(V().agentId, `customer-${cu.id}`);
  log.info(`[voice] customer answered ${r.purpose} call · case ${r.caseId}`);
  return { conversationToken: token, connectionType: 'webrtc', dynamicVariables: vars };
}

/**
 * What the outbound status call says first: partner confirmed + ETA (vendor ETA + buffer), or "running late" + the
 * revised ETA. Minutes are counted from now, so a late answer still hears the right time.
 */
const UPDATE_STATES = {
  status_update: ['assigned', 'dispatched', 'enroute'], eta_revised: ['assigned', 'dispatched', 'enroute'], on_the_way: ['dispatched', 'enroute'],
  arrival_confirm: ['reached', 'todrop'], drop_reached: ['atdrop', 'completed'], closure_confirm: ['completed'],
};
async function customerUpdate(caseId, purpose) {
  const c = await loadCase(caseId);
  if (!c || !(UPDATE_STATES[purpose] || UPDATE_STATES.status_update).includes(c.status)) return null;
  if (purpose === 'closure_confirm' && journey.feedbackDone(c)) return null; // already answered in the chat / app
  const lang = c.language === 'en' ? 'en' : 'hi';
  const g = greetingIST();
  const persona = V().personaName;
  const caller = c.whatsapp && c.whatsapp !== c.customer_row?.mobile ? await db.one('SELECT first_name FROM customers WHERE mobile = $1', [c.whatsapp]) : null;
  const first = c.whatsapp && c.whatsapp !== c.customer_row?.mobile ? String(caller?.first_name || '').trim().split(/\s+/)[0] : String(c.customer_row?.first_name || '').trim().split(/\s+/)[0];
  const left = c.promised_by ? Math.max(1, Math.round((new Date(c.promised_by).getTime() - Date.now()) / 60000)) : c.promised_eta_min;
  const org = c.vendor_row?.org || null;
  // A second call on the same case doesn't introduce itself all over again.
  const again = !!(await db.one(`SELECT 1 AS x FROM voice_rings WHERE case_id = $1 AND audience = 'customer' AND status = 'answered' AND purpose <> $2 LIMIT 1`, [caseId, purpose]));
  const hi = `${again ? `${first ? `${first} जी, ` : ''}${persona} फिर से, Across Assist से।` : `${g.hi}${first ? ` ${first} जी` : ''}, मैं ${persona}, Across Assist से।`} ${RECORDING_LINE.hi}`;
  const en = `${again ? `${first ? `${first}, ` : ''}it's ${persona} again from Across Assist.` : `${g.en}${first ? ` ${first}` : ''}, this is ${persona} from Across Assist.`} ${RECORDING_LINE.en}`;
  const driver = nameOf(c.driver?.name);
  const plate = c.tow_vehicle?.plate ? plateEn(c.tow_vehicle.plate) : null;
  const vtype = fleetLabel(c.tow_vehicle?.vtype);
  const drop = [c.drop_loc?.label, c.drop_loc?.line1].filter(Boolean)[0] || null;
  const who = { hi: driver || org || 'हमारे partner', en: driver || org || 'Our partner' };
  const byPurpose = {
    on_the_way: {
      hi: `${hi} ${who.hi} आपकी तरफ़ निकल चुके हैं${plate ? ` — ${vtype ? `${vtype}, ` : ''}गाड़ी नंबर ${plate}` : ''}। लगभग ${left} मिनट में पहुँच जाएँगे।`,
      en: `${en} ${who.en} has set off towards you${plate ? ` — ${vtype ? `${vtype}, ` : ''}vehicle number ${plate}` : ''}. They should reach in about ${left} minutes.`,
    },
    arrival_confirm: {
      hi: `${hi} ${who.hi} ने बताया है कि वो आपकी location पर पहुँच गए हैं। आपकी उनसे मुलाक़ात हो गई?`,
      en: `${en} ${who.en} says they've reached your location. Have you met them?`,
    },
    drop_reached: {
      hi: `${hi} आपकी गाड़ी ${drop || 'workshop'} पहुँच गई है${driver ? `, ${driver} ने वहाँ छोड़ दी है` : ''}। आगे का काम वहाँ की team देखेगी।`,
      en: `${en} Your vehicle has reached ${drop || 'the workshop'}${driver ? ` — ${driver} has dropped it there` : ''}. The workshop team takes it from here.`,
    },
    // Towing ends at the workshop, so "is your vehicle fine now?" makes no sense there — ask for the rating instead.
    closure_confirm: c.tow
      ? {
        hi: `${hi} आपका towing का काम पूरा हो गया है। बस एक छोटा सा सवाल — एक से पाँच में आप हमारी service को कितनी rating देंगे?`,
        en: `${en} Your towing job is complete. Just one quick question — from one to five, how would you rate our service?`,
      }
      : {
        hi: `${hi} ${who.hi} ने बताया है कि काम हो गया है। गाड़ी अब ठीक चल रही है?`,
        en: `${en} ${who.en} has marked the job as done. Is your vehicle running fine now?`,
      },
  };
  const facts = caseFacts(c, { purpose });
  if (byPurpose[purpose]) return { first: digitsEn(byPurpose[purpose][lang]), lang, etaMin: left, partner: org, facts };
  const text = purpose === 'eta_revised'
    ? (lang === 'hi'
      ? `${hi} माफ़ कीजिए, partner को पहुँचने में थोड़ी देर हो रही है। मैंने अभी उनसे बात की है — अब वो लगभग ${left} मिनट में पहुँच जाएँगे।`
      : `${en} I'm sorry, the partner is running a little late. I've just spoken to them — they'll reach you in about ${left} minutes.`)
    : (lang === 'hi'
      ? `${hi} आपके लिए partner confirm हो गए हैं — ${org || 'हमारे partner'} की team लगभग ${left} मिनट में पहुँच जाएगी। Tracking link chat में है।`
      : `${en} A partner has confirmed your request — ${org || 'our partner'} will reach you in about ${left} minutes. The tracking link is in your chat.`);
  return { first: digitsEn(text), lang, etaMin: left, partner: org, facts };
}

/**
 * The ONLY facts the customer agent may use on a status call. Anything not here is unknown to it: it must say the
 * detail is in the app / chat, never guess (a "crane" or a vehicle number it made up is exactly what this prevents).
 */
function caseFacts(c, { purpose = null } = {}) {
  const v = c.vehicle_row || {};
  const svc = SERVICES[c.service] || {};
  const drop = c.tow && c.drop_loc ? [c.drop_loc.label, c.drop_loc.line1].filter(Boolean)[0] : null;
  const left = c.promised_by ? Math.round((new Date(c.promised_by).getTime() - Date.now()) / 60000) : null;
  const lines = [
    `Request: ${c.id} (say as "number ending ${digitsEn(String(c.id).slice(-4))}") · service: ${svc.t || c.service} · status now: ${c.status}`,
    `Customer's vehicle: ${[v.color, v.make, v.model].filter(Boolean).join(' ')}${v.reg ? `, registration ${plateEn(v.reg)}` : ''}`,
    c.incident ? `Pickup / breakdown location: ${shortPlace(c.incident) || 'pinned on the map'}` : null,
    drop ? `Drop location (towing to): ${digitsEn(drop)}` : null,
    c.tow ? (() => { const p = towPlan(v, towConditions(c)); return `Tow method planned (vehicle master): ${p.fleet.filter((k) => k !== 'Hydra').map(fleetLabel).join(' or ')} — ${p.reason}${p.toEvDealer ? `; electric, so it goes to the ${p.toEvDealer} unless they chose another drop` : ''}`; })() : null,
    c.vendor_row ? `Partner company: ${c.vendor_row.org}` : 'Partner: not confirmed yet',
    c.driver?.name ? `Driver: ${nameOf(c.driver.name)} (the driver's phone number is in the app — never read it out)` : c.vendor_row ? 'Driver: not entered yet' : null,
    c.tow_vehicle?.vtype || c.tow_vehicle?.plate
      ? `Partner's vehicle: ${fleetLabel(c.tow_vehicle?.vtype) || 'type not entered'}${c.tow_vehicle?.plate ? `, number ${plateEn(c.tow_vehicle.plate)}` : ', number not entered'}`
      : c.vendor_row ? "Partner's vehicle: not entered yet" : null,
    (() => {
      const m = String(c.remarks || '').match(/Arrival check: running late — ([^·\n]+)/g);
      return m ? `Reason the partner gave for the delay: ${m[m.length - 1].replace('Arrival check: running late — ', '').trim()} (if they ask why, say this — nothing else)` : (c.vendor_eta_checks ? 'Reason for the delay: not given (do not guess one)' : null);
    })(),
    left != null && ['assigned', 'dispatched', 'enroute'].includes(c.status) ? (left > 0 ? `Arrival: about ${enNum(left)} minutes from now` : 'Arrival: the promised time has passed — apologise, a colleague is checking') : null,
    safetyFact(c),
    feedbackFact(c, purpose),
  ].filter(Boolean);
  return lines.join('\n');
}

/** The safety question belongs to booking. Afterwards the answer is a fact, so there is nothing left to ask. */
function safetyFact(c) {
  if (['completed', 'cancelled'].includes(c.status)) return null;
  const a = (c.intake?.answers || []).find((x) => /\bsafe\b/i.test(String(x?.q)))?.a;
  if (c.safety || c.intake?.emergency || /^(no|not|unsafe)\b/i.test(String(a || ''))) return 'Safety: while booking they said they were NOT at a safe place, and a colleague was alerted then. Do not ask the safety question again; if they say something is wrong now, help with that first.';
  return `Safety: ${a ? 'the customer already said they are safe, while booking' : 'already covered while booking'} — NEVER ask whether they are safe.`;
}
function feedbackFact(c, purpose) {
  if (c.status !== 'completed') return null;
  if (c.rating != null) return `Feedback: already given (${enNum(c.rating)} out of five) — NEVER ask for a rating or feedback about this request again.`;
  if (journey.feedbackDone(c)) return 'Feedback: the customer has already answered about this job — NEVER ask for a rating or feedback about it again.';
  return purpose === 'closure_confirm' ? null : 'Feedback: not the topic of this call — do not ask for a rating.';
}

/** One short line for the offer: which carrier this job needs (Roman Hinglish). */
function carrierLine(a) {
  if (!a.tow) return null;
  const p = towPlan({ ...a, type: a.vtype, kind: a.kind || (/2|bike|two/i.test(String(a.vtype)) ? 'bike' : 'car') }, towConditions(a));
  const carrier = p.fleet.filter((k) => k !== 'Hydra');
  return `Iske liye ${carrier.slice(0, 2).map(fleetLabel).join(' ya ')} chahiye${carrier.includes('UL') || p.cls === '2w' ? '' : ', under-lift nahi'}${p.fleet[0] === 'Hydra' ? ', aur pehle Hydra ya crane se nikalna hoga' : ''}.`;
}

/** The playbook's tow method for the partner: which carrier to bring, why, and how to load it. */
function towLines(a) {
  if (!a.tow) return ['Vehicle the partner should send: roadside repair (on-the-spot help, no towing)'];
  const kind = a.kind || (/2|bike|two/i.test(String(a.vtype)) ? 'bike' : 'car');
  const p = towPlan({ ...a, type: a.vtype, kind }, towConditions(a));
  const carrier = p.fleet.filter((k) => k !== 'Hydra');
  return [
    `Vehicle the partner should send: ${carrier.map(fleetLabel).join(' or ')} — ${p.reason}${carrier.includes('UL') ? '' : '. Do NOT use an under-lift'}`,
    p.fleet[0] === 'Hydra' ? 'Recovery: the vehicle is stuck (ditch / drain / mud / basement / overturned) — a Hydra or crane is needed first; extraction is usually paid and the customer must agree to the charge.' : null,
    p.toEvDealer ? `Electric vehicle: take it to the ${p.toEvDealer} unless the customer chose another drop.` : null,
    a.transmission || a.drivetrain ? `Gearbox / drive on file: ${[a.transmission, a.drivetrain === 'awd' ? '4x4 / AWD' : a.drivetrain === '2wd' ? '2WD' : null].filter(Boolean).join(', ')}` : null,
    p.notes.length ? `Loading notes: ${p.notes.join(' ')}` : null,
  ].filter(Boolean);
}

/* Everything the partner may ask about, in one place for the agent. The customer's number is NOT included —
 * like the app, it is shared after acceptance. */
const placeOf = (loc) => [loc?.line1, loc?.landmark ? `near ${loc.landmark}` : null, loc?.line2, loc?.city].filter(Boolean).join(', ');
function offerBrief(a) {
  const it = a.intake || {};
  const issue = ISSUES[a.issue] || {};
  const problem = [it.summary, a.description].filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i).join(' — ') || issue.sub || issue.t || a.issue;
  const answers = (it.answers || []).filter((x) => x?.q && x?.a).map((x) => `${x.q} ${x.a}`);
  const lines = [
    `Service needed: ${SERVICES[issue.svc]?.t || issue.t || a.service}${a.tow ? ' (towing)' : ' (on-the-spot help)'}`,
    `Problem in the customer's words: ${problem}`,
    answers.length ? `Customer's answers: ${answers.join('; ')}` : null,
    it.emergency || a.safety ? 'SAFETY: the customer said they are NOT at a safe place — priority case.' : null,
    `Vehicle: ${[a.color, a.make, a.model, a.year ? `(${a.year})` : null].filter(Boolean).join(' ')} · ${a.vtype || ''}${a.fuel ? ` · ${a.fuel}` : ''} · registration ${a.reg}`,
    `Breakdown location: ${shortPlace(a.incident) || 'pinned on the map in the app'} · ${kmEn(a.distance_km) ? `${kmEn(a.distance_km)} from the partner` : 'distance not known'}`,
    a.tow && a.drop_loc ? `Drop (tow to): ${[a.drop_loc.label, a.drop_loc.line1].filter(Boolean).join(', ')}${kmEn(a.drop_km) ? ` · ${kmEn(a.drop_km)} after pickup` : ''}` : null,
    ...towLines(a),
    a.remarks ? `Remarks: ${String(a.remarks).slice(0, 400)}` : null,
    `Customer: ${a.first_name || 'customer'}${a.language ? ` · prefers ${a.language === 'hi' ? 'Hindi' : 'English'}` : ''} (mobile number is shown in the app after accepting)`,
    a.vendor_eta_min ? `Partner's ETA given on acceptance: ${a.vendor_eta_min} minutes (customer was told ${a.promised_eta_min ?? a.vendor_eta_min} minutes).` : null,
    `Payout for this job: ${a.payout != null ? `${amountEn(a.payout)} rupees` : 'not set'} · ${a.paid ? 'paid by the customer' : 'covered by the customer\'s plan'}`,
    `Request ${a.case_id || ''} created at ${new Date(a.created_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}`,
  ].filter(Boolean);
  return { problem: String(problem).slice(0, 300), details: lines.join('\n') };
}

const VENDOR_CASE_SQL = (where) => `SELECT a.id, a.distance_km, a.drop_km, a.payout, a.accept_deadline, vd.id AS vendor_id, vd.mobile, vd.org,
            c.issue, c.service, c.tow, c.paid, c.incident, c.drop_loc, c.description, c.remarks, c.intake, c.safety,
            c.promised_eta_min, c.promised_by, c.vendor_eta_min, c.status AS case_status, c.updated_at, c.language, c.created_at, cu.first_name,
            v.make, v.model, v.reg, v.type AS vtype, v.kind, v.fuel, v.color, v.year, v.transmission, v.drivetrain
       FROM assignments a JOIN vendors vd ON vd.id = a.vendor_id JOIN cases c ON c.id = a.case_id
       JOIN vehicles v ON v.id = c.vehicle_id JOIN customers cu ON cu.id = c.customer_id
      WHERE a.case_id = $1 AND a.vendor_id = $2 AND ${where} ORDER BY a.id DESC LIMIT 1`;
const clockIST = (t) => new Date(t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });

/** Variables for the partner arrival-check call (their ETA has passed, "Reached" not tapped yet). */
async function etaCheckVars(caseId, vendorId, { channel = 'web' } = {}) {
  const a = await db.one(VENDOR_CASE_SQL(`a.status IN ('accepted','active') AND c.status IN ('assigned','dispatched','enroute')`), [caseId, String(vendorId)]);
  if (!a) return null;
  a.case_id = caseId;
  const brief = offerBrief(a);
  const persona = V().personaName;
  const service = ISSUES[a.issue]?.t || a.issue;
  const custLeft = a.promised_by ? Math.round((new Date(a.promised_by).getTime() - Date.now()) / 60000) : null;
  const etaInfo = [
    `The partner said they would reach in ${a.vendor_eta_min ?? '?'} minutes; that time has passed and the app does not show "Reached" yet (status: ${a.case_status}).`,
    custLeft != null ? (custLeft > 0 ? `The customer was promised arrival within the next ${custLeft} minutes.` : 'The customer\'s promised time has already passed.') : null,
  ].filter(Boolean).join(' ');
  return {
    call_purpose: 'eta_check', persona_name: persona, partner_name: a.org, case_id: caseId, assignment_id: String(a.id),
    service, vehicle: `${a.make} ${a.model}`, area: placeOf(a.incident), distance_km: String(a.distance_km ?? ''), accept_window_secs: '', channel,
    problem: brief.problem, case_details: brief.details, eta_info: etaInfo, learned_scenarios: await learnedFor('vendor'),
    first_message: digitsEn(`Namaste, ${persona} bol rahi hoon Across Assist se. ${RECORDING_LINE.roman} ${a.make} ${a.model} ke ${(SERVICES[ISSUES[a.issue]?.svc]?.short || 'roadside').toLowerCase()} case ke liye call kiya hai. Aapne ${a.vendor_eta_min ?? 'kuch'} minute bataye the, wo time ho gaya hai. Pahunch gaye kya?`),
    session_key: channel === 'web' ? signSession({ k: 'v', phone: normalizeMobile(a.mobile), vid: String(a.vendor_id), cs: caseId }) : '',
  };
}

/**
 * The offer, complete in the first breath: what job, which vehicle and what's wrong, where, how far, drop, payout.
 * Built only from the CRM row — nothing for the agent to fill in.
 */
function offerFirstMessage(a) {
  const issue = ISSUES[a.issue] || {};
  const svc = SERVICES[issue.svc] || SERVICES[a.service] || {};
  const kind = (svc.short || issue.t || 'roadside').toLowerCase();
  const veh = [a.color, a.make, a.model].filter(Boolean).join(' ');
  const raw = String(a.intake?.summary || a.description || issue.sub || '').trim().replace(/[.\s]+$/, '');
  const problem = raw ? raw.charAt(0).toLowerCase() + raw.slice(1, 110) : '';
  const unsafe = a.intake?.emergency || a.safety;
  const drop = a.tow && a.drop_loc ? [a.drop_loc.label, a.drop_loc.line1].filter(Boolean)[0] : null;
  const parts = [
    `Namaste, Across Assist se ${V().personaName} bol rahi hoon. ${RECORDING_LINE.roman} Aapke liye ek naya ${kind} case hai.`,
    unsafe ? 'Customer safe jagah par nahi hain, ye priority case hai.' : null,
    veh ? `${veh}${problem ? ` — ${problem}` : ''}.` : problem ? `Problem: ${problem}.` : null,
    `Pickup ${shortPlace(a.incident) || 'map par pinned location'}${kmEn(a.distance_km) ? `, aapse ${kmEn(a.distance_km)}` : ''}.`,
    drop ? `Drop ${drop}${kmEn(a.drop_km) ? `, pickup se ${kmEn(a.drop_km)}` : ''}.` : null,
    carrierLine(a),
    a.payout != null ? `Payout ${amountEn(a.payout)} rupees.` : null,
    'Kya aap ye case le sakte hain?',
  ].filter(Boolean);
  return digitsEn(parts.join(' '));
}

/** Partner taps "Answer by voice" on an open offer, or answers an arrival-check ring, in the Vendor App. */
export async function startVendorWebCall(vendorId, caseId, { ringId = null } = {}) {
  if (!webCallsReady('vendor')) throw new HttpError(503, 'voice_not_configured', 'Voice offers are not set up yet.');
  if (ringId != null) {
    const r = await rings.claimRing(ringId, 'vendor', vendorId);
    if (!r || r.caseId !== caseId) throw new HttpError(409, 'call_over', 'This call has ended.');
    const vars = await etaCheckVars(caseId, vendorId);
    if (!vars) throw new HttpError(409, 'call_over', 'This case has moved on — no update needed.');
    const token = await conversationToken(V().vendorAgentId, `vendor-${vendorId}`);
    log.info(`[voice] vendor answered arrival check · case ${caseId}`);
    return { conversationToken: token, connectionType: 'webrtc', dynamicVariables: vars, purpose: 'eta_check' };
  }
  const a = await db.one(VENDOR_CASE_SQL(`a.status = 'offered'`), [caseId, String(vendorId)]);
  if (a) a.case_id = caseId;
  if (!a) throw new HttpError(409, 'offer_closed', 'This offer is no longer open.');
  // A spoken answer needs more than the 30 s tap window (mic permission, connect, hearing the case read out):
  // answering by voice gives the partner at least VOICE_ACCEPT_WINDOW_SEC from now.
  const ext = await db.one(
    `UPDATE assignments SET accept_deadline = GREATEST(accept_deadline, now() + make_interval(secs => $2::double precision))
      WHERE id = $1 AND status = 'offered' RETURNING accept_deadline`,
    [a.id, Number(process.env.VOICE_ACCEPT_WINDOW_SEC) || 90],
  );
  if (!ext) throw new HttpError(409, 'offer_closed', 'This offer is no longer open.');
  a.accept_deadline = ext.accept_deadline;
  const secs = Math.max(0, Math.round((new Date(a.accept_deadline).getTime() - Date.now()) / 1000));
  const brief = offerBrief(a);
  const vars = {
    call_purpose: 'vendor_offer', persona_name: V().personaName, partner_name: a.org, case_id: caseId, assignment_id: String(a.id),
    service: ISSUES[a.issue]?.t || a.issue, vehicle: `${a.make} ${a.model}`, area: placeOf(a.incident), distance_km: String(a.distance_km ?? ''),
    accept_window_secs: config.engine.acceptTimer ? String(secs) : '', channel: 'web',
    problem: brief.problem, case_details: brief.details, eta_info: '', first_message: offerFirstMessage(a), learned_scenarios: await learnedFor('vendor'),
    session_key: signSession({ k: 'v', phone: normalizeMobile(a.mobile), vid: String(a.vendor_id), aid: Number(a.id) }),
  };
  const token = await conversationToken(V().vendorAgentId, `vendor-${a.vendor_id}`);
  log.info(`[voice] vendor web call · case ${caseId} · assignment ${a.id}`);
  return { conversationToken: token, connectionType: 'webrtc', dynamicVariables: vars, acceptDeadline: new Date(a.accept_deadline).getTime() };
}

/* ------------------------------------------------------------------ *
 * Initiation webhook (dynamic variables + first message)
 * ------------------------------------------------------------------ */
/** Every custom dynamic variable the agent's prompt uses — ElevenLabs requires all of them on every call. */
export const DYNAMIC_VARIABLES = [
  'persona_name', 'greeting_en', 'greeting_hi', 'caller_known', 'customer_name', 'first_name', 'caller_last4',
  'vehicles', 'open_cases', 'open_case_id', 'open_case_state', 'repeat_caller', 'recent_contacts', 'pending_location', 'call_purpose',
  'first_message', 'language', 'channel', 'session_key', 'case_facts', 'learned_scenarios',
];

function greetingIST() {
  const h = Number(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false })) % 24;
  if (h < 12) return { en: 'Good morning', hi: 'सुप्रभात' };
  if (h < 17) return { en: 'Good afternoon', hi: 'नमस्ते' };
  return { en: 'Good evening', hi: 'नमस्ते' };
}

const ASK_TOW = { transmission: 'manual or automatic', drivetrain: 'is it 4x4 / AWD', wheels_roll: 'do all the wheels roll' };
const CLS_LABEL = { '2w': 'two-wheeler, no stepney', '3w': 'three-wheeler', '4w': 'car', lcv: 'light commercial vehicle' };
const vehLabel = (v) => `${v.makeModel}${CLS_LABEL[v.cls] ? ` [${CLS_LABEL[v.cls]}]` : ''}, number ending ${String(v.registration).replace(/\s/g, '').slice(-4)} (policy ${v.policy?.status || 'none'}${v.fuel ? `, ${v.fuel}` : ''}${v.transmission ? `, ${v.transmission}` : ''}${v.drivetrain === 'awd' ? ', 4x4/AWD' : ''}${v.towing ? `; if it needs towing: ${v.towing.method}${v.towing.ask?.length ? ` — before booking a tow ask: ${v.towing.ask.map((k) => ASK_TOW[k] || k).join(', ')}` : ''}` : ''})`;

/** Builds the initiation payload for a phone number (inbound, or our own callback / outbound call). */
export async function initiationFor(phoneRaw, { purpose = 'inbound' } = {}) {
  const phone = normalizeMobile(phoneRaw);
  const g = greetingIST();
  const persona = V().personaName;
  const vars = Object.fromEntries(DYNAMIC_VARIABLES.map((k) => [k, '']));
  Object.assign(vars, { persona_name: persona, greeting_en: g.en, greeting_hi: g.hi, caller_known: 'no', repeat_caller: 'no', call_purpose: purpose, caller_last4: phone.slice(-4) });
  vars.learned_scenarios = await learnedFor('customer');
  let lang = process.env.VOICE_DEFAULT_LANGUAGE === 'en' ? 'en' : 'hi';
  let first = null;

  if (isIndianMobile(phone)) {
    const [cust, ctx] = await Promise.all([findCustomerByPhone(phone), journey.contextForPhone(phone).catch(() => null)]);
    if (cust) {
      Object.assign(vars, { caller_known: 'yes', customer_name: cust.name, first_name: cust.name.split(/\s+/)[0], vehicles: cust.vehicles.map(vehLabel).join('; ') });
      const lastLang = (await db.one(`SELECT language FROM cases WHERE customer_id = $1 AND language IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [Number(cust.id)]))?.language;
      if (lastLang) lang = lastLang;
    }
    if (ctx) {
      const open = ctx.openCases;
      vars.open_cases = open.map((c) => `${c.caseId}: ${c.service} for ${c.vehicle.makeModel} ${c.vehicle.registration} — ${c.stateLabel.en}${c.partner ? `, partner ${c.partner.name}${c.partner.driver ? ` (driver ${c.partner.driver})` : ''}` : ''}${c.etaMinutes != null ? `, ETA ~${c.etaMinutes} min` : ''}${c.owner === 'human' ? ', handled by a senior colleague' : ''}`).join(' | ');
      if (open.length === 1) {
        Object.assign(vars, { open_case_id: open[0].caseId, open_case_state: open[0].state });
        const oc = await loadCase(open[0].caseId).catch(() => null);
        if (oc) vars.case_facts = caseFacts(oc);
      } else if (!open.length && ctx.recentlyClosed.length) {
        const lc = await loadCase(ctx.recentlyClosed[0].caseId).catch(() => null);
        if (lc) vars.case_facts = `LAST REQUEST — already finished today. Use it only if they ask about it. A new problem is a NEW request: ask for its own location, safety and problem, never reuse these.\n${caseFacts(lc)}`;
      }
      vars.repeat_caller = open.length || ctx.recentlyClosed.length ? 'yes' : 'no';
      vars.recent_contacts = ctx.recentInteractions.map((i) => `${i.channel} ${new Date(i.at).toISOString().slice(11, 16)}Z${i.dropped ? ' (dropped)' : ''}${i.summary ? `: ${i.summary.slice(0, 120)}` : ''}`).join(' | ');
      vars.pending_location = ctx.pendingLocation ? `${ctx.pendingLocation.status}${ctx.pendingLocation.address ? `: ${ctx.pendingLocation.address}` : ''}` : '';
      if (ctx.opening) first = `${lang === 'hi' ? `${g.hi}, मैं ${persona}, Across Assist से।` : `${g.en}, this is ${persona} from Across Assist.`} ${ctx.opening[lang]}`;
    }
    if (!first && cust) {
      const nm = vars.first_name;
      if (cust.vehicles.length === 1) {
        const v = cust.vehicles[0];
        const last4 = String(v.registration).replace(/\s/g, '').slice(-4);
        first = lang === 'hi'
          ? `${g.hi} ${nm} जी, मैं ${persona}, Across Assist से। क्या आप अपनी ${v.makeModel}, नंबर ${last4}, के लिए कॉल कर रहे हैं?`
          : `${g.en} ${nm}, this is ${persona} from Across Assist. Are you calling about your ${v.makeModel}, number ending ${last4}?`;
      } else {
        first = lang === 'hi' ? `${g.hi} ${nm} जी, मैं ${persona}, Across Assist से। बताइए, मैं आपकी क्या मदद कर सकती हूँ?` : `${g.en} ${nm}, this is ${persona} from Across Assist. How can I help you today?`;
      }
    }
  }
  if (purpose === 'drop_callback') {
    first = lang === 'hi'
      ? `${g.hi}${vars.first_name ? ` ${vars.first_name} जी` : ''}, मैं ${persona}, Across Assist से। लगता है कॉल कट गई थी — आपकी जानकारी मेरे पास है, हम वहीं से आगे बढ़ते हैं।`
      : `${g.en}${vars.first_name ? ` ${vars.first_name}` : ''}, this is ${persona} from Across Assist. It looks like our call got cut — I have your details, so let's continue from where we were.`;
  }
  if (!first) first = lang === 'hi' ? `${g.hi}, मैं ${persona}, Across Assist रोडसाइड असिस्टेंस से। बताइए, मैं आपकी क्या मदद कर सकती हूँ?` : `${g.en}, this is ${persona} from Across Assist roadside assistance. How can I help you?`;
  first = digitsEn(withRecordingLine(first, lang));
  Object.assign(vars, { first_message: first, language: lang, channel: 'phone' });
  return { type: 'conversation_initiation_client_data', dynamic_variables: vars, conversation_config_override: { agent: { first_message: first, language: lang } } };
}

export async function onInitiation(body) {
  const phone = normalizeMobile(body?.caller_id);
  const conv = body?.conversation_id || null;
  callState(conv, { phone });
  const out = await initiationFor(phone);
  journey.logInteraction({ extId: extId(conv), phone, channel: 'voice', direction: 'in', meta: { conversationId: conv, callSid: body?.call_sid || null, known: out.dynamic_variables.caller_known === 'yes' } })
    .catch((e) => log.warn('[voice] interaction start failed', e.message));
  log.info(`[voice] inbound ${mask(phone)} · known=${out.dynamic_variables.caller_known} · repeat=${out.dynamic_variables.repeat_caller}`);
  return out;
}

/* ------------------------------------------------------------------ *
 * Server tools — every response carries `say_hint`, a short line the agent can adapt (never read verbatim).
 * ------------------------------------------------------------------ */
const SERVICE_CODES = ['BATTERY', 'FLAT_TYRE', 'BREAKDOWN', 'TOWING', 'ACCIDENT', 'FUEL', 'KEY_LOCKOUT', 'OTHER_MECHANICAL'];
const phoneOf = (p) => (p?.session?.k === 'c' ? p.session.phone : normalizeMobile(p?.registered_mobile || p?.caller_id || ''));

const TOOLS = {
  async get_context(p) {
    const phone = phoneOf(p);
    if (!isIndianMobile(phone)) return { known: false, say_hint: 'Ask for the registered mobile number.' };
    const ctx = await journey.contextForPhone(phone);
    return {
      known: ctx.known, name: ctx.customer?.name || null,
      open_cases: ctx.openCases.map((c) => ({ case_id: c.caseId, state: c.stateLabel.en, service: c.service, vehicle: `${c.vehicle.makeModel} ${c.vehicle.registration}`, partner: c.partner?.name || null, driver: c.partner?.driver || null, eta_minutes: c.etaMinutes, owner: c.owner, breaches: c.breachCount })),
      recently_closed: ctx.recentlyClosed.map((c) => ({ case_id: c.caseId, service: c.service, vehicle: c.vehicle.registration, feedback_given: c.feedbackDone })),
      multiple_open: ctx.multipleOpen, last_contacts: ctx.recentInteractions, opening: ctx.opening,
    };
  },

  async verify_policy(p) {
    const st = callState(p.conversation_id);
    // Web calls: the customer logged in with an OTP, so their own number is already verified; another number is
    // only accepted for a lookup if it is the one on the session (no reading out other people's policies).
    const mobile = p.session?.k === 'c' ? p.session.phone : normalizeMobile(p.registered_mobile || p.caller_id);
    const r = isIndianMobile(mobile) ? await findCustomerByPhone(mobile) : null;
    if (!r) {
      st.verifyFails = (st.verifyFails || 0) + 1;
      if (st.verifyFails >= 2) {
        await journey.escalate(null, { phone: p.caller_id, trigger: 'verification_failed', reason: `No policy found for ${mask(mobile)} after 2 tries` });
        return { match: false, attempts: st.verifyFails, escalate: true, say_hint: 'Apologise politely, explain you will connect a senior colleague who can check this, then transfer.' };
      }
      return { match: false, attempts: st.verifyFails, last4: mobile.slice(-4), say_hint: 'Politely ask them to say or type (keypad) the mobile number registered with their policy.' };
    }
    st.verifiedMobile = mobile;
    st.verifiedAt = Date.now();
    journey.logInteraction({ extId: extId(p.conversation_id), phone: p.caller_id, channel: 'voice', meta: { verifySecs: Math.round((st.verifiedAt - st.startedAt) / 1000), verifiedMobileLast4: mobile.slice(-4) } }).catch(() => {});
    const vehicles = r.vehicles.map((v) => ({ registration: v.registration, last4: String(v.registration).replace(/\s/g, '').slice(-4), make_model: v.makeModel, policy_status: v.policy?.status, valid_till: v.policy?.validTill, services_left: v.policy?.remaining ?? null }));
    const active = vehicles.filter((v) => v.policy_status === 'active');
    return {
      match: true, name: r.name, last4: mobile.slice(-4), vehicles,
      say_hint: !active.length ? 'Policy is not active (expired / exhausted): explain gently; help is still available as a paid service — offer to connect a colleague.'
        : vehicles.length > 1 ? 'Confirm which vehicle by make and the last 4 digits.' : `Confirm softly: their ${vehicles[0].make_model}, number ending ${vehicles[0].last4}.`,
    };
  },

  /**
   * Booking for a policy that isn't on the caller's own number (family member's / company vehicle): registration +
   * the mobile number on that policy must match the CRM, then an OTP goes to that mobile on WhatsApp.
   */
  async verify_vehicle_owner(p) {
    const st = callState(p.conversation_id);
    const reg = normPlate(p.registration || '');
    const mobile = normalizeMobile(p.registered_mobile || '');
    if (reg.replace(/\s/g, '').length < 6 || !isIndianMobile(mobile)) return { match: false, say_hint: 'Ask for the full vehicle registration number and the ten-digit mobile number on that policy.' };
    const cu = await db.one('SELECT id, first_name FROM customers WHERE mobile = $1', [mobile]);
    const veh = cu ? (await db.many('SELECT id, reg, make, model FROM vehicles WHERE customer_id = $1', [cu.id])).find((v) => normPlate(v.reg) === reg) : null;
    if (!veh) {
      st.ownerFails = (st.ownerFails || 0) + 1;
      if (st.ownerFails >= 2) {
        await journey.escalate(null, { phone: p.caller_id, trigger: 'verification_failed', reason: `Registration ${reg} + mobile ${mask(mobile)} did not match the CRM twice` });
        return { match: false, escalate: true, say_hint: 'Apologise: the details still do not match. A senior colleague will check this with them in the chat. End the call politely.' };
      }
      // Never say which of the two didn't match.
      return { match: false, attempts: st.ownerFails, say_hint: 'These details do not match our records (do not say which part). Ask them to check the registration number and the mobile number on the policy once more.' };
    }
    try {
      await sendOtp(mobile);
    } catch (e) {
      return { match: true, otp_sent: false, say_hint: e.status === 429 ? 'Too many codes were requested for that number. Ask them to try again in ten minutes, or offer a colleague.' : 'The OTP could not be sent right now. Apologise and offer a colleague in the chat.' };
    }
    st.pendingOwner = { customerId: cu.id, vehicleId: veh.id, mobile, reg: veh.reg, makeModel: `${veh.make} ${veh.model}` };
    journey.logInteraction({ extId: extId(p.conversation_id), phone: p.caller_id, channel: 'voice', meta: { ownerOtpSentTo: mobile.slice(-4) } }).catch(() => {});
    return { match: true, otp_sent: true, last4: digitsEn(mobile.slice(-4)), say_hint: `Say you have sent a six-digit OTP on WhatsApp to the number ending ${digitsEn(mobile.slice(-4))}, and ask them to read it out. Then call verify_otp. Never read the code yourself.` };
  },

  async verify_otp(p) {
    const st = callState(p.conversation_id);
    const po = st.pendingOwner;
    if (!po) return { ok: false, say_hint: 'Check the registration and policy mobile first (verify_vehicle_owner).' };
    const code = String(p.code || '').replace(/\D/g, '');
    if (code.length !== 6) return { ok: false, say_hint: 'Ask them to read all six digits of the OTP.' };
    try {
      await verifyOtp(po.mobile, code);
    } catch (e) {
      if (e.code === 'wrong_code') return { ok: false, left: e.details?.left ?? null, say_hint: 'The OTP did not match. Ask them to read it again slowly.' };
      if (e.code === 'expired') return { ok: false, expired: true, say_hint: 'The OTP expired. Offer to send a new one (call verify_vehicle_owner again with the same details).' };
      st.pendingOwner = null;
      await journey.escalate(null, { phone: p.caller_id, trigger: 'verification_failed', reason: `OTP for ${mask(po.mobile)} failed 3 times` });
      return { ok: false, locked: true, escalate: true, say_hint: 'Too many wrong codes. Apologise; a senior colleague will help them in the chat. End the call politely.' };
    }
    st.ownerVerified = po;
    st.pendingOwner = null;
    const r = await findCustomerByPhone(po.mobile);
    const v = r?.vehicles.find((x) => normPlate(x.registration) === normPlate(po.reg));
    const active = v?.policy?.status === 'active';
    return {
      ok: true, verified: true, vehicle: { registration: po.reg, make_model: po.makeModel, policy_status: v?.policy?.status || null },
      say_hint: active ? `Verified. Continue for their ${po.makeModel}: location, safety, what happened — then create_case with vehicle_registration ${po.reg}.` : 'Verified, but this policy is not active: explain gently and offer a paid service through a colleague.',
    };
  },

  async send_location_request(p) {
    const phone = normalizeMobile(p.whatsapp_number || callState(p.conversation_id).verifiedMobile || p.caller_id);
    if (!isIndianMobile(phone)) return { sent: false, say_hint: 'Ask for a nearby landmark or area instead.' };
    const r = await journey.createLocationRequest({ phone, conversationId: p.conversation_id || null, caseId: p.case_id || null, lang: p.language === 'en' ? 'en' : 'hi' });
    callState(p.conversation_id).locationToken = r.token;
    return { sent: r.sent, token: r.token, say_hint: r.sent ? 'Tell them you have sent a WhatsApp link; ask them to tap it and share location. Keep talking (ask the safety question if they have not answered it yet) while waiting, then call check_location.' : 'WhatsApp could not be sent — ask for a nearby landmark, road or area.' };
  },

  async check_location(p) {
    const token = p.token || callState(p.conversation_id).locationToken;
    if (!token) return { status: 'none', say_hint: 'No link was sent yet.' };
    const lr = await journey.getLocationRequest(token);
    if (!lr) return { status: 'none' };
    return { status: lr.status, token, address: shortAddr(lr.address), say_hint: lr.status === 'received' ? `Read it back in the caller's language, naturally: "${shortAddr(lr.address)}" — then ask if that's right, and call confirm_location. Never read a PIN code.` : 'Not received yet — keep the conversation going and check again in a few seconds; after ~60 s offer to take a landmark instead.' };
  },

  async confirm_location(p) {
    const token = p.token || callState(p.conversation_id).locationToken;
    if (!token) return { ok: false, say_hint: 'Use locate_landmark instead.' };
    const r = await journey.confirmLocation(token, { landmark: p.correct === false ? p.landmark || null : null });
    return { ok: true, token, address: shortAddr(r.address), say_hint: p.correct === false ? `Read the corrected place back: ${shortAddr(r.address)}.` : 'Location confirmed.' };
  },

  async locate_landmark(p) {
    const phone = normalizeMobile(callState(p.conversation_id).verifiedMobile || p.caller_id);
    const r = await journey.createLocationRequest({ phone, conversationId: p.conversation_id || null, send: false });
    try {
      const c = await journey.confirmLocation(r.token, { landmark: String(p.landmark || '') });
      callState(p.conversation_id).locationToken = r.token;
      return { found: true, token: r.token, address: shortAddr(c.address), say_hint: `Read back: "${shortAddr(c.address)}" and ask if that's right (never read a PIN code). If not, ask for a better landmark and call again.` };
    } catch {
      return { found: false, say_hint: 'Could not find that place — ask for the road name, a big landmark, petrol pump or the nearest town.' };
    }
  },

  /**
   * Playbook probing, one step per call: record the caller's answer to the step just asked, get the next step.
   * The server keeps the answers of this call, so the agent only passes the latest one.
   */
  async diagnose(p) {
    const st = callState(p.conversation_id);
    st.probe ||= { answers: [], misses: 0, said: [] };
    const veh = await callVehicle(p, st);
    const words = `${p.reply || ''} ${p.problem_words || ''}`;
    if (p.problem_words) st.probe.words = String(p.problem_words).slice(0, 300);
    const raise = detectSafety(words).filter((x) => x === 'SAF-17' || x === 'SAF-18');
    st.probe.raise = [...new Set([...(st.probe.raise || []), ...raise])];
    const at = new Date().toISOString();
    const lr = st.locationToken ? await journey.getLocationRequest(st.locationToken).catch(() => null) : null;
    const ctx = { vehicleId: veh?.id || null, complaint: p.complaint || st.probe.complaint || null, text: st.probe.words || '', location: !!(lr && lr.lat != null) };
    let step = await probe.nextStep({ ...ctx, answers: st.probe.answers });
    if (p.question_id && step.id === p.question_id && (p.answer_id || p.reply)) {
      const id = step.options.some((o) => o.id === p.answer_id) ? p.answer_id : matchAnswer(step, p.reply || p.answer_id);
      if (!id) {
        st.probe.misses += 1;
        if (st.probe.misses >= 2) return { step: 'handoff', escalate: true, say_hint: 'Two answers were not understood: apologise briefly and call escalate with trigger not_understood_twice.' };
        return { ...voiceStep(step, st), not_understood: true, say_hint: `That answer did not match. Ask "${step.text}" again in simpler words, giving the choices.` };
      }
      st.probe.misses = 0;
      if (step.id === 'U-09') st.probe.complaint = step.options.find((o) => o.id === id)?.complaint || null;
      st.probe.answers.push({ q: step.id, a: id, ...(p.reply ? { text: String(p.reply).slice(0, 300) } : {}), at });
      step = await probe.nextStep({ ...ctx, complaint: st.probe.complaint || ctx.complaint, answers: st.probe.answers });
    }
    return voiceStep(step, st);
  },

  async create_case(p) {
    const st = callState(p.conversation_id);
    const callerMobile = p.session?.k === 'c' ? p.session.phone : normalizeMobile(p.registered_mobile || st.verifiedMobile || p.caller_id);
    const reg = normPlate(p.vehicle_registration || '');
    // A policy verified on this call by registration + OTP (another person's / company vehicle) is booked on that
    // policy holder; updates and status calls still go to the caller.
    const owner = st.ownerVerified && (!reg || normPlate(st.ownerVerified.reg) === reg || normPlate(st.ownerVerified.reg).endsWith(reg.replace(/\s/g, ''))) ? st.ownerVerified : null;
    const mobile = owner ? owner.mobile : callerMobile;
    const cust = owner ? { id: owner.customerId } : isIndianMobile(mobile) ? await db.one('SELECT id FROM customers WHERE mobile = $1', [mobile]) : null;
    if (!cust) return { created: false, error: 'not_verified', say_hint: 'Verify the policy first (verify_policy, or verify_vehicle_owner + verify_otp for a vehicle on another number).' };
    const vehicles = await db.many('SELECT id, reg FROM vehicles WHERE customer_id = $1 ORDER BY id', [cust.id]);
    const vehicle = owner ? vehicles.find((v) => v.id === owner.vehicleId) : vehicles.find((v) => normPlate(v.reg) === reg || normPlate(v.reg).endsWith(reg)) || (vehicles.length === 1 ? vehicles[0] : null);
    if (!vehicle) return { created: false, error: 'vehicle', say_hint: 'Ask which vehicle (make and last 4 digits).' };
    const token = p.location_token || st.locationToken;
    const lr = token ? await journey.getLocationRequest(token) : null;
    if (!lr || lr.lat == null) return { created: false, error: 'location', say_hint: 'Location is not confirmed yet — get it via WhatsApp link or a landmark first.' };
    const code = SERVICE_CODES.includes(String(p.service).toUpperCase()) ? String(p.service).toUpperCase() : 'OTHER_MECHANICAL';
    // Playbook: what is booked comes from the probing outcome of this call (diagnose), not from the agent's own pick.
    let pb = null;
    if (st.probe?.answers?.length) {
      try {
        pb = await probe.bookingFromProbe(vehicle.id, { answers: st.probe.answers, complaint: st.probe.complaint, raise: st.probe.raise }, { channel: 'voice' });
      } catch (e) {
        if (e.code === 'probe_incomplete') return { created: false, error: 'probe_incomplete', next_question: e.details?.next, say_hint: 'The probing questions are not finished: call diagnose and ask the next question first.' };
        if (e.code === 'no_dispatch') return { created: false, error: 'no_dispatch', outcome: e.details?.outcome?.name, say_hint: 'This outcome needs no partner (phone fix, workshop referral or enquiry): follow the diagnose say_hint instead of booking.' };
        throw e;
      }
    }
    const issue = pb ? pb.issue : p.movable === 'no' && code === 'BREAKDOWN' ? 'breakdown' : issueForService(code);
    // Tow-method facts (playbook vehicle master): only what the customer actually said; "unknown" stays empty.
    const pick = (x, ok) => (ok.includes(String(x || '').toLowerCase()) ? String(x).toLowerCase() : null);
    const tow = {
      transmission: pick(p.transmission, ['manual', 'automatic']), drivetrain: pick(String(p.drivetrain || '').replace('4x4', 'awd'), ['2wd', 'awd']),
      wheels_roll: pick(p.wheels_roll, ['yes', 'no']), stuck: pick(p.stuck, ['ditch', 'drain', 'mud', 'basement', 'overturned', 'water']),
    };
    if (tow.transmission || tow.drivetrain) {
      await db.query('UPDATE vehicles SET transmission = COALESCE(transmission, $2), drivetrain = COALESCE(drivetrain, $3) WHERE id = $1', [vehicle.id, tow.transmission, tow.drivetrain]);
    }
    const qa = [
      p.safe ? { q: 'Safe place?', a: p.safe } : null,
      p.movable ? { q: 'Is the vehicle movable?', a: p.movable } : null,
      tow.transmission ? { q: 'Gearbox?', a: tow.transmission } : null,
      tow.drivetrain ? { q: '4x4 / AWD?', a: tow.drivetrain === 'awd' ? 'yes' : 'no' } : null,
      tow.wheels_roll ? { q: 'Do all wheels roll?', a: tow.wheels_roll } : null,
      tow.stuck ? { q: 'Stuck?', a: tow.stuck } : null,
      ...Object.entries(p.answers || {}).map(([q, a]) => ({ q: String(q).slice(0, 200), a: String(a).slice(0, 300) })),
    ].filter(Boolean);
    const key = `voice:${p.conversation_id || crypto.randomUUID()}`;
    const existing = (await db.one('SELECT id FROM cases WHERE ext_ref = $1', [key]))?.id;
    let caseId = existing;
    if (!caseId) {
      try {
        const created = await cases.createCase(cust.id, {
          vehicleId: vehicle.id, issue, loc: { line1: lr.address || 'Location shared on the call', lat: lr.lat, lng: lr.lng },
          drop: { kind: 'workshop' }, description: String(p.summary || '').slice(0, 500) || undefined,
          remarks: ['Booked on the voice helpline (AI agent)', owner && owner.mobile !== callerMobile ? `Identity verified by OTP to the policy mobile ending ${owner.mobile.slice(-4)}; caller ${mask(callerMobile)}` : null, p.safe === 'no' ? 'NOT SAFE — priority' : null, ...qa.map((x) => `${x.q} ${x.a}`)].filter(Boolean).join(' · ').slice(0, 2000),
          extRef: key, whatsapp: isIndianMobile(callerMobile) ? callerMobile : mobile,
          hold: pb?.hold || null,
          intake: { channel: 'voice', summary: String(p.summary || '').slice(0, 500), service: pb?.result.booking.srvName || SERVICES[ISSUES[issue]?.svc]?.short || code, language: p.language === 'en' ? 'en' : 'hi', emergency: p.safe === 'no', answers: qa, tow: { ...tow, ...(pb?.tow || {}) }, location: { address: lr.address, lat: lr.lat, lng: lr.lng, source: 'voice_link' }, at: new Date().toISOString(),
            ...(pb ? { probe: pb.intakeProbe, priority: pb.priority || null } : {}),
            ...(p.emotion ? { emotion: { emotion: String(p.emotion).slice(0, 30), intensity: Math.max(0, Math.min(3, Number(p.emotion_intensity) || 0)), trend: 'stable', signals: '', handover_reason: null, probes_deferred: [] } } : {}),
            ...(p.paid_consent ? { consent: { items: String(p.paid_consent).slice(0, 200), at: new Date().toISOString() } } : {}) },
        }, { source: 'voice', actor: 'bot:voice' });
        caseId = created.id;
      } catch (e) {
        if (e.code === 'active_case') return { created: false, error: 'active_case', case_id: e.details?.caseId, say_hint: 'They already have an open request for this vehicle — give its status instead (get_case_status).' };
        if (e.code === 'payment_required') return { created: false, error: 'payment_required', amount_rupees: e.details?.amount, say_hint: 'No plan services left: explain the one-time charge gently and offer to connect a colleague to complete payment.' };
        throw e;
      }
    }
    st.caseId = caseId;
    await db.query('UPDATE cases SET language = $2 WHERE id = $1', [caseId, p.language === 'en' ? 'en' : 'hi']);
    await db.query(`UPDATE location_requests SET case_id = $2 WHERE token = $1`, [token, caseId]);
    await journey.promiseEta(caseId); // internal search SLA only — the customer hears the partner's ETA on the status call
    if (p.safe === 'no') await journey.flagSafety(caseId, { reason: 'Customer said they are not at a safe place (call)' });
    else if (pb?.priority) await journey.flagSafety(caseId, { reason: `Playbook ${pb.intakeProbe.safety.map((x) => x.id).join(', ') || pb.priority}: priority` }).catch(() => {});
    journey.logInteraction({ extId: extId(p.conversation_id), caseId, phone: p.caller_id, channel: 'voice' }).catch(() => {});
    return {
      created: true, case_id: caseId, case_id_spoken: digitsEn(caseId.slice(-4)), eta_minutes: null,
      say_hint: `Confirm: request registered, number ending ${digitsEn(caseId.slice(-4))} (say it exactly like that, in English). Say you are confirming the nearest partner now and will call them back ${p.session?.k === 'c' ? 'in the app' : 'on this number'} with the partner's arrival time in a few minutes; updates also come in the chat. Do NOT give an arrival time yet. Close calmly.`,
    };
  },

  async get_case_status(p) {
    let id = p.case_id;
    if (!id) {
      const ctx = await journey.contextForPhone(phoneOf(p));
      if (ctx.openCases.length > 1) return { multiple: true, cases: ctx.openCases.map((c) => ({ case_id: c.caseId, vehicle: `${c.vehicle.makeModel} ${c.vehicle.registration}` })), say_hint: 'Ask which vehicle.' };
      id = ctx.openCases[0]?.caseId || ctx.recentlyClosed[0]?.caseId;
      if (!id) return { found: false, say_hint: 'No open request on this number.' };
    }
    const c = await loadCase(id);
    if (!c) return { found: false };
    const s = journey.caseState(c);
    if (['enroute', 'dispatched', 'assigned'].includes(c.status)) journey.pushToCustomer(id, 'TRACKING_LINK', { trackingUrl: s.trackingUrl }, { evenIfHuman: true }).catch(() => {});
    const hint = c.status === 'searching' ? 'The nearest partner is being confirmed. Do not give a time: say you will call back with the partner\'s arrival time as soon as they confirm.' : s.breachCount ? 'Apologise for the delay first (L-A-S-T), then the fact and the new ETA.' : 'Give the live status and ETA; mention you re-sent the tracking link in the chat.';
    return { found: true, case_id: id, state: s.stateLabel.en, partner: s.partner ? { name: s.partner.name, driver: s.partner.driver } : null, eta_minutes: s.etaMinutes, breaches: s.breachCount, owner: s.owner,
      facts: caseFacts(c), say_hint: `${hint} Use only what is in "facts" — anything else (vehicle type, numbers, names, times) is not known: say it is in the app.` };
  },

  async update_case(p) {
    if (!p.case_id) return { ok: false, say_hint: 'Which request? Call get_case_status first.' };
    const token = p.location_token || callState(p.conversation_id).locationToken;
    if (token) {
      const lr = await journey.getLocationRequest(token);
      if (lr?.lat != null) await cases.changeLocation(p.case_id, null, { line1: lr.address, lat: lr.lat, lng: lr.lng });
    }
    if (p.onsite_contact || p.language) {
      await db.query('UPDATE cases SET onsite_contact = COALESCE($2, onsite_contact), language = COALESCE($3, language), updated_at = now() WHERE id = $1',
        [p.case_id, p.onsite_contact ? normalizeMobile(p.onsite_contact) || String(p.onsite_contact).slice(0, 40) : null, ['en', 'hi'].includes(p.language) ? p.language : null]);
    }
    return { ok: true, say_hint: 'Confirm the change; the partner has been told instantly.' };
  },

  async cancel_case(p) {
    if (!p.case_id) return { ok: false, say_hint: 'Which request? Call get_case_status first.' };
    // Playbook NB-02: reason from the fixed list; "waiting too long" gets one offer to escalate before cancelling.
    const rc = CANCEL_REASONS.find((x) => x.id === p.reason_code) || null;
    const st = callState(p.conversation_id);
    if (rc?.id === 'waiting' && !st.cancelEscalationOffered) {
      st.cancelEscalationOffered = true;
      return { ok: false, offer_escalation: true, say_hint: 'Before cancelling, offer once: "Main abhi supervisor ko de rahi hoon taaki jaldi partner pahunche — kya cancel karne ke bajaye main yeh karun?" If they agree, call escalate (trigger customer_request). If they still want to cancel, call cancel_case again.' };
    }
    if (!p.confirmed) return { ok: false, say_hint: 'Confirm the reason (started itself / own help / waiting too long / charges / other) and that they really want to cancel, then call again with confirmed=true.' };
    try {
      await cases.cancelCase(p.case_id, { by: 'customer', actorId: null, reason: `${rc ? rc.label : 'Other'}${p.reason ? ` — ${String(p.reason).slice(0, 150)}` : ''}` });
      if (rc?.id === 'started') return { ok: true, say_hint: 'Confirm it is cancelled. Since it started by itself, advise a dealer check if any warning light is still on.' };
    } catch (e) {
      return { ok: false, error: e.code, say_hint: e.code === 'too_late' ? 'The partner has already reached them — offer to connect a colleague.' : e.message };
    }
    return { ok: true, say_hint: 'Confirm it is cancelled and the partner has been informed.' };
  },

  async escalate(p) {
    const r = await journey.escalate(p.case_id || callState(p.conversation_id).caseId || null, {
      phone: p.caller_id, trigger: String(p.trigger || 'customer_request'), reason: String(p.reason || '').slice(0, 300), priority: !!p.priority, actor: 'bot:voice', notifyCustomer: false,
    });
    if (p.session?.k === 'c') {
      // Online-only: the colleague takes over in the chat app, with the call summary in front of them.
      if (botConfigured()) await callBot('POST', '/api/notify', { phone: p.session.phone, kind: 'handoff', channel: 'web', reason: `Voice call: ${String(p.reason || p.trigger || 'customer asked for a person').slice(0, 200)}`, priority: !!p.priority }).catch((e) => log.warn(`[voice] chat hand-off failed: ${e.message}`));
      return { ok: true, task_id: r.task?.id, say_hint: 'Say a senior colleague already has all the details and will continue with them right here in the chat (they will see a message in a moment). Then thank them and end the call.' };
    }
    return { ok: true, task_id: r.task?.id, say_hint: 'Say you are connecting a senior colleague who already has all the details, then use transfer_to_number. Stay on the line until they join.' };
  },

  async flag_safety(p) {
    await journey.flagSafety(p.case_id || callState(p.conversation_id).caseId || null, { phone: p.caller_id, reason: String(p.reason || 'Not at a safe place').slice(0, 300) });
    return { ok: true, say_hint: 'Give ONE short safety instruction (hazard lights, move behind the barrier, 112 if anyone is hurt) and continue — a colleague has been alerted in parallel.' };
  },

  /** Status call (arrival_confirm): has the partner actually met the customer? */
  async confirm_arrival(p) {
    const id = p.session?.cs || p.case_id || callState(p.conversation_id).caseId;
    if (!id) return { ok: false, say_hint: 'Ask which request this is about.' };
    const yes = p.arrived === true || String(p.arrived).toLowerCase() === 'true';
    await journey.confirmArrival(id, yes);
    const k = yes ? await loadCase(id) : null;
    const who = [k?.driver?.name, k?.tow_vehicle?.plate ? `vehicle number ${plateEn(k.tow_vehicle.plate)}` : null].filter(Boolean).join(', ');
    return yes
      ? { ok: true, driver: k?.driver?.name || null, partner_vehicle_number: k?.tow_vehicle?.plate ? plateEn(k.tow_vehicle.plate) : null,
        say_hint: who ? `Recorded. In one line: before handing over the vehicle, ask them to match the details in the app (${who}) — use exactly these, nothing else. Then close and end the call.` : 'Recorded. In one line: ask them to match the driver and vehicle details shown in the app before handing over the vehicle (you do not have them — do not say any name or number). Then close and end the call.' }
      : { ok: true, escalated: true, say_hint: 'Apologise once. Say the partner is being asked to call them right now and a senior colleague is checking — updates in the chat. If they are unsafe, give the safety line first. Then end the call.' };
  },

  /** Status call (closure_confirm): is the vehicle fine now? Optional 1–5 rating. */
  async confirm_service(p) {
    const id = p.session?.cs || p.case_id || callState(p.conversation_id).caseId;
    if (!id) return { ok: false, say_hint: 'Ask which request this is about.' };
    const yes = p.resolved === true || String(p.resolved).toLowerCase() === 'true';
    const st = callState(p.conversation_id);
    const before = await db.one('SELECT rating, csat_comment, closure_confirmed FROM cases WHERE id = $1', [id]);
    // Feedback from an earlier call / the chat stands. (Within this call they may still add a comment or correct it.)
    const adds = (Number(p.rating) >= 1 && before?.rating == null) || (p.feedback && !before?.csat_comment);
    if (yes && before && st.feedbackFor !== id && journey.feedbackDone(before) && !adds) {
      return { ok: true, already_recorded: true, say_hint: 'Their feedback for this request is already recorded. Do NOT ask for a rating or feedback. Continue with what they called about, or close in one short line.' };
    }
    const askedBefore = st.feedbackFor === id;
    st.feedbackFor = id;
    await journey.confirmClosure(id, yes);
    const rating = Math.round(Number(p.rating));
    if (rating >= 1 && rating <= 5) {
      const owner = await db.one('SELECT customer_id FROM cases WHERE id = $1', [id]);
      await cases.rateCase(id, owner.customer_id, rating).catch((e) => log.warn(`[voice] rating ${id}: ${e.message}`));
      await journey.recordCsat(id, { rating, comment: p.feedback ? String(p.feedback).slice(0, 500) : null }); // low score → follow-up task
    }
    if (!yes) return { ok: true, escalated: true, say_hint: 'Apologise once. Say a senior colleague has the details and will contact them shortly in the chat. Then end the call.' };
    const low = rating >= 1 && rating <= 3;
    const rated = rating >= 1 && rating <= 5;
    if (!p.feedback && ((!rated && askedBefore) || (low && st.askedWhy))) return { ok: true, rated, low, say_hint: 'Already asked once — do not ask again. Thank them in one line, close and end the call.' };
    if (low && !p.feedback) st.askedWhy = true;
    return { ok: true, rated, low, say_hint: low && !p.feedback ? 'Low rating. Ask once, warmly and briefly, what we could have done better ("Kya kami rahi, ek line mein bata denge?"). Then call confirm_service again with resolved=true, the same rating and their words as feedback. If they don\'t want to say, thank them and close.' : low ? 'Thank them for being honest in one line, say a senior colleague will look into it, then close and end the call.' : rated ? 'Thank them in a few words and close ("Shukriya, dhyan rakhiye."), then end the call.' : 'Ask once for a rating from 1 to 5, then call confirm_service again with resolved=true and the rating. If they skip it, close calmly and end the call.' };
  },

  /** Vendor acceptance call (vendor agent). */
  async vendor_decision(p) {
    const a = await db.one(`SELECT id, case_id, vendor_id, status FROM assignments WHERE id = $1`, [Number(p.session?.aid || p.assignment_id)]);
    if (p.session && a && String(a.vendor_id) !== String(p.session.vid)) return { ok: false, say_hint: 'This offer is no longer open. Say so in one line, thank them, then call end_call.' };
    if (!a || a.status !== 'offered') return { ok: false, say_hint: 'This offer is no longer open (it moved to another partner or timed out). Say so in one line, thank them, then call end_call.' };
    if (p.accept) {
      const eta = Number(p.eta_minutes);
      if (!Number.isFinite(eta) || eta <= 0) return { ok: false, need: 'eta_minutes', say_hint: 'Not recorded yet. Ask how many minutes they need to reach the customer, then call vendor_decision again with eta_minutes.' };
      await cases.acceptCase(a.vendor_id, a.case_id, { etaMin: eta, actor: 'bot:voice' });
      return { ok: true, accepted: true, eta_minutes: Math.round(eta), say_hint: `Recorded as ACCEPTED with ${Math.round(eta)} minutes. In one short sentence: thank them and ask them to enter the driver and vehicle in the Vendor App and dispatch within ${Math.round(config.engine.dispatchMs / 60000)} minutes (the customer's number is visible there now). Then immediately call end_call.` };
    }
    await cases.rejectCase(a.vendor_id, a.case_id, String(p.reason || 'Declined on call').slice(0, 200));
    return { ok: true, accepted: false, say_hint: 'Recorded as DECLINED. Thank them in one short sentence, say goodbye, then immediately call end_call.' };
  },

  /** Partner arrival-check call: their ETA has passed. reached | on_the_way (+ eta_minutes) | cannot_come. */
  async vendor_eta_update(p) {
    const caseId = p.session?.cs || p.case_id;
    const c = caseId ? await db.one('SELECT id, vendor_id, status FROM cases WHERE id = $1', [caseId]) : null;
    if (!c || (p.session && String(c.vendor_id) !== String(p.session.vid))) return { ok: false, say_hint: 'This case is no longer with them. Say so in one line, thank them, then call end_call.' };
    if (!['assigned', 'dispatched', 'enroute'].includes(c.status)) return { ok: true, already: c.status, say_hint: 'The app already shows the case has moved on (arrived / closed). Thank them in one line, then call end_call.' };
    const status = String(p.status || '').toLowerCase();
    const note = (detail) => withOutbox(async (tx, ob) => {
      await ob.event(tx, { caseId: c.id, vendorId: c.vendor_id, type: 'eta.vendor_check', actor: 'bot:voice', detail });
      ob.touchCase(c.id);
    });
    if (status === 'reached') {
      await note('Arrival check: partner says they have reached — asked to tap "Reached" in the app');
      return { ok: true, say_hint: 'Ask them to tap "Reached" in the Vendor App right now, so the customer is told. Thank them in one line, then call end_call.' };
    }
    if (status === 'cannot_come') {
      await note(`Arrival check: partner cannot reach${p.reason ? ` — ${String(p.reason).slice(0, 160)}` : ''}`);
      await journey.partnerCannotCome(c.id);
      return { ok: true, reassigned: true, say_hint: 'Recorded: the case goes to another partner now. Thank them in one line, then call end_call.' };
    }
    const eta = Number(p.eta_minutes);
    if (!Number.isFinite(eta) || eta <= 0) return { ok: false, need: 'eta_minutes', say_hint: 'Ask how many more minutes they need to reach the customer, then call vendor_eta_update again.' };
    if (p.reason) await note(`Arrival check: running late — ${String(p.reason).slice(0, 160)}`);
    const r = await journey.reviseVendorEta(c.id, eta, { actor: `vendor:${c.vendor_id}` });
    return { ok: true, revised_eta_minutes: r?.vendorEtaMin ?? Math.round(eta), say_hint: `Recorded: ${r?.vendorEtaMin ?? Math.round(eta)} more minutes; the customer will be updated. Ask them to keep the Vendor App open so tracking works. Thank them in one line, then call end_call.` };
  },
};

export const TOOL_NAMES = Object.keys(TOOLS);

export async function runTool(name, params) {
  const fn = TOOLS[name];
  if (!fn) return null;
  const p = { ...params, caller_id: normalizeMobile(params?.caller_id || ''), conversation_id: params?.conversation_id || null };
  // Web calls: the caller is whoever the signed session key says — never a number the browser made up.
  const sess = params?.session_key ? readSession(params.session_key) : null;
  if (params?.session_key && !sess) return { ok: false, error: 'session', say_hint: 'The session has expired. Apologise and ask them to start the call again from the app.' };
  if (sess) {
    p.caller_id = sess.phone;
    p.session = sess;
    const st = callState(p.conversation_id, { phone: sess.phone });
    if (sess.k === 'c' && !st.verifiedMobile) Object.assign(st, { verifiedMobile: sess.phone, verifiedAt: Date.now(), web: true }); // logged in with OTP
    if (sess.lt && !st.locationToken) st.locationToken = sess.lt;
    if (sess.k === 'c' && p.conversation_id && !st.logged) {
      st.logged = true;
      journey.logInteraction({ extId: extId(p.conversation_id), phone: sess.phone, channel: 'voice', direction: 'in', meta: { conversationId: p.conversation_id, web: true } }).catch(() => {});
    }
  }
  if ((name === 'vendor_decision' || name === 'vendor_eta_update') && (!sess || sess.k !== 'v') && !V().phoneNumberId) return { ok: false, error: 'session', say_hint: 'Ask them to answer the offer in the Vendor App.' };
  const started = Date.now();
  try {
    const out = await fn(p);
    log.info(`[voice] tool ${name} ${Date.now() - started}ms`);
    return out;
  } catch (e) {
    log.warn(`[voice] tool ${name} failed: ${e.message}`);
    // Never invent data: tell the agent the lookup failed so it says so and offers a callback.
    return { ok: false, error: e.code || 'error', message: e.message, say_hint: 'Something went wrong on our side. Do not guess — apologise, take the details and promise a callback, or connect a colleague.' };
  }
}

/* ------------------------------------------------------------------ *
 * Post-call webhook
 * ------------------------------------------------------------------ */
/** ElevenLabs-Signature: t=<unix>,v0=<hex HMAC-SHA256(secret, `${t}.${rawBody}`)>, 30 min tolerance (as in their SDK). */
export function verifySignature(header, rawBody, secret = V().webhookSecret, toleranceSec = 1800) {
  if (!secret || !header || !rawBody) return false;
  const parts = Object.fromEntries(String(header).split(',').map((kv) => kv.trim().split('=')).filter((x) => x.length === 2));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const want = crypto.createHmac('sha256', secret).update(`${t}.${rawBody.toString('utf8')}`).digest('hex');
  const got = String(parts.v0 || '');
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const GOODBYE = /\b(bye|thank(s| you)|dhanyavaad|dhanyavad|shukriya|theek hai bas|ok bye|chalo|धन्यवाद|शुक्रिया|बाय)\b/i;
const BOT_Q = /\b(robot|bot|machine|computer|recorded voice|real person|insaan|insan|asli|ai ho|are you (an )?ai)\b/i;
const ANGRY = /\b(worst|useless|bakwas|bekaar|complaint|cheat|fraud|pagal|ghatiya|bewakoof)\b/i;
const DISTRESS = /\b(accident|injur|hurt|blood|khoon|chot|scared|darr|help me|bachao)\b/i;

/**
 * Which case a call belongs to when nothing was registered on it: the partner's offer, or the customer asking about
 * their open request. (Kept apart from drop recovery, which only looks at cases handled during the call.)
 */
async function caseOfCall({ sess, phone, openCaseId }) {
  if (sess?.aid) return (await db.one('SELECT case_id FROM assignments WHERE id = $1', [Number(sess.aid)]))?.case_id || null;
  // open_case_id comes back through the browser: only accepted for a case of this caller.
  if (openCaseId && phone) return (await db.one('SELECT c.id FROM cases c JOIN customers cu ON cu.id = c.customer_id WHERE c.id = $1 AND (cu.mobile = $2 OR c.whatsapp = $2)', [String(openCaseId), phone]))?.id || null;
  return null;
}

export async function onPostCall(evt) {
  const type = evt?.type;
  const d = evt?.data || {};
  if (type === 'call_initiation_failure') {
    log.warn(`[voice] outbound call failed (${d.failure_reason || 'unknown'}) conv ${d.conversation_id}`);
    await journey.logInteraction({ extId: extId(d.conversation_id), phone: normalizeMobile(d.metadata?.body?.to_number || d.metadata?.body?.To || ''), channel: 'voice', direction: 'out', endedAt: new Date().toISOString(), meta: { failure: d.failure_reason || 'unknown' } });
    return { ok: true };
  }
  if (type !== 'post_call_transcription') return { ok: true, ignored: type || null };

  const dyn = d.conversation_initiation_client_data?.dynamic_variables || {};
  const st = calls.get(d.conversation_id) || {};
  const sess = readSession(dyn.session_key);
  const web = !!sess;
  const phone = normalizeMobile(sess?.phone || dyn.system__caller_id || st.phone || '');
  const purpose = dyn.call_purpose || 'inbound';
  const transcript = (d.transcript || []).filter((x) => x.message).map((x) => `${x.role === 'agent' ? 'Agent' : 'Customer'} [${x.time_in_call_secs ?? '-'}s]: ${x.message}`).join('\n');
  const userText = (d.transcript || []).filter((x) => x.role === 'user').map((x) => x.message || '').join(' ');
  const lastUser = [...(d.transcript || [])].reverse().find((x) => x.role === 'user')?.message || '';
  const toolsUsed = new Set((d.transcript || []).flatMap((x) => (x.tool_calls || []).map((tc) => tc.tool_name || tc.name)).filter(Boolean));
  const row = await db.one('SELECT case_id FROM interactions WHERE ext_id = $1', [extId(d.conversation_id)]);
  const caseId = st.caseId || row?.case_id || sess?.cs || null;
  const aboutCase = caseId || (await caseOfCall({ sess, phone, openCaseId: dyn.open_case_id }));
  const duration = d.metadata?.call_duration_secs ?? null;
  const term = String(d.metadata?.termination_reason || '');
  const agentEnded = /end_call|agent|transfer/i.test(term) || toolsUsed.has('end_call') || toolsUsed.has('transfer_to_number') || toolsUsed.has('escalate');
  const vendorCall = ['vendor_offer', 'eta_check'].includes(purpose) || sess?.k === 'v';
  const statusCall = ['status_update', 'eta_revised', 'on_the_way', 'arrival_confirm', 'drop_reached', 'closure_confirm'].includes(purpose); // the update was in the first sentence + the chat
  const dropped = !vendorCall && !statusCall && !caseId && !agentEnded && !GOODBYE.test(lastUser) && (duration ?? 0) >= 5 && purpose !== 'drop_callback';
  const abusive = isAbusive(userText);
  const sentiment = DISTRESS.test(userText) ? 'distressed' : abusive || ANGRY.test(userText) ? 'angry' : 'calm';
  // Quality check + what can be learned. Never lets a problem here lose the call record itself.
  const review = await reviewCall({
    ref: extId(d.conversation_id), agent: vendorCall ? 'vendor' : 'customer', purpose, statusCall, transcript: d.transcript || [], vars: dyn, analysis: d.analysis || {}, abusive,
  }).catch((e) => (log.warn(`[voice] call review failed: ${e.message}`), null));

  await journey.logInteraction({
    extId: extId(d.conversation_id), caseId: aboutCase, phone, channel: 'voice', direction: ['drop_callback', 'vendor_offer', 'update', 'status_update', 'eta_revised', 'on_the_way', 'arrival_confirm', 'drop_reached', 'closure_confirm', 'eta_check'].includes(purpose) ? 'out' : 'in',
    startedAt: d.metadata?.start_time_unix_secs ? new Date(d.metadata.start_time_unix_secs * 1000).toISOString() : null,
    endedAt: new Date().toISOString(), durationSec: duration, transcript, summary: d.analysis?.transcript_summary || null, sentiment,
    intent: purpose, dropFlag: dropped,
    meta: { conversationId: d.conversation_id, web, terminationReason: term || null, callSuccessful: d.analysis?.call_successful ?? null, botDetected: BOT_Q.test(userText), tools: [...toolsUsed], ...(review ? { review } : {}) },
  });
  calls.delete(d.conversation_id);
  if (dropped && isIndianMobile(phone)) await recoverDrop(phone, { web });
  return { ok: true, dropped };
}

/* ------------------------------------------------------------------ *
 * Drop recovery + outbound calls
 * ------------------------------------------------------------------ */
const recentCallbacks = new Map(); // phone → ts (one callback per 30 min)

async function recoverDrop(phone, { web = false } = {}) {
  if (botConfigured()) {
    const ctx = await journey.contextForPhone(phone).catch(() => null);
    await callBot('POST', '/api/notify', { phone, kind: 'call_dropped', caseId: ctx?.openCases?.[0]?.caseId || null, ...(web ? { channel: 'web' } : {}) })
      .catch((e) => log.warn(`[voice] drop message failed: ${e.message}`));
  }
  if (web) return; // online-only: the chat message carries a "call again" prompt; no phone callback
  const last = recentCallbacks.get(phone) || 0;
  if (!outboundReady() || Date.now() - last < 30 * 60_000) return;
  recentCallbacks.set(phone, Date.now());
  setTimeout(() => {
    initiationFor(phone, { purpose: 'drop_callback' })
      .then((init) => outboundCall({ agentId: V().agentId, to: phone, dynamicVariables: init.dynamic_variables, firstMessage: init.conversation_config_override.agent.first_message }))
      .catch((e) => log.warn(`[voice] drop callback failed: ${e.message}`));
  }, V().callbackDelaySec * 1000).unref?.();
}

export const outboundReady = () => !!(V().apiKey && V().agentId && V().phoneNumberId);

export async function outboundCall({ agentId, to, dynamicVariables = {}, firstMessage = null }) {
  const m = normalizeMobile(to);
  const path = V().telephony === 'sip' ? '/v1/convai/sip-trunk/outbound-call' : '/v1/convai/twilio/outbound-call';
  const res = await fetch(`${V().apiBase}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'xi-api-key': V().apiKey },
    body: JSON.stringify({
      agent_id: agentId, agent_phone_number_id: V().phoneNumberId, to_number: `+91${m}`,
      conversation_initiation_client_data: { dynamic_variables: dynamicVariables, ...(firstMessage ? { conversation_config_override: { agent: { first_message: firstMessage } } } : {}) },
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(`ElevenLabs outbound ${res.status}: ${data.message || data.detail?.message || JSON.stringify(data).slice(0, 200)}`);
  log.info(`[voice] outbound call to ${mask(m)} · conv ${data.conversation_id || '-'}`);
  if (data.conversation_id) callState(data.conversation_id, { phone: m });
  return data;
}

/** Vendor bot: on every offer, ring the partner (Vendor App push goes out at the same time). */
let wired = false;
export function wireVoice() {
  if (wired) return;
  wired = true;
  on('vendor.offered', async (e) => {
    if (!V().vendorAgentId || !V().apiKey || !V().phoneNumberId || !e.caseId) return;
    const off = await db.one(`SELECT vendor_id FROM assignments WHERE case_id = $1 AND status = 'offered' ORDER BY id DESC LIMIT 1`, [e.caseId]);
    const a = off && (await db.one(VENDOR_CASE_SQL(`a.status = 'offered'`), [e.caseId, String(off.vendor_id)]));
    if (!a || !isIndianMobile(normalizeMobile(a.mobile))) return;
    a.case_id = e.caseId;
    const secs = Math.max(0, Math.round((new Date(a.accept_deadline).getTime() - Date.now()) / 1000));
    const brief = offerBrief(a);
    const first = offerFirstMessage(a);
    await outboundCall({
      agentId: V().vendorAgentId, to: a.mobile, firstMessage: first,
      dynamicVariables: {
        call_purpose: 'vendor_offer', persona_name: V().personaName, partner_name: a.org, case_id: e.caseId, assignment_id: String(a.id),
        service: ISSUES[a.issue]?.t || a.issue, vehicle: `${a.make} ${a.model}`, area: placeOf(a.incident), distance_km: String(a.distance_km ?? ''),
        accept_window_secs: config.engine.acceptTimer ? String(secs) : '', channel: 'phone', session_key: '', problem: brief.problem, case_details: brief.details,
        eta_info: '', first_message: first, learned_scenarios: await learnedFor('vendor'),
      },
    }).catch((err) => log.warn(`[voice] vendor offer call failed: ${err.message}`));
  });

  // Step 3 — partner gave / revised their ETA → call the customer with it (+ buffer).
  on('eta.vendor_set', (e) => e.caseId && callCustomerWithEta(e.caseId, e.data?.reason === 'revised' ? 'eta_revised' : 'status_update').catch((err) => log.warn(`[voice] status call ${e.caseId} failed: ${err.message}`)));
  // Partner's ETA passed without "Reached" → arrival-check call to the partner.
  on('eta.vendor_missed', (e) => e.caseId && !e.data?.human && callVendorEtaCheck(e.caseId).catch((err) => log.warn(`[voice] arrival check ${e.caseId} failed: ${err.message}`)));
  // Closing call declined / missed → the one feedback question goes to the chat.
  rings.onUnanswered((r) => r.purpose === 'closure_confirm' && askClosureInChat(r.caseId).catch((err) => log.warn(`[voice] closure question ${r.caseId} failed: ${err.message}`)));
  // Stop calls that are out of date (never the arrival / closure confirmation that the new status itself starts).
  on('vendor.arrived', (e) => e.caseId && rings.cancelRings(e.caseId, { except: ['arrival_confirm', 'closure_confirm'] }).catch(() => {}));
  on('case.closed', (e) => e.caseId && rings.cancelRings(e.caseId, { except: ['closure_confirm', 'drop_reached'] }).catch(() => {}));
  on('case.reassigned', (e) => e.caseId && rings.cancelRings(e.caseId).catch(() => {}));
}

/** Outbound status call to the customer: telephony when a number is set up, else an in-app ring in the chat app. */
export const callCustomerWithEta = (caseId, purpose) => callCustomer(caseId, purpose);

/** Should this case get status calls? STATUS_CALLS=voice (default): only cases booked on a voice call. */
const wantsCalls = (c) => config.journey.statusCalls === 'all' || (config.journey.statusCalls === 'voice' && c.source === 'voice');

export async function callCustomer(caseId, purpose, { once = false } = {}) {
  // Calls go to whoever booked (the contact number) when that's an account; else the policy holder.
  const c = await db.one(
    `SELECT c.id, c.customer_id, c.owner, c.status, c.source, c.promised_eta_min, c.promised_by,
            COALESCE(ca.id, c.customer_id) AS ring_to, COALESCE(ca.mobile, cu.mobile) AS mobile
       FROM cases c JOIN customers cu ON cu.id = c.customer_id LEFT JOIN customers ca ON ca.mobile = c.whatsapp
      WHERE c.id = $1`,
    [caseId],
  );
  // Status calls are information for the customer, so they continue after a human takes the case; only the bot's
  // own automation (revised ETA) stops then.
  if (!c || (purpose === 'eta_revised' && c.owner !== 'bot') || !(UPDATE_STATES[purpose] || []).includes(c.status)) return null;
  if (purpose === 'eta_revised') {
    // Chat copy of the revised ETA (the accepted ETA already goes out with "partner assigned").
    const left = c.promised_by ? Math.max(1, Math.round((new Date(c.promised_by).getTime() - Date.now()) / 60000)) : c.promised_eta_min;
    journey.pushToCustomer(caseId, 'ETA_BREACH', { etaMinutes: left, reassigned: false }).catch(() => {});
  }
  if (!wantsCalls(c)) return null; // chat-booked: the chat message is the update
  const upd = await customerUpdate(caseId, purpose);
  if (!upd) return null;
  if (once && (await db.one(`SELECT 1 AS x FROM voice_rings WHERE case_id = $1 AND audience = 'customer' AND purpose = $2 LIMIT 1`, [caseId, purpose]))) return null;
  if (outboundReady()) {
    // Telephony: remember the call in voice_rings too, so a status is called once.
    await db.query(`INSERT INTO voice_rings (case_id, audience, recipient, purpose, status, expires_at) VALUES ($1, 'customer', $2, $3, 'answered', now())`, [caseId, String(c.ring_to), purpose]);
    const phone = normalizeMobile(c.mobile);
    const init = await initiationFor(phone, { purpose });
    return outboundCall({ agentId: V().agentId, to: phone, dynamicVariables: { ...init.dynamic_variables, call_purpose: purpose, first_message: upd.first, language: upd.lang, case_facts: upd.facts }, firstMessage: upd.first });
  }
  if (!webCallsReady('customer')) return null;
  return rings.ring({ caseId, audience: 'customer', recipient: c.ring_to, purpose, once, data: { etaMin: upd.etaMin, partner: upd.partner } });
}

/**
 * Will the closing call ask about this finished job? Then the chat doesn't. In-app calls only: there we know when a
 * call wasn't taken and can ask in the chat instead.
 */
export const closureByCall = (c) => wantsCalls(c) && webCallsReady('customer') && !outboundReady();

async function askClosureInChat(caseId) {
  const c = await loadCase(caseId);
  if (c?.status === 'completed' && !journey.feedbackDone(c)) await journey.pushToCustomer(caseId, 'COMPLETED', {}, { evenIfHuman: true });
}

/** After every case broadcast: one call per status for call-booked cases (dispatched → on the way, reached, done). */
const STATUS_PURPOSE = { dispatched: 'on_the_way', reached: 'arrival_confirm', atdrop: 'drop_reached', completed: 'closure_confirm' };
export async function syncCaseToVoice(c) {
  const purpose = c && STATUS_PURPOSE[c.status];
  if (!purpose || !wantsCalls(c)) return;
  await callCustomer(c.id, purpose, { once: true }).catch((e) => log.warn(`[voice] ${purpose} call ${c.id} failed: ${e.message}`));
}

/** Arrival check: telephony when set up, else the Vendor App rings (longer — the partner is likely driving). */
export async function callVendorEtaCheck(caseId) {
  const c = await db.one(`SELECT c.id, c.vendor_id, c.status, c.vendor_eta_min, vd.mobile FROM cases c JOIN vendors vd ON vd.id = c.vendor_id WHERE c.id = $1`, [caseId]);
  if (!c || !['assigned', 'dispatched', 'enroute'].includes(c.status)) return null;
  await withOutbox(async (tx, ob) => {
    await ob.notify(tx, { audience: 'vendor', recipient: c.vendor_id, caseId, kind: 'warn', title: 'Arrival check', body: `Your ETA of ${c.vendor_eta_min ?? '?'} min for ${caseId} has passed. Across Assist is calling — tell us your new ETA.` });
  }).catch(() => {});
  if (outboundReady() && V().vendorAgentId) {
    const vars = await etaCheckVars(caseId, c.vendor_id, { channel: 'phone' });
    return vars ? outboundCall({ agentId: V().vendorAgentId, to: c.mobile, dynamicVariables: vars, firstMessage: vars.first_message }) : null;
  }
  if (!webCallsReady('vendor')) return null;
  return rings.ring({ caseId, audience: 'vendor', recipient: c.vendor_id, purpose: 'eta_check', data: { vendorEtaMin: c.vendor_eta_min }, ttlSec: 120 });
}
