/**
 * Playbook probing on the server: every channel (WhatsApp / chat bot, voice agent, CRM) sends the answers it collected
 * and the API replays them through the same engine (@rsa/shared/playbook) against the vehicle on record. The result
 * decides what is booked — never the channel's own guess — and is stored on the case as intake.probe (question log
 * with Q-IDs and answer IDs, outcome, confidence, service, dispatch class, safety rules).
 */
import { diagnose, probeRecord, classifyComplaint, detectSafety, matchAnswer, safetyRule } from '@rsa/shared/playbook';
import { ISSUES } from '@rsa/shared';
import { db } from '../db/index.js';
import { HttpError } from '../lib/errors.js';

/** Vehicle row (+ its plan) → the engine's vehicle. */
export async function engineVehicle(vehicleId) {
  const v = await db.one(
    `SELECT v.*, p.policy_class FROM vehicles v LEFT JOIN plans p ON p.id = v.current_plan_id WHERE v.id = $1`,
    [vehicleId],
  );
  if (!v) return null;
  return { row: v, engine: { kind: v.kind, type: v.type, make: v.make, model: v.model, fuel: v.fuel, transmission: v.transmission, drivetrain: v.drivetrain, usage: v.usage, commercial: v.usage ? v.usage === 'commercial' : undefined } };
}

const cleanAnswers = (list) => (Array.isArray(list) ? list : [])
  .filter((x) => x && typeof x.q === 'string' && typeof x.a === 'string')
  .slice(0, 80)
  .map((x) => ({ q: x.q.slice(0, 20), a: x.a.slice(0, 24), ...(x.text ? { text: String(x.text).slice(0, 500) } : {}), ...(x.at ? { at: String(x.at).slice(0, 40) } : {}) }));

/** Next step for a channel that is mid-conversation (voice tool `diagnose`, bot API). */
export async function nextStep({ vehicleId = null, vehicle = null, answers = [], complaint = null, text = '', location = false }) {
  const ev = vehicleId ? (await engineVehicle(vehicleId))?.engine : vehicle || {};
  const raise = detectSafety(text).filter((id) => ['SAF-17', 'SAF-18'].includes(id));
  const c = complaint && /^C\d\d$/.test(complaint) ? complaint : text ? classifyComplaint(text)?.id : null;
  return diagnose({ vehicle: ev, answers: cleanAnswers(answers), ctx: { location, complaint: c, raise } });
}

/**
 * Turns a channel's probe into createCase() fields.
 * @returns {{ issue, hold, intakeProbe, tow, priority, result }}  throws 400 when the outcome needs no dispatch
 */
export async function bookingFromProbe(vehicleId, probe, { channel }) {
  const ev = await engineVehicle(vehicleId);
  const answers = cleanAnswers(probe?.answers);
  const result = diagnose({ vehicle: ev.engine, answers, ctx: { location: true, complaint: probe?.complaint || null, raise: (probe?.raise || []).filter((x) => /^SAF-1[78]$/.test(x)) } });
  if (result.type !== 'outcome') throw new HttpError(400, 'probe_incomplete', `Probing is not finished: next is ${result.id} (${result.text || ''}).`, { next: result.id, step: result });
  const b = result.booking;
  // Commercial use (passengers, fleet driver, taxi) on a private policy is an exclusion: never refuse — a colleague
  // confirms a paid service with the rate card before anyone is sent.
  const commercialUse = result.flags.some((f) => f === 'CVM-01' || f === 'CVM-04') || ev.row.usage === 'commercial';
  const excluded = commercialUse && (ev.row.policy_class || 'private') === 'private' && result.profile.cat === '4W' && ev.row.current_plan_id;
  if (!b.dispatch && !b.hold && b.kind !== 'scheduled') throw new HttpError(400, 'no_dispatch', `No dispatch for this outcome (${result.outcome.id} · ${b.kind}).`, { outcome: result.outcome, booking: b });
  const record = probeRecord(result, { channel, answers });
  const unattended = b.kind === 'scheduled'; // O-SCHED (nobody at the vehicle / later) and O-TRANSFER: a colleague books the time
  return {
    result,
    issue: b.issue && ISSUES[b.issue] ? b.issue : 'other',
    hold: unattended ? 'scheduled' : b.hold ? (b.dispatchClass === 'D9' ? 'emergency' : 'tech_desk') : excluded ? 'coverage_check' : null,
    tow: b.tow || null,
    priority: result.priority,
    intakeProbe: { ...record, ...(excluded ? { exclusion: 'Commercial use on a private policy — confirm paid service (rate card) with the customer before dispatch' } : {}) },
  };
}

/** One line per safety rule, for agents and the voice prompt. */
export const safetyLines = (ids) => ids.map((id) => safetyRule(id)).filter(Boolean).map((r) => `${r.id} ${r.trigger}: ${r.say}`);
export { matchAnswer, classifyComplaint, detectSafety };
