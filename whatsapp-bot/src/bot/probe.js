// Playbook probing in the chat: the Across Assist RSA Playbook (Bot) engine (@rsa/shared/playbook) decides every
// question, safety instruction and the service. The API replays the same answers when the case is created, so the
// chat never books something the playbook would not.
import { diagnose, matchAnswer, classifyComplaint, detectSafety } from '@rsa/shared/playbook';
import { save } from '../lib/store.js';
import { setStage } from './sessions.js';
import * as wa from '../channels/whatsapp.js';
import * as ai from '../ai/index.js';
import { HI } from '../data/playbook-hi.js';
import { vehicleClassOf } from '../data/catalogue.js';

/** Chat category (what the AI recognised) → playbook complaint, when the customer's words do not classify by themselves. */
const CAT_COMPLAINT = { BATTERY: 'C04', FLAT_TYRE: 'C03', ACCIDENT: 'C14', FUEL: 'C09', KEY_LOCKOUT: 'C10' };
/** Playbook booking issue → the bot's service code (the API maps it back; the probe decides anyway). */
export const BOT_CODE = { battery: 'BATTERY', tyre: 'FLAT_TYRE', breakdown: 'BREAKDOWN', accident: 'ACCIDENT', fuel: 'FUEL', key: 'KEY_LOCKOUT', repair: 'REPAIR', other: 'OTHER_MECHANICAL' };
/** Most common complaints, for the list when the customer's words did not say what the problem is. */
const TOP_COMPLAINTS = ['C01', 'C02', 'C03', 'C04', 'C09', 'C10', 'C14', 'C06', 'C12'];

export const probeOf = (s) => (s.draft.probe ||= { answers: [], said: [], misses: 0, raise: [], complaint: null, awaitFree: null });

export function engineVehicle(v = {}) {
  // The CRM sends cls/kind; the model name decides only when it did not (a scooter is never asked about a stepney).
  return { cls: v.cls || vehicleClassOf(v), kind: v.kind, makeModel: v.makeModel, model: v.makeModel, fuel: v.fuel, transmission: v.transmission, drivetrain: v.drivetrain };
}

export function complaintOf(s) {
  const pr = probeOf(s);
  return pr.complaint || classifyComplaint(s.draft.problemText || '')?.id || classifyComplaint(s.draft.summary || '')?.id || CAT_COMPLAINT[s.draft.categoryCode] || null;
}

export function probeStep(s, vehicle) {
  const pr = probeOf(s);
  return diagnose({ vehicle: engineVehicle(vehicle), answers: pr.answers, ctx: { location: !!s.draft.location, complaint: complaintOf(s), raise: pr.raise } });
}

/** Playbook text is English; Hindi chats get it translated (Claude, cached), English when offline. */
export async function inLang(s, texts) {
  if (s.lang !== 'hi') return texts;
  const r = await ai.translate({ texts, lang: 'hi' }).catch(() => null);
  const out = r?.texts?.length === texts.length ? r.texts : texts;
  // Offline: the opening questions and safety lines have reviewed Hindi wording.
  return out.map((t, i) => (out[i] === texts[i] ? HI[texts[i]] || t : t));
}

/** Safety instructions raised since the last message, each said once (SAF-09 highway, SAF-16 alone at night, …). */
export async function sayNewSafety(s, step) {
  const pr = probeOf(s);
  // The empathy line already gave the highway advice (hazard lights, behind the barrier): never repeat it.
  if ((s.draft.concerns || []).some((c) => /highway|barrier|बैरियर/i.test(String(c))) && !pr.said.includes('SAF-09')) pr.said.push('SAF-09');
  const fresh = (step.safety || []).filter((r) => !pr.said.includes(r.id));
  if (!fresh.length) return [];
  pr.said.push(...fresh.map((r) => r.id));
  save();
  const lines = await inLang(s, fresh.map((r) => r.say));
  await wa.sendText(s.phone, lines.map((l) => `⚠️ ${l}`).join('\n\n'));
  return fresh;
}

const clipTitle = (t, n) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);

/** One playbook question as buttons (≤3) or a list (≤10 rows; longer lists can also be typed by number). */
export async function askProbe(s, step, prefix = '') {
  const pr = probeOf(s);
  s.pendingProbe = { id: step.id, type: step.type };
  setStage(s, 'await_probe');
  save();
  let options = step.options;
  if (step.id === 'U-09') {
    // Free text first ("what is the problem?"), with the common complaints as a list.
    options = [...TOP_COMPLAINTS.map((c) => step.options.find((o) => o.complaint === c)).filter(Boolean), step.options.find((o) => o.freeText)];
  }
  const [q, ...titles] = await inLang(s, [step.text, ...options.map((o) => o.text)]);
  const special = options.filter((o) => /^(not sure|something else)/i.test(o.text));
  const shown = options.length <= 10 ? options : [...options.filter((o) => !special.includes(o)).slice(0, 10 - special.length), ...special];
  const numbered = options.length > 10 ? `\n\n${options.map((o, i) => `${i + 1}. ${titles[i]}`).join('\n')}` : '';
  const body = `${prefix ? `${prefix} ` : ''}${q}${numbered}`;
  const rows = shown.map((o) => {
    const t = titles[options.indexOf(o)];
    return { id: `PB:${step.id}:${o.id}`, title: clipTitle(t, 24), description: t.length > 24 ? clipTitle(t, 72) : '' };
  });
  pr.lastAsked = step.id;
  save();
  if (rows.length <= 3 && rows.every((r) => r.title.length <= 20 && !r.description)) return wa.sendButtons(s.phone, body, rows.map(({ id, title }) => ({ id, title })));
  return wa.sendList(s.phone, body, s.lang === 'hi' ? 'चुनें' : 'Choose', rows);
}

/** Records an answer to the pending step. Returns false when it cannot be matched. */
export function recordAnswer(s, step, answerId, text = '') {
  const pr = probeOf(s);
  const opt = step.options.find((o) => o.id === answerId);
  if (!opt) return false;
  if (opt.freeText && !text) {
    pr.awaitFree = { q: step.id, a: opt.id };
    save();
    return 'need_text';
  }
  if (step.id === 'U-09' && opt.complaint) pr.complaint = opt.complaint;
  pr.answers = pr.answers.filter((x) => x.q !== step.id);
  pr.answers.push({ q: step.id, a: opt.id, ...(text ? { text: text.slice(0, 300) } : {}), at: new Date().toISOString() });
  pr.awaitFree = null;
  pr.misses = 0;
  s.pendingProbe = null;
  save();
  return true;
}

/** Typed reply → option of the pending step (rules first, then what the AI picked). */
export function matchTyped(step, text, aiPick) {
  if (aiPick && step.options.some((o) => o.id === aiPick)) return aiPick;
  if (step.id === 'U-09') {
    const c = classifyComplaint(text);
    if (c) return step.options.find((o) => o.complaint === c.id)?.id || null;
  }
  return matchAnswer(step, text);
}

/** Free-text safety the trees do not ask about: SAF-17 aggression / police, SAF-18 medical, self-harm. */
export function raiseFromText(s, text) {
  const ids = detectSafety(text);
  const pr = probeOf(s);
  const add = ids.filter((x) => (x === 'SAF-17' || x === 'SAF-18') && !pr.raise.includes(x));
  if (add.length) { pr.raise.push(...add); save(); }
  return ids;
}

/** Answers as the CRM shows them: question → answer, in order, without the automatic router steps. */
export function answersForCrm(step) {
  return Object.fromEntries(
    step.path.filter((x) => x.a && x.auto !== 'router' && x.auto !== 'hidden').map((x) => [x.q, { question: `${x.q} ${x.qText || ''}`.trim(), answer: `${x.aText || x.a}${x.text ? ` — “${x.text}”` : ''}` }]),
  );
}

/** Emotion fields saved on every turn (playbook): emotion, intensity 0–3, signals, trend. */
const SENTIMENT = { calm: ['calm', 0], worried: ['anxious', 1], angry: ['angry', 2], distressed: ['distressed', 3] };
export function trackEmotion(s, u, text) {
  const [emotion, base] = SENTIMENT[u.sentiment] || ['calm', 0];
  let intensity = base;
  if (/[A-Z]{5,}/.test(text) || /[!?]{3,}/.test(text)) intensity = Math.max(intensity, 2);
  const prev = s.draft.emotion?.intensity ?? 0;
  s.draft.emotion = {
    emotion: u.emotion || emotion, intensity: u.intensity ?? intensity,
    signals: [u.sentiment, /[A-Z]{5,}/.test(text) ? 'capitals' : null, /[!?]{3,}/.test(text) ? 'repeated !?' : null].filter(Boolean).join(', '),
    trend: (u.intensity ?? intensity) > prev ? 'worsening' : (u.intensity ?? intensity) < prev ? 'improving' : 'stable',
    handover_reason: s.draft.emotion?.handover_reason || null,
    probes_deferred: [],
  };
  save();
  return s.draft.emotion;
}

/** "Highway pe puncture" already answers U-02 (where is the vehicle): never ask what they just said. */
export function prefillFromText(s, text) {
  const pr = probeOf(s);
  if (pr.answers.some((x) => x.q === 'U-02')) return;
  const ids = detectSafety(text);
  const a = ids.includes('SAF-10') ? 'U-02-A4' : ids.includes('SAF-09') ? 'U-02-A3' : ids.includes('SAF-13') && /flood|paani|पानी|water/i.test(text) ? 'U-02-A5' : ids.includes('SAF-16') && /night|raat|रात/i.test(text) ? 'U-02-A6' : null;
  if (a) { pr.answers.push({ q: 'U-02', a, text: text.slice(0, 200), at: new Date().toISOString() }); save(); }
}
