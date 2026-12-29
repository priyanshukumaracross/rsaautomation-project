// Offline fallback for the AI layer — keyword rules with the same return shapes as claude.js.
// Used when AI_MODE=offline (no API key) or when a Claude call fails, so the bot never stalls.
import { catalogue } from '../data/catalogue.js';
import { isDevanagari } from '../lib/util.js';
import { searchKnowledge } from './knowledge.js';

const has = (text, words) => words.some((w) => text.includes(w));

function detectCategory(t) {
  let best = null;
  let bestScore = 0;
  for (const c of catalogue) {
    const score = c.keywords.filter((k) => t.includes(k.toLowerCase())).length;
    if (score > bestScore) {
      best = c.code;
      bestScore = score;
    }
  }
  return best;
}

// Typed replies to option questions, the way people actually answer (English / Hinglish / Hindi).
const OPTION_SYNONYMS = {
  customer_safe: {
    yes: ['safe', 'side of the road', 'roadside', 'parked', 'footpath', 'shoulder', 'behind the barrier', 'at home', 'ghar', 'surakshit', 'सुरक्षित', 'all fine', 'we are fine', 'we are ok', 'theek hai', 'thik hai', 'sab theek'],
    no: ['not safe', 'unsafe', 'danger', 'middle of the road', 'beech', 'traffic', 'scared', 'darr', 'dar lag', 'khatra', 'खतरा', 'असुरक्षित', 'not really'],
  },
  vehicle_drivable: {
    drivable: ['can drive', 'can be driven', 'drivable', 'it moves', 'moving', 'running', 'chal rahi', 'chal raha', 'chal sakti', 'chal sakta', 'चल रही', 'चल सकती'],
    not_drivable: ['stuck', "can't", 'cannot', "won't", 'wont', 'not moving', 'not drivable', 'not running', 'dead', 'tow', 'nahi chal', 'nahi chalegi', 'ruk', 'band', 'रुक', 'नहीं चल', 'बंद'],
  },
  start_behaviour: {
    no_start: ['not at all', 'nothing happens', 'dead', 'completely', 'bilkul nahi', 'बिल्कुल', 'click', 'no sound', 'not starting'],
    struggles: ['struggle', 'slow', 'takes time', 'weak', 'tries', 'cranks', 'dikkat', 'mushkil', 'दिक्कत', 'मुश्किल'],
  },
  tyre_position: { front: ['front', 'aage', 'agla', 'आगे'], rear: ['rear', 'back', 'peeche', 'pichla', 'पीछे'] },
  spare_available: {
    yes: ['have a spare', 'have spare', 'spare is there', 'stepney hai', 'stepney available', 'spare hai', 'स्टेपनी है'],
    no: ['no spare', "don't have", 'dont have', 'stepney nahi', 'spare nahi', 'nahi hai', 'not available', 'स्टेपनी नहीं'],
  },
  tyre_type: {
    tubeless: ['tubeless', 'tube less', 'alloy', 'ट्यूबलेस'],
    tube: ['tube type', 'tube-type', 'tube wala', 'tube vala', 'tube hai', 'spoke', 'ट्यूब वाला'],
    not_sure: ['not sure', "don't know", 'dont know', 'pata nahi', 'pta nahi', 'पता नहीं', 'maloom nahi'],
  },
  tyre_condition: {
    puncture: ['puncture', 'panchar', 'pancher', 'nail', 'keel', 'kaanta', 'hawa', 'flat', 'slow leak', 'पंचर', 'हवा', 'कील'],
    cut_burst: ['burst', 'cut', 'torn', 'sidewall', 'side wall', 'phat', 'fat gaya', 'kat gaya', 'फट', 'कट'],
    rim_bent: ['rim', 'bent', 'tedha', 'tedi', 'टेढ़', 'रिम', 'wheel bent'],
  },
  injuries: {
    no_injury: ['nobody', 'no one', 'noone', 'not injured', 'no injur', 'all fine', 'everyone is fine', 'koi nahi', 'sab theek', 'किसी को नहीं', 'सब ठीक'],
    injured: ['injured', 'hurt', 'bleeding', 'chot', 'चोट', 'ghayal', 'घायल'],
  },
  key_issue: {
    locked_inside: ['inside', 'locked in', 'andar', 'अंदर'],
    lost: ['lost', 'missing', 'kho', 'mil nahi', 'खो'],
    broken: ['broke', 'broken', 'toot', 'टूट', 'bent'],
  },
};

/** Best option id for a typed reply to an option question, or null. Negations are checked first. */
export function matchOption(t, q) {
  if (!q?.options) return null;
  const syn = OPTION_SYNONYMS[q.field] || {};
  const hits = q.options.filter((o) => {
    const words = [...(syn[o.id] || []), o.en, o.hi, o.id.replace(/_/g, ' ')].filter(Boolean).map((w) => w.toLowerCase());
    return words.some((w) => w.length > 1 && t.includes(w));
  });
  if (hits.length === 1) return hits[0].id;
  // "tubeless" contains "tube": when every other option matched only inside a longer matched phrase, take the longer one.
  const matched = (o) => [...(syn[o.id] || []), o.en, o.hi, o.id.replace(/_/g, ' ')].filter(Boolean).map((w) => w.toLowerCase()).filter((w) => w.length > 1 && t.includes(w));
  const longest = hits.map((o) => ({ id: o.id, w: matched(o).sort((a, b) => b.length - a.length)[0] }));
  const winner = longest.find((x) => longest.every((y) => y === x || (x.w.length > y.w.length && x.w.includes(y.w))));
  if (winner) return winner.id;
  // "not safe" contains "safe": prefer the negative option when both match.
  const neg = hits.find((o) => /^(no|not)(_|$)/.test(o.id));
  return hits.length > 1 && neg && /\b(not|no|nahi|nahin|never)\b|नहीं|ना\b|n't/.test(t) ? neg.id : null;
}

/**
 * Customer behaviours from the call script's playbook (Part C), most urgent first. Returns a code or null.
 * `raw` keeps the original script so unsupported Indian languages can be spotted.
 */
export function detectBehaviour(t, raw = t) {
  if (/[\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F]/.test(raw)) return 'unsupported_language';
  if (/(partner|mechanic|technician|driver|tow ?wal|banda|aadmi|guy|man)\b.{0,40}(misbehav|touch|harass|drunk|unsafe|uncomfortable|threaten|badtameez|sharab|nasha)|(unsafe|uncomfortable|scared|darr|dar lag).{0,30}(partner|mechanic|technician|driver|tow ?wal)/.test(t)) return 'unsafe_partner';
  if (/(chakkar|dizzy|faint|can'?t breathe|breathless|saans|chest pain|seene me dard|heart attack|heat ?stroke|ulti|vomit|not feeling well|feeling unwell|tabiyat|tabiyat kharab|तबियत|चक्कर|सांस)/.test(t)) return 'unwell';
  const injury = /(injur|hurt|chot|चोट|ghayal|घायल)/.test(t) && !/(no|not|nobody|no one|noone|koi|nahi|nahin|नहीं|कोई)\b.{0,20}(injur|hurt|chot|चोट|ghayal)|(injur|hurt|chot|चोट).{0,20}\b(nahi|nahin|नहीं|no)\b/.test(t);
  if (injury || /(fire|aag lag|आग|smoke|dhuan|dhua|धुआ|bleeding|khoon|ख़ून|खून|unconscious|behosh|बेहोश|fuel leak|petrol leak|diesel leak|leak ho)/.test(t)) return 'safety';
  if (/\b(fuck\w*|shit|bastard|asshole|bloody fool|idiot|stupid|chutiy\w*|madarchod|maderchod|behenchod|bhenchod|bhanchod|bc|mc|saala|saale|sala|kutt[aei]|kamin[ae]|harami|haramkhor|gandu|bhosdi\w*|ullu ke)\b|मादरचोद|बहनचोद|कुत्ते|हरामी|कमीने|साले/.test(t)) return 'abuse';
  if (/(consumer court|consumer forum|court|legal action|lawyer|vakil|notice bhej|twitter|social media|facebook|instagram|linkedin|viral|post (this|it|kar)|irdai|police complaint)/.test(t)) return 'threat';
  if (/(compensat|money back|paisa wapas|paise wapas|harjana|मुआवज़ा|मुआवजा|reimburs)/.test(t)) return 'compensation';
  if (/(extra|more|zyada|jyada|alag se|additional|upar se).{0,25}\b(money|paisa|paise|charge|charges|payment|rupees|rs|cash)\b|\b(money|paisa|paise|cash|rs)\b.{0,20}(maang|demand|asking for|le liye|le raha|mang)|(asking|demanding|maang rah[ae]|mang rah[ae]).{0,20}\b(money|paisa|paise|cash|rs|rupees)\b/.test(t)) return 'extra_money';
  if (/(partner|mechanic|technician|driver|tow ?wal\w*|tow (guy|man|driver|truck|operator)).{0,40}(rude|misbehav|badtameez|abus|damag|scratch|dent|broke|tod|stole|chori)/.test(t)) return 'misconduct';
  if (/(are you|r u|am i (talking|chatting|speaking) (to|with)|is this|kya (aap|tum|ye|yeh)).{0,25}\b(robot|bot|machine|human|real person|real|insaan|ai)\b|(robot|bot|machine) (ho|hai)\b/.test(t)) return 'robot';
  if (/(recorded|recording|record ho|who (will|can) (see|read|hear)|is this (chat )?(saved|stored)|my data|data (safe|use))/.test(t)) return 'recording';
  if (/(stop asking|too many questions|so many questions|no more questions|itne sawa+l|itne sawal|sawa+l mat|sawal mat|just send|bas (kisi ko )?bhejo|send someone|jaldi kisi ko bhejo)/.test(t)) return 'impatient';
  if (/(i am|i'm|im|main|abhi)\b.{0,15}(driving|chala raha|chala rahi|drive kar raha|drive kar rahi)|while driving|driving right now/.test(t)) return 'driving';
  return null;
}

/** Feelings / situations a human agent would respond to before continuing. */
export function detectConcern(t) {
  if (/(fire|aag|आग|smoke|dhua|धुआ|bleeding|unconscious|accident)/.test(t)) return null; // handled by the emergency note
  if (/(highway|expressway|flyover|toll|हाईवे)/.test(t)) return 'highway';
  if (/(worst|useless|pathetic|bakwas|bekar|bekaar|ridiculous|fed up|angry|gussa|गुस्सा|bad service|third class)/.test(t)) return 'angry';
  if (/(scared|afraid|darr|dar lag|डर|alone|akeli|akela|night|raat|रात|kids|bachche|baby|lady|women|unsafe)/.test(t)) return 'scared';
  if (/(urgent|hurry|jaldi|जल्दी|asap|quick|fast|emergency|meeting|flight|late ho)/.test(t)) return 'urgent';
  return null;
}

function extractAnswers(t, pendingField) {
  const a = {};
  if (has(t, ['front', 'aage', 'agla', 'aagla', 'आगे', 'अगला'])) a.tyre_position = 'front';
  if (has(t, ['rear', 'back tyre', 'back wheel', 'peeche', 'piche', 'pichla', 'pichhla', 'पीछे', 'पिछला'])) a.tyre_position = 'rear';
  if (/\b(no|not|without|nahi|नहीं)\b.{0,15}(spare|stepney|स्टेपनी)|(spare|stepney|स्टेपनी).{0,15}(nahi|नहीं|not)/.test(t)) a.spare_available = 'no';
  else if (/(have|has|got|hai|है).{0,10}(spare|stepney)|(spare|stepney|स्टेपनी).{0,10}(hai|है|available)/.test(t)) a.spare_available = 'yes';
  if (/tubeless|tube less|ट्यूबलेस/.test(t)) a.tyre_type = 'tubeless';
  else if (/tube[- ]?(type|wala|vala)|ट्यूब वाला|spoke/.test(t)) a.tyre_type = 'tube';
  if (/\b(burst|torn|sidewall|side wall)\b|\bcut\b|phat gaya|fat gaya|फट/.test(t)) a.tyre_condition = 'cut_burst';
  else if (/\brim\b.{0,15}(bent|tedha|tedi|damage|toot)|(bent|tedha).{0,10}\brim\b|रिम/.test(t)) a.tyre_condition = 'rim_bent';
  else if (/puncture|panchar|pancher|\bnail\b|\bkeel\b|पंचर|कील/.test(t)) a.tyre_condition = 'puncture';
  for (const f of ['petrol', 'diesel', 'cng']) if (t.includes(f)) a.fuel_type = f;
  if (has(t, ['injur', 'hurt', 'bleeding', 'चोट'])) a.injuries = /\b(no|not|nobody|koi nahi)\b/.test(t) ? 'no_injury' : 'injured';
  if (has(t, ['locked inside', 'inside the car', 'andar'])) a.key_issue = 'locked_inside';
  if (has(t, ['lost key', 'key lost', 'kho'])) a.key_issue = 'lost';
  if (has(t, ['safe', 'सुरक्षित'])) a.customer_safe = /\b(not|unsafe|nahi)\b/.test(t) ? 'no' : 'yes';
  // A bare yes/no answers the pending yes/no question.
  if (pendingField && /^(yes|y|haan|ha|han|हाँ|हां|ok|yes it is)\b/.test(t)) a[pendingField] = 'yes';
  if (pendingField && /^(no|n|nahi|nahin|नहीं)\b/.test(t)) a[pendingField] = 'no';
  return a;
}

/** Only an explicit command cancels: "cancel", "cancel my request", "radd karo", "रद्द कर दो", "stop".
 *  A description such as "my car stopped suddenly", or "why did you cancel?", is NOT a cancel. */
/** A question or doubt ("what is RSA", "battery change kaise hota hai", "why do you need my location?") rather than
 *  a report of the customer's own problem ("my battery is dead"). */
export function isQuestion(t) {
  return /\?|^(what|how|is|are|does|do|can|which|why|kya|kaise|kaisa|kitna|kitne|kab|kyun|kyon)\b|\b(kaise|kyun|kyon|kitna|kitne|kya hai|kya hota|kya matlab|means|meaning|explain|batao|bataiye|samjhao)\b|क्या|कैसे|क्यों|कितना/.test(t)
    // complaints / objections are handled like questions
    || /\b(late|delay|delayed|not coming|nobody came|no one came|nahi aaya|nahi aya|der ho|too slow|expensive|mehnga|fraud|fake|not fixed|nahi hua|promise|guarantee|guaranteed|pakka|last time|pichhli baar|pichli baar)\b/.test(t);
}

/** The customer reporting their own vehicle problem ("my car won't start, what do I do?") → register, not Q&A. */
const ownProblem = (t) => /\b(my|mera|meri|mere|hamari|humari)\b.{0,25}\b(car|bike|gaadi|gadi|vehicle|scooter|battery|tyre|tire|key|chabi|engine)\b/.test(t);

export function isCancelCommand(t) {
  if (/\b(why|kyun|kyon|kyu)\b|क्यों|क्यूँ/.test(t)) return false;
  if (/^(please |pls |plz )?(cancel|stop|abort)( it| this| that| now)?( (my |the )?(request|case|booking))?( please| pls)?[.! ]*$/.test(t)) return true;
  return /(cancel|radd|रद्द)\s*(karo|kar do|kardo|kar dijiye|करो|कर दो|कर दीजिए)/.test(t);
}

export function understand({ text, stage, pendingQuestion }) {
  const t = String(text || '').toLowerCase().trim();
  const lang = isDevanagari(text) || /\b(hai|nahi|gaadi|gadi|kya|mera|meri|kripya)\b/.test(t) ? 'hi' : 'en';
  const categoryCode = detectCategory(t);
  const answers = extractAnswers(t, pendingQuestion?.field);
  if (pendingQuestion?.options && !answers[pendingQuestion.field]) {
    const m = matchOption(t, pendingQuestion);
    if (m) answers[pendingQuestion.field] = m;
  }
  // A typed yes / no answers a two-option question too: "no" → not_drivable, "yes" → drivable.
  const opts = pendingQuestion?.options;
  const yn = pendingQuestion && answers[pendingQuestion.field];
  if (opts && (yn === 'yes' || yn === 'no') && !opts.some((o) => o.id === yn)) {
    const negative = opts.find((o) => /^(no|not)(_|$)/.test(o.id));
    const positive = opts.find((o) => o !== negative);
    const pick = yn === 'no' ? negative : positive;
    if (pick && negative && opts.length === 2) answers[pendingQuestion.field] = pick.id;
    else delete answers[pendingQuestion.field];
  }
  const emergency = has(t, ['fire', 'aag', 'आग', 'bleeding', 'serious injur', 'unconscious']);

  let intent = 'out_of_scope';
  if (/^(hi|hello|hey|hii+|namaste|नमस्ते|hola|good (morning|evening|afternoon))\b[!. ]*$/.test(t)) intent = 'greeting';
  else if (has(t, ['agent', 'human', 'executive', 'customer care', 'call me', 'person', 'एजेंट'])) intent = 'talk_to_agent';
  else if (isCancelCommand(t)) intent = 'cancel';
  else if (has(t, ['track', 'status', 'where is', 'kab tak', 'eta', 'स्टेटस'])) intent = 'track_case';
  else if (!pendingQuestion && /(register|darj|दर्ज|book|complaint|shikayat|शिकायत|new case|case (karo|kar do|banao|register)|madad chahiye|help me|मदद|cancel|radd|रद्द)/.test(t)) intent = 'register_case'; // incl. "why did you cancel?"
  else if (/^(thanks|thank you|thx|ok|okay|bye|shukriya|dhanyavad|धन्यवाद)\b/.test(t)) intent = 'smalltalk';
  // A doubt / objection is answered from the knowledge base (also mid-flow, then the flow resumes) — but not a
  // report of the customer's own problem, and not an answer to the pending question.
  else if (isQuestion(t) && !Object.keys(answers).length && searchKnowledge(t, 1)[0]?.score >= (pendingQuestion ? 3 : 2) && !(categoryCode && ownProblem(t))) intent = 'service_question';
  else if (pendingQuestion && (Object.keys(answers).length || stage === 'await_field')) intent = 'provide_details';
  else if (categoryCode) intent = stage === 'await_problem' ? 'provide_details' : 'register_case';
  else if (stage === 'await_problem' || stage === 'await_field') intent = 'provide_details';

  return {
    intent,
    language: lang,
    categoryCode,
    summary: categoryCode && t.length > 8 ? String(text).trim().slice(0, 200) : null,
    answers,
    emergency,
    sentiment: emergency ? 'distressed' : detectConcern(t) === 'angry' ? 'angry' : detectConcern(t) === 'scared' ? 'worried' : 'calm',
    concern: detectConcern(t),
  };
}

export function answerQuestion({ question }) {
  const [top] = searchKnowledge(question, 1);
  if (!top || top.score < 2) return { inScope: false, answer: '' };
  const lines = top.body.split('\n').filter(Boolean).slice(0, 7).join('\n');
  const title = top.title.replace(/^Objection:\s*/i, '').replace(/^"|"$/g, '');
  return { inScope: true, answer: /^Objection:/i.test(top.title) ? lines : `*${title}*\n${lines}` };
}

export function agentAssist({ context, lang }) {
  const c = context || {};
  const summary = [
    c.customer ? `${c.customer.name} (${c.customer.id}) — ${c.vehicle || 'vehicle not chosen'}` : 'Customer not identified yet.',
    c.draft?.category ? `Issue: ${c.draft.category}${c.draft.summary ? ` — ${c.draft.summary}` : ''}` : 'No issue captured yet.',
    `Handoff reason: ${c.handoffReason || 'customer asked for an agent'}`,
  ].join('\n');
  const name = c.customer?.name?.split(' ')[0] || '';
  const suggestedReply =
    lang === 'hi'
      ? `नमस्ते ${name}, मैं Across Assist से बात कर रही हूँ। मैंने आपकी बातचीत देख ली है — मैं अभी आपकी मदद करती हूँ।`
      : `Hi ${name}, I'm from the Across Assist support team. I've read your conversation so far — I'll help you right away.`;
  return { summary, suggestedReply };
}

/** Offline: playbook questions stay in English. */
export async function translate({ texts }) {
  return { texts };
}
