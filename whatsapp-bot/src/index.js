// Across Assist WhatsApp bot — HTTP entry point.
//   Public:   GET/POST /webhooks/tatatele      (Tata Tele inbound messages)
//   Internal: /api/*  (x-api-key = INTEGRATION_API_KEY) — called by your CRM / vendor app / live chat
import express from 'express';
import { config } from './config.js';
import { flush, getDb } from './lib/store.js';
import { phone10 } from './lib/util.js';
import * as tata from './channels/tatatele.js';
import { handleInbound } from './bot/engine.js';
import { notifyCaseEvent, notifyCustomer } from './bot/caseEvents.js';
import { caseSummary } from './ai/index.js';
import * as handoff from './bot/handoff.js';
import { getSession } from './bot/sessions.js';
import { reloadKnowledge } from './ai/knowledge.js';

export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => res.json({ ok: true, ai: config.ai.mode, whatsapp: config.tata.dryRun ? 'dry_run' : 'tatatele' }));

// ── Tata Tele webhook ─────────────────────────────────────────────────────────
app.get('/webhooks/tatatele', (req, res) => {
  // Meta-style verification handshake — confirm TTBS's mechanism.
  if (config.tata.verifyToken && req.query['hub.verify_token'] === config.tata.verifyToken) return res.send(req.query['hub.challenge']);
  res.sendStatus(config.tata.verifyToken ? 403 : 200);
});

app.post('/webhooks/tatatele', (req, res) => {
  if (!tata.verifyWebhook(req)) return res.sendStatus(401);
  res.sendStatus(200); // acknowledge immediately; providers retry slow webhooks
  for (const m of tata.parseInbound(req.body)) {
    const p = phone10(m.from);
    if (p.length === 10) getSession(p).channel = 'whatsapp'; // replies go back where the customer wrote
    handleInbound(m).catch((err) => console.error('webhook handling failed:', err));
  }
});

// ── Integration API ───────────────────────────────────────────────────────────
app.use('/api', (req, res, next) => {
  if (!config.integrationApiKey) {
    if (process.env.NODE_ENV === 'production') return res.status(503).json({ error: 'INTEGRATION_API_KEY not configured' });
    return next();
  }
  return req.get('x-api-key') === config.integrationApiKey ? next() : res.status(401).json({ error: 'unauthorized' });
});

const wrap = (fn) => async (req, res) => {
  try {
    res.json((await fn(req)) ?? { ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};
const phoneOf = (v) => {
  const p = phone10(v);
  if (p.length !== 10) throw new Error('valid phone is required');
  return p;
};

// CRM / vendor app → customer status updates
app.post('/api/case-events', wrap((req) => notifyCaseEvent(req.body || {})));

// Automation journey (RSA API → customer): call-drop recovery, location link while the customer is on the call
app.post('/api/notify', wrap((req) => notifyCustomer(req.body || {})));
app.post('/api/location-request', wrap((req) => notifyCustomer({ ...(req.body || {}), kind: 'location_request' })));
// AI case summary for the human agent (Claude when configured; null → the API keeps its rules summary)
app.post('/api/case-summary', wrap((req) => caseSummary({ card: req.body?.card || {} })));

// Live-chat system → customer
app.post('/api/agent/join', wrap((req) => handoff.agentJoined(phoneOf(req.body?.phone), req.body?.agentName || 'Agent')));
app.post('/api/agent/messages', wrap((req) => {
  const text = String(req.body?.text || '').trim();
  if (!text) throw new Error('text is required');
  return handoff.agentMessage(phoneOf(req.body?.phone), text, req.body?.agentName);
}));
app.post('/api/agent/release', wrap((req) => handoff.release(phoneOf(req.body?.phone), { returnToBot: Boolean(req.body?.returnToBot) })));
app.get('/api/agent/assist/:phone', wrap((req) => handoff.assist(phoneOf(req.params.phone))));

// In-house chat app (via the RSA API, which has already authenticated the customer by OTP)
app.post('/api/web/inbound', wrap((req) => {
  const b = req.body || {};
  const phone = phoneOf(b.phone);
  if (!['text', 'reply', 'location'].includes(b.type)) throw new Error('type must be text, reply or location');
  if (b.type === 'text' && !String(b.text || '').trim()) throw new Error('text is required');
  if (b.type === 'location' && !(Number.isFinite(b.location?.lat) && Number.isFinite(b.location?.lng))) throw new Error('location.lat/lng required');
  const s = getSession(phone);
  if (s.channel !== 'web') {
    s.channel = 'web';
    flush();
  }
  // Processed in order per number; the replies arrive through the web channel.
  handleInbound({
    from: phone,
    msgId: String(b.msgId || '').slice(0, 80) || null,
    type: b.type,
    text: String(b.text || '').slice(0, 2000),
    replyId: b.replyId ? String(b.replyId).slice(0, 200) : undefined,
    location: b.type === 'location' ? { lat: b.location.lat, lng: b.location.lng, address: b.location.address || null } : undefined,
    profileName: b.profileName || null,
  }).catch((err) => console.error('web inbound failed:', err));
  return { ok: true };
}));

// Conversation history (chat app on open; CRM case view)
app.get('/api/sessions/:phone/history', wrap((req) => {
  const phone = phoneOf(req.params.phone);
  const s = getDb().sessions[phone];
  if (!s) return { history: [], mode: 'bot', channel: null };
  const limit = Math.min(300, Number(req.query.limit) || 150);
  return {
    channel: s.channel || 'whatsapp',
    mode: s.mode,
    stage: s.stage,
    lang: s.lang,
    history: s.history.slice(-limit).map((h, i) => ({ id: h.id || `h${i}_${h.at}`, direction: h.direction, sender: h.sender, agentName: h.agentName || null, msg: h.msg, at: h.at })),
  };
}));

app.post('/api/knowledge/reload', wrap(() => ({ chunks: reloadKnowledge() })));

if (process.env.NODE_ENV !== 'test') {
  const server = app.listen(config.port, () => {
    console.log(`${config.brand.name} WhatsApp bot on :${config.port}`);
    console.log(`  AI: ${config.ai.mode}${config.ai.mode === 'claude' ? ` (${config.ai.model}, effort ${config.ai.effort})` : ' (keyword rules — set ANTHROPIC_API_KEY for Claude)'}`);
    console.log(`  WhatsApp: ${config.tata.dryRun ? 'DRY RUN (TATA_WA_URL not set)' : `${config.tata.baseUrl}${config.tata.sendPath} (${config.tata.format})`}   CRM: ${config.crm.baseUrl || 'NOT SET'}`);
    if (process.env.NODE_ENV === 'production' && !config.tata.webhookSecret) console.warn('  ⚠ TATA_WEBHOOK_SECRET is not set — inbound WhatsApp webhooks are REFUSED in production.');
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      flush();
      server.close();
      process.exit(0);
    });
  }
}
