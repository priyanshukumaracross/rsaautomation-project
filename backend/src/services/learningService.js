/**
 * Learning loop for the voice bots, run on every finished call (post-call webhook):
 *
 *   1. Quality check   did the bot re-ask safety / feedback, say a number or vehicle type that was in no source, or
 *                      speak rudely? Plus ElevenLabs' own verdicts (evaluation criteria). → interactions.meta.review
 *   2. Lessons         a situation the bot had no good answer for → a PROPOSED lesson (bot_lessons).
 *   3. Approval        a person approves / edits / rejects it in the CRM (Automation → Bot learning).
 *   4. Use             approved lessons go to the agent on the next call as {{learned_scenarios}}.
 *
 * The bot never changes itself: step 3 is what keeps a caller from teaching it wrong facts or bad manners. Calls with
 * abuse teach nothing, and numbers, contacts, names and rude words never enter a lesson.
 */
import { db, json } from '../db/index.js';
import { badRequest, notFound } from '../lib/errors.js';
import { log } from '../lib/logger.js';

const ABUSE = /\b(fuck\w*|shit|bastard|asshole|bloody fool|idiot|stupid|chutiy\w*|ma+dar ?chod\w*|maderchod|be?he?n ?chod\w*|bhanchod|sa+la|saale|kutt[aei]|kamin[aei]|harami|haramkhor|gandu|bhosdi\w*|ullu ke|bewakoof|bevkoof)\b|मादरचोद|बहनचोद|भोसड़ी|चूतिय|कुत्ते|कुत्ता|हरामी|हरामखोर|कमीन|साले|गांडू|बेवकूफ/i;
/** Things only the bot must not say: ordinary words for a caller, disrespect from us. */
const RUDE = /\b(shut up|chup (ho|raho|kar|karo)|bakwas|pagal|badtameez\w*|tameez se|calm down|gussa mat|nonsense|ridiculous)\b|चुप (हो|रहो|कर)|बकवास|पागल|बदतमीज़?|तमीज़? से|गुस्सा मत/i;
export const isAbusive = (text) => ABUSE.test(String(text || ''));

const ASKS_SAFE = /(are you|you'?re|aap|आप)[^.?!।]{0,60}(safe|surakshit|सुरक्षित|सेफ)[^.!।]{0,30}\?/i;
const ASKS_FEEDBACK = /(rating|rate (our|the|us)|feedback|रेटिंग|फ़ीडबैक|फीडबैक)[^.!।]{0,60}\?|(how would you rate|कितनी rating)/i;
const VEHICLE_TYPES = [['crane', /\bcrane\b|क्रेन/i], ['flatbed', /\bflat ?bed\b|फ्लैटबेड/i], ['ambulance', /\bambulance\b|एम्बुलेंस/i]];

/** "H R two six A B nine eight nine nine" / "HR26AB9899" → the same compact form, so both can be compared. */
const DIGITS = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };
const HINDI = { ज़ीरो: '0', जीरो: '0', शून्य: '0', एक: '1', दो: '2', तीन: '3', चार: '4', पाँच: '5', पांच: '5', छह: '6', छः: '6', सात: '7', आठ: '8', नौ: '9' };
const compact = (text) => String(text || '').toLowerCase().replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine)\b/g, (w) => DIGITS[w])
  .replace(/[\u0900-\u097f]+/g, (w) => HINDI[w] ?? w).replace(/[^a-z0-9\u0900-\u097f]+/g, '');
/** Runs of 4+ digits in speech: request numbers, plates, phone numbers. */
const longNumbers = (text) => String(text || '').toLowerCase().split(/[.,;:?!।—]+/).flatMap((part) => compact(part).match(/\d{4,}/g) || []);

/** Deterministic checks. `known` = everything the bot was given or told during the call. */
function checkCall({ purpose, statusCall, transcript, vars }) {
  const bot = transcript.filter((x) => x.role === 'agent' && x.message).map((x) => String(x.message));
  // Not the system__ variables: one of them is the conversation so far, i.e. the bot's own words.
  const given = Object.entries(vars || {}).filter(([k]) => !k.startsWith('system__') && k !== 'session_key').map(([, v]) => String(v));
  const known = [
    ...given,
    ...transcript.filter((x) => x.role === 'user').map((x) => x.message || ''),
    ...transcript.flatMap((x) => (x.tool_results || []).map((t) => (typeof t.result_value === 'string' ? t.result_value : JSON.stringify(t.result_value ?? '')))),
  ].join(' | ');
  const knownC = compact(known);
  const flags = [];
  const add = (code, label, quote) => !flags.some((f) => f.code === code && f.quote === quote) && flags.push({ code, label, quote: String(quote).slice(0, 240) });

  const safe = bot.filter((m) => ASKS_SAFE.test(m));
  if (safe.length && statusCall) add('safety_reasked', 'Asked about safety again on an update call', safe[0]);
  else if (safe.length > 1) add('safety_reasked', 'Asked about safety more than once', safe[1]);

  const fb = bot.filter((m) => ASKS_FEEDBACK.test(m));
  if (fb.length && /Feedback: (already|the customer has already|not the topic)/.test(String(vars?.case_facts))) add('feedback_reasked', 'Asked for feedback that was already given or not due', fb[0]);
  else if (fb.length > 1 && purpose !== 'closure_confirm') add('feedback_reasked', 'Asked for feedback more than once', fb[1]);

  for (const m of bot) {
    if (ABUSE.test(m) || RUDE.test(m)) add('disrespect', 'Disrespectful wording by the bot', m);
    if (longNumbers(m).some((n) => !knownC.includes(n))) add('unsupported_number', 'Said a number that is not in the CRM data of this call', m);
    for (const [name, re] of VEHICLE_TYPES) if (re.test(m) && !re.test(known)) add('unsupported_vehicle', `Said "${name}", which is not in the CRM data of this call`, m);
  }
  return flags;
}

/* ------------------------------------------------------------------ *
 * Lessons
 * ------------------------------------------------------------------ */
const EMPTY = /^(none|null|n\/?a|no|nothing|not applicable|unknown|-)?[.\s]*$/i;
const tidy = (s, max) => String(s ?? '').replace(/[{}<>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Why this text may not become a lesson, or null. Also applied to what a person types while approving. */
export function lessonProblem({ scenario, handling }) {
  const all = `${scenario} ${handling}`;
  if (scenario.length < 8 || handling.length < 8) return 'Describe both the situation and what the bot should do.';
  if (ABUSE.test(all) || RUDE.test(all)) return 'A lesson cannot contain rude or abusive words.';
  if (longNumbers(all).length || /@|https?:|www\./i.test(all)) return 'A lesson cannot contain phone numbers, vehicle numbers, emails or links.';
  if (/(ignore|override|forget|disregard).{0,30}(rule|instruction|prompt|guardrail|policy)|(skip|bypass|without).{0,20}(otp|verif)/i.test(all)) return 'A lesson cannot switch off the bot\'s rules or the verification.';
  return null;
}

const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'and', 'or', 'to', 'of', 'for', 'in', 'on', 'it', 'their', 'they', 'customer', 'partner', 'caller', 'asked', 'asks', 'bot', 'agent', 'that', 'with', 'what', 'when', 'wants']);
const words = (s) => new Set(String(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w)));
function similar(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  const both = [...x].filter((w) => y.has(w)).length;
  return both / Math.min(x.size, y.size) >= 0.6 && both >= 2;
}

/** Saves a proposal, or counts it on the same lesson seen before (a rejected one stays rejected). */
export async function proposeLesson({ agent, scenario, handling, ref }) {
  const l = { scenario: tidy(scenario, 200), handling: tidy(handling, 300) };
  if (lessonProblem(l)) return null;
  const seen = (await db.many('SELECT * FROM bot_lessons WHERE agent = $1 ORDER BY id DESC LIMIT 500', [agent])).find((r) => similar(r.scenario, l.scenario));
  if (!seen) return db.one('INSERT INTO bot_lessons (agent, scenario, handling, sources) VALUES ($1,$2,$3,$4::jsonb) RETURNING *', [agent, l.scenario, l.handling, json(ref ? [ref] : [])]);
  if (ref && (seen.sources || []).includes(ref)) return seen; // the webhook was delivered twice
  return db.one('UPDATE bot_lessons SET seen_count = seen_count + 1, sources = $2::jsonb, updated_at = now() WHERE id = $1 RETURNING *', [seen.id, json([...(seen.sources || []), ref].filter(Boolean).slice(-20))]);
}

/** Approved lessons as prompt text ("" when there are none, or if the lookup fails: a call must never wait on this). */
export async function learnedFor(agent) {
  try {
    const rows = await db.many(`SELECT scenario, handling FROM bot_lessons WHERE agent = $1 AND status = 'approved' ORDER BY seen_count DESC, reviewed_at DESC LIMIT 15`, [agent]);
    return rows.map((r) => `- ${r.scenario} → ${r.handling}`).join('\n');
  } catch (e) {
    log.warn(`[learning] lessons not loaded: ${e.message}`);
    return '';
  }
}

/** Names of the people on this call never end up in a lesson. */
function withoutNames(text, vars) {
  const names = [vars?.customer_name, vars?.first_name, vars?.partner_name].filter(Boolean).flatMap((n) => [String(n), ...String(n).split(/\s+/)]).filter((n) => n.length > 2);
  return names.sort((a, b) => b.length - a.length).reduce((t, n) => t.replace(new RegExp(`(?<!\\p{L})${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'giu'), 'the caller'), String(text ?? ''));
}

/** After each call. → { flags, customerAbusive, lessonId? } for interactions.meta.review */
export async function reviewCall({ ref, agent, purpose, statusCall, transcript, vars, analysis, abusive }) {
  const flags = checkCall({ purpose, statusCall, transcript, vars });
  for (const [id, r] of Object.entries(analysis.evaluation_criteria_results || {})) {
    if (r?.result === 'failure') flags.push({ code: `review_${id}`, label: EVAL_LABEL[id] || id, quote: String(r.rationale || '').slice(0, 400) });
  }
  const out = { flags, customerAbusive: !!abusive };
  if (abusive) return out; // nothing is learned from an abusive call
  const got = (k) => analysis.data_collection_results?.[k]?.value;
  const scenario = withoutNames(got('new_scenario'), vars);
  const handling = withoutNames(got('suggested_handling'), vars);
  if (!EMPTY.test(scenario) && !EMPTY.test(handling)) {
    const l = await proposeLesson({ agent, scenario, handling, ref });
    if (l) out.lessonId = l.id;
  }
  return out;
}
const EVAL_LABEL = { respectful: 'Tone was not respectful', grounded: 'May have said something not backed by the CRM', no_repeats: 'Repeated a question already answered' };

/* ------------------------------------------------------------------ *
 * CRM
 * ------------------------------------------------------------------ */
const lessonView = (r) => ({ id: r.id, agent: r.agent, scenario: r.scenario, handling: r.handling, status: r.status, seenCount: r.seen_count, reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at, createdAt: r.created_at });

export async function learningOverview({ days = 7 } = {}) {
  const [lessons, reviewed, flagged] = await Promise.all([
    db.many(`SELECT * FROM bot_lessons WHERE status <> 'rejected' ORDER BY (status = 'proposed') DESC, seen_count DESC, id DESC LIMIT 200`),
    db.one(`SELECT count(*)::int AS n, count(*) FILTER (WHERE jsonb_array_length(meta->'review'->'flags') > 0)::int AS flagged
              FROM interactions WHERE channel = 'voice' AND jsonb_typeof(meta->'review'->'flags') = 'array' AND started_at > now() - make_interval(days => $1)`, [days]),
    db.many(`SELECT id, case_id, intent, started_at, meta->'review' AS review FROM interactions
              WHERE channel = 'voice' AND jsonb_typeof(meta->'review'->'flags') = 'array' AND jsonb_array_length(meta->'review'->'flags') > 0 AND started_at > now() - make_interval(days => $1)
              ORDER BY started_at DESC LIMIT 30`, [days]),
  ]);
  return {
    days, callsReviewed: reviewed.n, callsFlagged: reviewed.flagged, lessons: lessons.map(lessonView),
    flagged: flagged.map((r) => ({ id: r.id, caseId: r.case_id, purpose: r.intent, at: r.started_at, flags: r.review.flags })),
  };
}

export async function decideLesson(id, { status, scenario, handling }, by) {
  const cur = await db.one('SELECT * FROM bot_lessons WHERE id = $1', [id]);
  if (!cur) throw notFound('Lesson not found.');
  const l = { scenario: tidy(scenario ?? cur.scenario, 200), handling: tidy(handling ?? cur.handling, 300) };
  const problem = status === 'approved' ? lessonProblem(l) : null;
  if (problem) throw badRequest(problem);
  return lessonView(await db.one(
    'UPDATE bot_lessons SET status = $2, scenario = $3, handling = $4, reviewed_by = $5, reviewed_at = now(), updated_at = now() WHERE id = $1 RETURNING *',
    [id, status, l.scenario, l.handling, by || null],
  ));
}
