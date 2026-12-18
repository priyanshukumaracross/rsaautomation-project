/**
 * Call recordings in the CRM. ElevenLabs records and keeps the audio; we keep the call row (interactions) with its
 * case, and fetch the audio on demand with our API key. The browser never sees the key or an ElevenLabs address.
 */
import { db } from '../db/index.js';
import { config } from '../config.js';
import { HttpError, notFound } from '../lib/errors.js';

const PARTNER_CALLS = ['vendor_offer', 'eta_check'];
const PAGE = 20;

// A partner's call carries the partner's number; a customer's call the customer's.
const CALL_SQL = `SELECT i.id, i.case_id, i.intent, i.direction, i.started_at, i.duration_sec, i.summary, i.sentiment, i.drop_flag, i.transcript, i.ext_id,
         i.meta->'review'->'flags' AS flags, i.phone, trim(concat(cu.first_name, ' ', cu.last_name)) AS customer_name,
         (SELECT v.org FROM vendors v WHERE right(regexp_replace(v.mobile, '\\D', '', 'g'), 10) = i.phone LIMIT 1) AS partner_name
    FROM interactions i LEFT JOIN customers cu ON cu.id = i.customer_id`;
const IS_CALL = `i.channel = 'voice' AND i.ended_at IS NOT NULL AND i.ext_id LIKE 'el:%' AND COALESCE(i.duration_sec, 0) > 0`;

const callView = (r) => {
  const partner = PARTNER_CALLS.includes(r.intent);
  return {
    id: r.id, caseId: r.case_id, purpose: r.intent, direction: r.direction, with: partner ? 'partner' : 'customer',
    name: (partner ? r.partner_name : r.customer_name) || null, phone: r.phone, at: r.started_at, durationSec: r.duration_sec,
    summary: r.summary, sentiment: r.sentiment, dropped: r.drop_flag, transcript: r.transcript, flags: r.flags || [],
  };
};

/** Every recorded call of one case, oldest first. */
export async function callsOfCase(caseId) {
  return (await db.many(`${CALL_SQL} WHERE ${IS_CALL} AND i.case_id = $1 ORDER BY i.started_at`, [caseId])).map(callView);
}

/** Cases that have recorded calls (latest call first), each with its calls; or the calls that belong to no case. */
export async function recordings({ q = '', page = 0, unlinked = false } = {}) {
  if (unlinked) {
    const rows = await db.many(`${CALL_SQL} WHERE ${IS_CALL} AND i.case_id IS NULL ORDER BY i.started_at DESC LIMIT ${PAGE + 1} OFFSET $1`, [page * PAGE]);
    return { cases: [], calls: rows.slice(0, PAGE).map(callView), more: rows.length > PAGE };
  }
  const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const plain = q ? `%${q.replace(/[^a-z0-9]/gi, '')}%` : null; // "HR 26 AB 1234" finds HR26AB1234
  const cases = await db.many(
    `SELECT c.id, c.status, c.service, trim(concat(cu.first_name, ' ', cu.last_name)) AS customer, cu.mobile, v.make, v.model, v.reg, vd.org, l.last_at
       FROM (SELECT i.case_id, max(i.started_at) AS last_at FROM interactions i WHERE ${IS_CALL} AND i.case_id IS NOT NULL GROUP BY i.case_id) l
       JOIN cases c ON c.id = l.case_id JOIN customers cu ON cu.id = c.customer_id JOIN vehicles v ON v.id = c.vehicle_id LEFT JOIN vendors vd ON vd.id = c.vendor_id
      WHERE $1::text IS NULL OR c.id ILIKE $1 OR concat(cu.first_name, ' ', cu.last_name) ILIKE $1 OR vd.org ILIKE $1
         OR ($2::text <> '%%' AND (cu.mobile LIKE $2 OR regexp_replace(v.reg, '[^A-Za-z0-9]', '', 'g') ILIKE $2))
      ORDER BY l.last_at DESC LIMIT ${PAGE + 1} OFFSET $3`,
    [like, plain, page * PAGE],
  );
  const shown = cases.slice(0, PAGE);
  const calls = shown.length ? (await db.many(`${CALL_SQL} WHERE ${IS_CALL} AND i.case_id = ANY($1::text[]) ORDER BY i.started_at`, [shown.map((c) => c.id)])).map(callView) : [];
  return {
    cases: shown.map((c) => ({
      id: c.id, status: c.status, service: c.service, customer: c.customer, mobile: c.mobile, vehicle: `${c.make} ${c.model}`, reg: c.reg, partner: c.org, lastAt: c.last_at,
      calls: calls.filter((x) => x.caseId === c.id),
    })),
    calls: [], more: cases.length > PAGE,
  };
}

/** The audio of one call, as the provider's streaming response. */
export async function recordingAudio(id) {
  const r = await db.one(`SELECT ext_id FROM interactions WHERE id = $1 AND channel = 'voice'`, [id]);
  const conv = String(r?.ext_id || '').match(/^el:([\w-]+)$/)?.[1];
  if (!conv) throw notFound('There is no recording for this call.');
  if (!config.voice.apiKey) throw new HttpError(503, 'voice_not_configured', 'Recordings need ELEVENLABS_API_KEY on the API.');
  // The limit is for the provider to start answering; a long recording may take longer to stream.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 30_000);
  let res;
  try {
    res = await fetch(`${config.voice.apiBase}/v1/convai/conversations/${conv}/audio`, { headers: { 'xi-api-key': config.voice.apiKey }, signal: stop.signal });
  } catch {
    throw new HttpError(502, 'recording_unavailable', 'The recording service did not answer. Please try again.');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404 || res.status === 422) throw notFound('The recording is not available (still processing, or deleted at the provider).');
  if (!res.ok || !res.body) throw new HttpError(502, 'recording_unavailable', `The recording could not be loaded (${res.status}).`);
  return res;
}
