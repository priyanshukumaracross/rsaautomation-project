/**
 * WhatsApp bot integration (whatsapp-bot/).
 *
 *  1. CRM contract the bot calls (routes/bot.js): customer lookup by phone, case creation, open cases, rating.
 *     Shapes are the bot's (whatsapp-bot/src/integrations/crm.js) — this file is the only adapter.
 *  2. Status push: every case broadcast runs syncCaseToWhatsApp(), which sends the bot a status event once per
 *     status change (deduped atomically in cases.wa_status), so vendor-app actions reach the customer on WhatsApp.
 *  3. Live-chat bridge: bot hand-offs land in wa_chats / wa_messages and stream to the CRM inbox; agent replies
 *     go back through the bot's /api/agent/* endpoints.
 */
import { db, json } from '../db/index.js';
import { config } from '../config.js';
import { ISSUES, PLAN_PRODUCT, EVENTS, normalizeMobile, normPlate, towPlan, vehicleClass } from '@rsa/shared';
import { toCrm } from '../realtime/hub.js';
import { log } from '../lib/logger.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { plansForCustomer } from './planService.js';
import { trackUrl, assignmentExtras, feedbackDone } from './journeyService.js';
import { bookingFromProbe } from './probeService.js';

export const WA_EVENT = EVENTS.CRM_WA; // Socket.IO event for the CRM WhatsApp inbox

/* ------------------------------------------------------------------ *
 * Customer / case views in the bot's vocabulary
 * ------------------------------------------------------------------ */

const fullName = (c) => `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Customer';

function policyOf(plan) {
  if (!plan) return { number: '-', plan: 'No plan', status: 'none', validTill: '-' };
  const status = plan.status === 'active' && plan.remaining <= 0 ? 'exhausted' : plan.status; // active | exhausted | expired | upcoming
  return { number: plan.certificateNo || `PLAN-${plan.id}`, plan: PLAN_PRODUCT.short, status, validTill: plan.end, remaining: plan.remaining };
}

async function customerView(c) {
  if (!c) return null;
  const [vehicles, plans] = await Promise.all([
    db.many('SELECT * FROM vehicles WHERE customer_id = $1 ORDER BY id', [c.id]),
    plansForCustomer(c.id),
  ]);
  const byId = new Map(plans.map((p) => [p.id, p]));
  return {
    id: String(c.id),
    name: fullName(c),
    phone: c.mobile,
    vehicles: vehicles.map((v) => ({
      registration: v.reg,
      makeModel: `${v.make} ${v.model}`.trim(),
      fuel: v.fuel || '',
      kind: v.kind,
      // '2w' | '3w' | '4w' | 'lcv' — the bot asks vehicle-specific questions (a scooter has no stepney).
      cls: vehicleClass(v),
      transmission: v.transmission || '',
      drivetrain: v.drivetrain || '',
      // Playbook vehicle master: how it is towed if it comes to that, and what is still worth asking.
      towing: (({ method, reason, ask, toEvDealer }) => ({ method, reason, ask, toEvDealer: toEvDealer || '' }))(towPlan(v)),
      policy: policyOf(v.current_plan_id ? byId.get(v.current_plan_id) : null),
    })),
  };
}

export async function findCustomerByPhone(phone) {
  const m = normalizeMobile(phone);
  if (m.length !== 10) return null;
  return customerView(await db.one('SELECT * FROM customers WHERE mobile = $1', [m]));
}

export async function getCustomer(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return customerView(await db.one('SELECT * FROM customers WHERE id = $1', [Number(id)]));
}

/** Case status in the bot's vocabulary (see whatsapp-bot/src/bot/i18n.js STATUS_LABEL). */
export function botStatusOf(c) {
  switch (c.status) {
    case 'searching': return c.needs_attention ? 'UNASSIGNED' : 'REGISTERED';
    case 'assigned':
    case 'dispatched': return 'DEALER_ASSIGNED';
    case 'enroute': return 'ON_THE_WAY';
    case 'reached': return 'REACHED';
    case 'todrop': return 'TOWING';
    case 'atdrop': return 'AT_DROP';
    case 'completed': return 'COMPLETED';
    case 'cancelled': return 'CANCELLED';
    default: return 'REGISTERED';
  }
}

const dealerOf = (c, vendor) =>
  vendor
    ? {
        name: vendor.org,
        contact: c.driver?.name || vendor.owner || vendor.org,
        phone: c.driver?.phone || vendor.mobile || '',
        etaMinutes: c.eta_min ?? null,
      }
    : null;

/** Bot's service.code → our issue key. */
const ISSUE_FOR = {
  BATTERY: 'battery',
  FLAT_TYRE: 'tyre',
  BREAKDOWN: 'breakdown',
  TOWING: 'breakdown',
  ACCIDENT: 'accident',
  FUEL: 'fuel',
  KEY_LOCKOUT: 'key',
  OTHER_MECHANICAL: 'other',
  REPAIR: 'repair',
};
export const issueForService = (code) => ISSUE_FOR[String(code || '').toUpperCase()] || 'other';

export async function caseForBot(id) {
  const c = await db.one(
    `SELECT c.*, v.reg, vd.org, vd.owner AS owner_name, vd.mobile AS vendor_mobile
       FROM cases c JOIN vehicles v ON v.id = c.vehicle_id LEFT JOIN vendors vd ON vd.id = c.vendor_id
      WHERE c.id = $1`,
    [id],
  );
  return c ? botCaseView(c) : null;
}

function botCaseView(c) {
  const vendor = c.vendor_id ? { org: c.org, owner: c.owner_name, mobile: c.vendor_mobile } : null;
  const left = c.promised_by ? Math.max(0, Math.round((new Date(c.promised_by).getTime() - Date.now()) / 60000)) : null;
  return {
    caseId: c.id,
    status: botStatusOf(c),
    // Automation journey: the one ETA the customer hears, the tracking link, who owns the case.
    etaMinutes: ['dispatched', 'enroute'].includes(c.status) && c.eta_min != null ? c.eta_min : left ?? c.promised_eta_min ?? null,
    promisedEtaMin: c.promised_eta_min ?? null,
    trackingUrl: trackUrl(c.id),
    owner: c.owner || 'bot',
    service: { code: c.issue, name: ISSUES[c.issue]?.t || c.service },
    vehicle: { registration: c.reg },
    ...(vendor ? { dealer: dealerOf(c, vendor) } : {}),
    createdAt: c.created_at,
  };
}

export async function listOpenCases(customerId) {
  if (!/^\d+$/.test(String(customerId))) return [];
  const rows = await db.many(
    `SELECT c.*, v.reg, vd.org, vd.owner AS owner_name, vd.mobile AS vendor_mobile
       FROM cases c JOIN vehicles v ON v.id = c.vehicle_id LEFT JOIN vendors vd ON vd.id = c.vendor_id
      WHERE c.customer_id = $1 AND c.status NOT IN ('completed','cancelled')
      ORDER BY c.created_at DESC LIMIT 10`,
    [Number(customerId)],
  );
  return rows.map(botCaseView);
}

/** Emotion fields (playbook pp. 24–25): emotion, intensity 0–3, signals, trend, handover_reason, probes_deferred. */
export function emotionOf(e = {}) {
  return {
    emotion: String(e.emotion || 'calm').slice(0, 30), intensity: Math.max(0, Math.min(3, Number(e.intensity) || 0)),
    signals: String(e.signals || '').slice(0, 200), trend: ['improving', 'stable', 'worsening'].includes(e.trend) ? e.trend : 'stable',
    handover_reason: e.handover_reason ? String(e.handover_reason).slice(0, 120) : null,
    probes_deferred: Array.isArray(e.probes_deferred) ? e.probes_deferred.slice(0, 20).map(String) : [],
  };
}

/** Bot case payload → createCase() input. */
export async function caseInputFromBot(body) {
  const customerId = Number(body?.customer?.id);
  if (!Number.isInteger(customerId)) throw badRequest('customer.id is required');
  const reg = normPlate(body?.vehicle?.registration);
  const vehicles = await db.many('SELECT id, reg FROM vehicles WHERE customer_id = $1', [customerId]);
  const vehicle = vehicles.find((v) => normPlate(v.reg) === reg);
  if (!vehicle) throw notFound(`Vehicle ${body?.vehicle?.registration || ''} not found for this customer`);

  const loc = body?.location || {};
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const address = String(loc.address || '').trim().slice(0, 300);
  if (!hasCoords && !address) throw badRequest('location is required');

  const qa = Object.values(body?.answers || {})
    .filter((a) => a?.question && a?.answer)
    .map((a) => ({ q: String(a.question).slice(0, 200), a: String(a.answer).slice(0, 300) }));
  const answers = qa.map((x) => `${x.q} ${x.a}`);
  const chat = String(body?.channel || '').toLowerCase() === 'chat';
  const remarksExtra = [];
  const remarks = () => [
    chat ? 'Booked via AI chat assistant' : 'Booked on WhatsApp',
    body?.priority ? 'EMERGENCY — customer may be in danger' : null,
    ...remarksExtra,
    ...answers,
  ].filter(Boolean).join(' · ').slice(0, 2000);

  // Playbook probing: the API replays the bot's answers through the same engine and books what the outcome says.
  const pb = body?.probe ? await bookingFromProbe(vehicle.id, body.probe, { channel: chat ? 'chat' : 'whatsapp' }) : null;
  if (body?.consent && typeof body.consent === 'object') {
    // Paid items stated before dispatch and the customer's yes (playbook: "states the charge … and records consent").
    remarksExtra.push(`Customer agreed to pay: ${String(body.consent.items || '').slice(0, 200)}`);
  }
  if (Array.isArray(body?.vehicleFacts?.answers)) {
    const f = body.vehicleFacts;
    const tx = ['manual', 'automatic'].includes(f.transmission) ? f.transmission : null;
    const dt = ['2wd', 'awd'].includes(f.drivetrain) ? f.drivetrain : null;
    if (tx || dt) await db.query('UPDATE vehicles SET transmission = COALESCE(transmission, $2), drivetrain = COALESCE(drivetrain, $3) WHERE id = $1', [vehicle.id, tx, dt]);
  }
  return {
    vehicleId: vehicle.id,
    issue: pb ? pb.issue : issueForService(body?.service?.code),
    hold: pb?.hold || null,
    loc: { line1: address || 'Location shared on WhatsApp', ...(hasCoords ? { lat, lng } : {}) },
    drop: { kind: 'workshop' },
    description: String(body?.summary || '').slice(0, 500) || undefined,
    remarks: remarks(),
    whatsapp: normalizeMobile(body?.customer?.whatsapp || body?.customer?.phone) || null,
    customerId,
    source: chat ? 'chat' : 'whatsapp',
    intake: {
      channel: chat ? 'chat' : 'whatsapp',
      summary: String(body?.summary || '').slice(0, 500),
      service: String(body?.service?.name || '').slice(0, 100),
      language: body?.language === 'hi' ? 'hi' : 'en',
      emergency: !!body?.priority,
      answers: qa,
      // Tow conditions the bot established (e.g. a bent rim: the wheel does not roll → no under-lift).
      ...(body?.tow && typeof body.tow === 'object' ? { tow: { ...(body.tow.wheels_roll === false ? { wheels_roll: false } : {}) } } : {}),
      ...(pb?.tow ? { tow: { ...(body?.tow?.wheels_roll === false ? { wheels_roll: false } : {}), ...pb.tow } } : {}),
      ...(pb ? { probe: pb.intakeProbe, priority: pb.priority || null, service: pb.result.booking.srvName } : {}),
      ...(body?.emotion && typeof body.emotion === 'object' ? { emotion: emotionOf(body.emotion) } : {}),
      ...(body?.consent && typeof body.consent === 'object' ? { consent: { items: String(body.consent.items || '').slice(0, 200), amount: Number(body.consent.amount) || null, at: new Date().toISOString() } } : {}),
      location: { address: address || null, lat: hasCoords ? lat : null, lng: hasCoords ? lng : null, source: loc.source || null },
      at: new Date().toISOString(),
    },
  };
}

export async function caseIdForRef(ref) {
  return (await db.one('SELECT id FROM cases WHERE ext_ref = $1', [ref]))?.id || null;
}

/* ------------------------------------------------------------------ *
 * API → bot
 * ------------------------------------------------------------------ */

export const botConfigured = () => !!config.bot.url;

export async function callBot(method, path, body) {
  if (!config.bot.url) throw new HttpError(503, 'bot_not_configured', 'The AI assistant bot is not connected. Set BOT_URL and BOT_API_KEY on the API (and start it with npm run dev:bot).');
  let res;
  try {
    res = await fetch(`${config.bot.url}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(config.bot.apiKey ? { 'x-api-key': config.bot.apiKey } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(25_000), // the bot may call Claude (agent assist)
    });
  } catch (e) {
    throw new HttpError(502, 'bot_unreachable', `Could not reach the AI assistant bot (${e.message}).`);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401) throw new HttpError(502, 'bot_auth', 'The AI assistant bot rejected the API key. Use the same BOT_API_KEY on the API and the bot (and remove INTEGRATION_API_KEY on the bot).');
  if (!res.ok) throw new HttpError(400, 'bot_error', data?.error || `AI assistant bot returned ${res.status}`);
  return data;
}

const ASSIGNED_LIKE = new Set(['DEALER_ASSIGNED', 'ON_THE_WAY', 'REACHED']);

/** Bot event for a case row (from CASE_SELECT), or null if nothing should be sent. */
export function waEventFor(c) {
  const prev = c.wa_status;
  switch (c.status) {
    case 'searching':
      if (ASSIGNED_LIKE.has(prev)) return 'REASSIGNING';
      if (!prev && c.delayed) return 'DELAYED';
      return null;
    case 'assigned':
    case 'dispatched':
      return 'DEALER_ASSIGNED';
    case 'enroute':
      return 'ON_THE_WAY';
    case 'reached':
      return 'REACHED';
    case 'completed':
      return 'COMPLETED';
    default:
      return null; // todrop / atdrop / cancelled: no WhatsApp event type for these
  }
}

/**
 * Called after every case broadcast. Sends at most one event per status change; the conditional UPDATE makes
 * it safe when several broadcasts of the same case run concurrently (or on several API instances).
 */
export async function syncCaseToWhatsApp(c) {
  if (!config.bot.url || !c) return;
  const phone = c.whatsapp || (config.bot.notifyAllCases ? c.customer_row?.mobile : null);
  if (!phone) return;
  const status = waEventFor(c);
  if (!status || status === c.wa_status) return;
  const claimed = await db.one(
    'UPDATE cases SET wa_status = $2 WHERE id = $1 AND wa_status IS DISTINCT FROM $2 AND status = $3 RETURNING id',
    [c.id, status, c.status],
  );
  if (!claimed) return;
  const dealer = c.vendor_row ? dealerOf(c, c.vendor_row) : null;
  try {
    const extra = status === 'DEALER_ASSIGNED' || status === 'ON_THE_WAY' ? assignmentExtras(c) : { trackingUrl: trackUrl(c.id) };
    // One request for feedback, not two: when the closing call asks, the chat only says the job is done.
    // (Lazy import: voiceService imports this module.)
    if (status === 'COMPLETED' && (feedbackDone(c) || (await import('./voiceService.js')).closureByCall(c))) extra.askFeedback = false;
    await callBot('POST', '/api/case-events', { caseId: c.id, phone, status, ...(dealer ? { dealer } : {}), ...extra });
    log.info(`[bot] ${c.id} → WhatsApp ${status}`);
  } catch (e) {
    log.warn(`[bot] could not push ${status} for ${c.id}: ${e.message}`);
  }
}

/* ------------------------------------------------------------------ *
 * Live-chat bridge (bot hand-offs → CRM inbox)
 * ------------------------------------------------------------------ */

export function chatView(r) {
  return {
    phone: r.phone,
    customerId: r.customer_id,
    customerName: r.customer_name,
    status: r.status,
    reason: r.reason,
    priority: r.priority,
    summary: r.summary,
    suggestedReply: r.suggested_reply,
    context: r.context,
    agent: r.agent_name ? { id: r.agent_id, name: r.agent_name } : null,
    unread: r.unread,
    lastMessageAt: r.last_message_at,
    createdAt: r.created_at,
    lastText: r.last_text ?? undefined,
  };
}

export const messageView = (m) => ({ id: m.id, sender: m.sender, text: m.text, data: m.data, agentName: m.agent_name, at: m.created_at });

const CHAT_SELECT = `SELECT ch.*, (SELECT text FROM wa_messages m WHERE m.phone = ch.phone ORDER BY id DESC LIMIT 1) AS last_text FROM wa_chats ch`;

export async function loadChat(phone) {
  return db.one(`${CHAT_SELECT} WHERE ch.phone = $1`, [phone]);
}

async function pushChat(phone, message) {
  const chat = await loadChat(phone);
  if (chat) toCrm(WA_EVENT, { chat: chatView(chat), ...(message ? { message: messageView(message) } : {}) });
}

export async function addMessage(phone, { sender, text, data = null, agentName = null }, { unread = false } = {}) {
  const m = await db.one(
    `INSERT INTO wa_messages (phone, sender, text, data, agent_name) VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING *`,
    [phone, sender, String(text || '').slice(0, 4096), json(data), agentName],
  );
  await db.query(
    `UPDATE wa_chats SET last_message_at = now(), updated_at = now() ${unread ? ', unread = unread + 1' : ''} WHERE phone = $1`,
    [phone],
  );
  await pushChat(phone, m);
  return m;
}

const describe = (msg) => {
  if (!msg) return '';
  if (msg.type === 'location') return `📍 ${msg.location?.address || `${msg.location?.lat}, ${msg.location?.lng}`}`;
  if (msg.type === 'reply') return msg.text || msg.replyId || '';
  if (msg.type === 'media') return `[${msg.media?.kind || 'media'}] ${msg.text || ''}`.trim();
  return msg.text || '';
};

/** Webhook from the bot: { event: 'handoff.created' | 'customer.message', phone, ... } */
export async function onLiveChatEvent(ev) {
  const phone = normalizeMobile(ev?.phone);
  if (phone.length !== 10) throw badRequest('phone is required');

  if (ev.event === 'handoff.created') {
    const cust = ev.customer?.id && /^\d+$/.test(String(ev.customer.id)) ? Number(ev.customer.id) : null;
    const known = cust ? await db.one('SELECT id FROM customers WHERE id = $1', [cust]) : null;
    await db.query(
      `INSERT INTO wa_chats (phone, customer_id, customer_name, status, reason, priority, summary, suggested_reply, context, transcript, unread, last_message_at)
       VALUES ($1,$2,$3,'waiting',$4,$5,$6,$7,$8::jsonb,$9,1,now())
       ON CONFLICT (phone) DO UPDATE SET
         customer_id = COALESCE(EXCLUDED.customer_id, wa_chats.customer_id),
         customer_name = COALESCE(EXCLUDED.customer_name, wa_chats.customer_name),
         status = CASE WHEN wa_chats.status = 'active' THEN 'active' ELSE 'waiting' END,
         reason = EXCLUDED.reason, priority = EXCLUDED.priority, summary = EXCLUDED.summary,
         suggested_reply = EXCLUDED.suggested_reply, context = EXCLUDED.context, transcript = EXCLUDED.transcript,
         unread = wa_chats.unread + 1, last_message_at = now(), updated_at = now()`,
      [phone, known ? cust : null, ev.customer?.name || null, String(ev.reason || 'Customer needs an agent').slice(0, 300),
        !!ev.priority, ev.summary || null, ev.suggestedReply || null, json(ev.context || null), String(ev.transcript || '').slice(0, 20000)],
    );
    const m = await addMessage(phone, { sender: 'system', text: `Handed over to an agent — ${ev.reason || 'customer asked for an agent'}`, data: { priority: !!ev.priority } });
    return { ok: true, id: m.id };
  }

  if (ev.event === 'customer.message') {
    const exists = await db.one('SELECT phone FROM wa_chats WHERE phone = $1', [phone]);
    if (!exists) {
      await db.query(`INSERT INTO wa_chats (phone, status, reason) VALUES ($1, 'waiting', 'Customer message')`, [phone]);
    }
    const m = await addMessage(phone, { sender: 'customer', text: describe(ev.message), data: ev.message || null }, { unread: true });
    return { ok: true, id: m.id };
  }

  return { ok: true, ignored: ev?.event || null };
}

/* ------------------------------------------------------------------ *
 * CRM agent actions
 * ------------------------------------------------------------------ */

async function ensureChat(phone) {
  let chat = await loadChat(phone);
  if (!chat) {
    const cu = await db.one('SELECT * FROM customers WHERE mobile = $1', [phone]);
    await db.query(
      `INSERT INTO wa_chats (phone, customer_id, customer_name, status, reason) VALUES ($1,$2,$3,'waiting','Started by an agent') ON CONFLICT (phone) DO NOTHING`,
      [phone, cu?.id || null, cu ? fullName(cu) : null],
    );
    chat = await loadChat(phone);
  }
  return chat;
}

export async function agentJoin(phone, agent) {
  await ensureChat(phone);
  await callBot('POST', '/api/agent/join', { phone, agentName: agent.name });
  await db.query(`UPDATE wa_chats SET status = 'active', agent_id = $2, agent_name = $3, unread = 0, updated_at = now() WHERE phone = $1`, [phone, Number(agent.sub) || null, agent.name]);
  await addMessage(phone, { sender: 'system', text: `${agent.name} joined the chat` });
  return chatView(await loadChat(phone));
}

export async function agentSend(phone, agent, text) {
  const chat = await loadChat(phone);
  if (!chat || chat.status !== 'active') throw new HttpError(409, 'not_joined', 'Join the chat before replying.');
  await callBot('POST', '/api/agent/messages', { phone, text, agentName: agent.name });
  return messageView(await addMessage(phone, { sender: 'agent', text, agentName: agent.name }));
}

export async function agentRelease(phone, agent, returnToBot) {
  const chat = await loadChat(phone);
  if (!chat) throw notFound('Chat not found.');
  await callBot('POST', '/api/agent/release', { phone, returnToBot: !!returnToBot });
  await db.query(`UPDATE wa_chats SET status = 'closed', unread = 0, updated_at = now() WHERE phone = $1`, [phone]);
  await addMessage(phone, { sender: 'system', text: returnToBot ? `${agent.name} handed the chat back to the bot` : `${agent.name} closed the chat` });
  if (returnToBot) {
    // The bot resumes the open case(s) on this number: owner → bot, escalation tasks closed, fresh ETA promise.
    const { setOwner, resolveTask } = await import('./journeyService.js');
    const open = await db.many(
      `SELECT c.id FROM cases c JOIN customers cu ON cu.id = c.customer_id
        WHERE (c.whatsapp = $1 OR cu.mobile = $1) AND c.owner = 'human' AND c.status NOT IN ('completed','cancelled')`,
      [phone],
    );
    for (const { id } of open) {
      for (const t of await db.many(`SELECT id FROM case_tasks WHERE case_id = $1 AND kind = 'escalation' AND status <> 'done'`, [id])) {
        await resolveTask(t.id, agent, { resolution: 'Handed back to the bot from live chat' }).catch(() => {});
      }
      await setOwner(id, 'bot', agent).catch((e) => log.warn(`[bot] hand back ${id} failed: ${e.message}`));
    }
  }
  return chatView(await loadChat(phone));
}

export async function agentAssist(phone) {
  const r = await callBot('GET', `/api/agent/assist/${phone}`);
  await db.query('UPDATE wa_chats SET summary = $2, suggested_reply = $3, updated_at = now() WHERE phone = $1', [phone, r?.summary || null, r?.suggestedReply || null]);
  await pushChat(phone);
  return { summary: r?.summary || '', suggestedReply: r?.suggestedReply || '', engine: r?.engine || null };
}

export async function markRead(phone) {
  await db.query('UPDATE wa_chats SET unread = 0 WHERE phone = $1', [phone]);
  await pushChat(phone);
}
