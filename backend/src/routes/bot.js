/**
 * API for the WhatsApp bot (whatsapp-bot/). Server-to-server only, authenticated with BOT_API_KEY
 * (Authorization: Bearer <key> or x-api-key: <key>). Point the bot at it with:
 *   CRM_BASE_URL=<api>/api/bot   CRM_API_KEY=<key>
 *   LIVECHAT_WEBHOOK_URL=<api>/api/bot/livechat   LIVECHAT_API_KEY=<key>
 *   SMS_API_URL=<api>/api/bot/otp   SMS_API_KEY=<key>
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { log } from '../lib/logger.js';
import { normalizeMobile, isIndianMobile, EVENTS } from '@rsa/shared';
import { db } from '../db/index.js';
import { toCustomer } from '../realtime/hub.js';
import * as bot from '../services/botService.js';
import * as cases from '../services/caseService.js';
import { channelFor } from '../services/otpService.js';
import { sendOtpWhatsApp } from '../services/whatsappService.js';
import * as journey from '../services/journeyService.js';
import * as probe from '../services/probeService.js';

const r = Router();

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

r.use((req, _res, next) => {
  if (!config.bot.apiKey) return next(new HttpError(503, 'bot_not_configured', 'BOT_API_KEY is not set on the API.'));
  const h = req.get('authorization') || '';
  const given = h.startsWith('Bearer ') ? h.slice(7) : req.get('x-api-key') || '';
  if (!given || !safeEqual(given.trim(), config.bot.apiKey)) return next(new HttpError(401, 'unauthorized', 'Invalid bot API key.'));
  next();
});

/* ---------- Customers ---------- */
r.get('/customers', async (req, res) => {
  const c = await bot.findCustomerByPhone(req.query.phone);
  if (!c) throw notFound('Customer not found.');
  res.json(c);
});

r.get('/customers/:id', async (req, res) => {
  const c = await bot.getCustomer(req.params.id);
  if (!c) throw notFound('Customer not found.');
  res.json(c);
});

/* ---------- Cases ---------- */
r.post('/cases', async (req, res) => {
  const key = String(req.get('idempotency-key') || '').trim().slice(0, 120);
  if (!key) throw badRequest('Idempotency-Key header is required.');
  const existing = await bot.caseIdForRef(key);
  if (existing) return res.json(await bot.caseForBot(existing));

  const { customerId, source, ...input } = await bot.caseInputFromBot(req.body);
  try {
    const created = await cases.createCase(customerId, { ...input, extRef: key }, { source, actor: `bot:${source}` });
    // Stage 5: the bot confirms the case number AND the promised ETA in the same message.
    await journey.promiseEta(created.id).catch((e) => log.warn(`[bot] ETA promise for ${created.id} failed: ${e.message}`));
    if (input.intake?.emergency) await journey.flagSafety(created.id, { reason: 'Emergency mentioned while booking' }).catch(() => {});
    const pr = input.intake?.probe;
    if (!input.intake?.emergency && (pr?.priority === 'P0' || pr?.priority === 'P1')) await journey.flagSafety(created.id, { reason: `Playbook ${pr.safety.map((x) => x.id).join(', ') || pr.priority}: priority` }).catch(() => {});
    res.status(201).json(await bot.caseForBot(created.id));
  } catch (e) {
    // Two deliveries of the same request raced past the lookup above.
    if (e?.code === '23505') {
      const id = await bot.caseIdForRef(key);
      if (id) return res.json(await bot.caseForBot(id));
    }
    throw e;
  }
});

/* ---------- Playbook probing (same engine as the voice agent and the CRM) ---------- */
r.post('/diagnose', async (req, res) => {
  const b = req.body || {};
  let vehicleId = null;
  if (b.customerId && b.registration) {
    const v = await db.one(`SELECT id FROM vehicles WHERE customer_id = $1 AND upper(regexp_replace(reg, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace($2, '[^A-Za-z0-9]', '', 'g'))`, [Number(b.customerId), String(b.registration)]);
    vehicleId = v?.id || null;
  }
  res.json(await probe.nextStep({ vehicleId, vehicle: b.vehicle || null, answers: b.answers || [], complaint: b.complaint, text: b.text || '', location: !!b.location }));
});

r.get('/cases', async (req, res) => {
  if (!req.query.customerId) throw badRequest('customerId is required.');
  res.json(await bot.listOpenCases(req.query.customerId));
});

r.get('/cases/:id', async (req, res) => {
  const c = await bot.caseForBot(req.params.id);
  if (!c) throw notFound('Case not found.');
  res.json(c);
});

r.patch('/cases/:id', async (req, res) => {
  const b = req.body || {};
  const id = req.params.id;
  if (!(await db.one('SELECT id FROM cases WHERE id = $1', [id]))) throw notFound('Case not found.');
  if (b.rating != null) {
    const rating = Number(b.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw badRequest('rating must be 1-5.');
    await cases.rateCase(id, null, rating);
    await journey.recordCsat(id, { rating });
  }
  if (b.comment) await journey.recordCsat(id, { comment: String(b.comment).slice(0, 1000) });
  if (b.arrived != null) await journey.confirmArrival(id, !!b.arrived);
  if (b.resolved != null) await journey.confirmClosure(id, !!b.resolved);
  if (b.location && (Number.isFinite(b.location.lat) || b.location.address)) {
    await cases.changeLocation(id, null, { line1: String(b.location.address || '').slice(0, 300), landmark: b.location.landmark ?? undefined, lat: b.location.lat ?? null, lng: b.location.lng ?? null });
  }
  if (b.onsiteContact !== undefined || b.language) {
    await db.query('UPDATE cases SET onsite_contact = COALESCE($2, onsite_contact), language = COALESCE($3, language), updated_at = now() WHERE id = $1',
      [id, b.onsiteContact ? normalizeMobile(b.onsiteContact) || String(b.onsiteContact).slice(0, 40) : null, ['en', 'hi'].includes(b.language) ? b.language : null]);
  }
  if (b.cancel) await cases.cancelCase(id, { by: 'customer', actorId: null, reason: String(b.cancel.reason || 'Cancelled by the customer').slice(0, 200) });
  res.json(await bot.caseForBot(id));
});

/* ---------- Automation journey (shared by the WhatsApp bot and the voice orchestrator) ---------- */
// Repeat-caller context: open case state, partner, live + promised ETA, last 3 interactions, opening line.
r.get('/context', async (req, res) => res.json(await journey.contextForPhone(req.query.phone)));

// Stage 2: caller ID (or the number they speak / type) → policy match.
r.post('/verify', async (req, res) => {
  const m = normalizeMobile(req.body?.mobile || req.body?.phone);
  if (!isIndianMobile(m)) return res.json({ match: false, reason: 'invalid_number' });
  const c = await bot.findCustomerByPhone(m);
  if (!c) return res.json({ match: false, reason: 'not_found', last4: m.slice(-4) });
  res.json({ match: true, last4: m.slice(-4), customer: c });
});

r.get('/cases/:id/eta', async (req, res) => {
  const c = await db.one(`SELECT id FROM cases WHERE id = $1`, [req.params.id]);
  if (!c) throw notFound('Case not found.');
  const ctx = await import('../services/broadcast.js').then((m) => m.loadCase(req.params.id));
  res.json(journey.caseState(ctx));
});

r.post('/location-requests', async (req, res) => {
  res.status(201).json(await journey.createLocationRequest({ phone: req.body?.phone, caseId: req.body?.caseId || null, conversationId: req.body?.conversationId || null, lang: req.body?.lang === 'hi' ? 'hi' : 'en' }));
});
r.get('/location-requests/:token', async (req, res) => {
  const lr = await journey.getLocationRequest(req.params.token);
  if (!lr) throw notFound('Location request not found.');
  res.json(lr);
});
// The customer shared a WhatsApp pin while a link was pending → same as tapping the link.
r.post('/location-requests/:token/location', async (req, res) => {
  const l = req.body || {};
  res.json(await journey.receiveLocation(req.params.token, { lat: Number(l.lat), lng: Number(l.lng), address: l.address || null }));
});
r.post('/location-requests/:token/confirm', async (req, res) => res.json(await journey.confirmLocation(req.params.token, { landmark: req.body?.landmark || null })));

r.post('/cases/:id/escalate', async (req, res) => {
  const b = req.body || {};
  res.json(await journey.escalate(req.params.id, { trigger: String(b.trigger || 'customer_request'), reason: String(b.reason || '').slice(0, 300), priority: !!b.priority, actor: `bot:${b.channel || 'whatsapp'}` }));
});
// Escalation before a case exists (verification failed, abuse on the first turn…).
r.post('/escalations', async (req, res) => {
  const b = req.body || {};
  // notify: false when the bot has already told the customer (chat hand-off message).
  if (b.caseId) return res.json(await journey.escalate(b.caseId, { trigger: String(b.trigger || 'customer_request'), reason: String(b.reason || '').slice(0, 300), priority: !!b.priority, notifyCustomer: b.notify !== false, actor: 'bot:chat' }));
  res.json(await journey.escalate(null, { phone: b.phone, trigger: String(b.trigger || 'customer_request'), reason: String(b.reason || '').slice(0, 300), priority: !!b.priority }));
});
r.post('/cases/:id/safety', async (req, res) => res.json(await journey.flagSafety(req.params.id, { reason: String(req.body?.reason || 'Customer is not at a safe place').slice(0, 300) })));
r.post('/safety', async (req, res) => res.json(await journey.flagSafety(req.body?.caseId || null, { phone: req.body?.phone, reason: String(req.body?.reason || 'Customer is not at a safe place').slice(0, 300) })));

r.post('/interactions', async (req, res) => {
  const b = req.body || {};
  const row = await journey.logInteraction({
    extId: b.extId ? String(b.extId).slice(0, 120) : null, caseId: b.caseId || null, phone: b.phone, channel: b.channel, direction: b.direction,
    startedAt: b.startedAt || null, endedAt: b.endedAt || null, durationSec: Number.isFinite(b.durationSec) ? Math.round(b.durationSec) : null,
    transcript: b.transcript || null, recordingUrl: b.recordingUrl || null, summary: b.summary || null, sentiment: b.sentiment || null,
    intent: b.intent || null, dropFlag: !!b.dropFlag, meta: b.meta && typeof b.meta === 'object' ? b.meta : null,
  });
  res.status(201).json({ id: row.id });
});

/* ---------- OTP to the registered number (customer chats from a different WhatsApp number) ---------- */
r.post('/otp', async (req, res) => {
  const to = normalizeMobile(req.body?.to);
  const code = String(req.body?.code || (String(req.body?.text || '').match(/\b\d{4,8}\b/) || [])[0] || '');
  if (!isIndianMobile(to) || !/^\d{4,8}$/.test(code)) throw badRequest('to and code are required.');
  if (channelFor(to) !== 'whatsapp') {
    log.info(`[bot] OTP for demo/dev number ${to.slice(0, 2)}XXXXXX${to.slice(-2)} not sent (OTP_MODE / DEMO_OTP_MOBILES)`);
    return res.json({ ok: true, delivered: false });
  }
  const r2 = await sendOtpWhatsApp(to, code);
  res.json({ ok: true, delivered: true, id: r2.id });
});

/* ---------- In-house chat app: bot/agent message → customer's browser ---------- */
r.post('/outbound', async (req, res) => {
  const phone = normalizeMobile(req.body?.phone);
  const entry = req.body?.entry;
  if (!isIndianMobile(phone) || !entry?.msg) throw badRequest('phone and entry are required.');
  const cu = await db.one('SELECT id FROM customers WHERE mobile = $1', [phone]);
  if (!cu) return res.json({ ok: true, delivered: false });
  toCustomer(cu.id, EVENTS.CHAT_MESSAGE, {
    id: String(entry.id || ''), direction: 'out', sender: entry.sender === 'agent' ? 'agent' : 'bot',
    agentName: entry.agentName || null, msg: entry.msg, at: entry.at || new Date().toISOString(), mode: entry.mode === 'agent' ? 'agent' : 'bot',
  });
  res.json({ ok: true, delivered: true });
});

/* ---------- Live chat (bot → CRM inbox) ---------- */
r.post('/livechat', async (req, res) => {
  res.json(await bot.onLiveChatEvent(req.body || {}));
});

export default r;
