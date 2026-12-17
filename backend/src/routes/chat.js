/**
 * In-house AI chat app (apps/chat) → AI assistant (whatsapp-bot, "web" channel).
 * The customer is authenticated here (OTP login), so the bot receives a verified number. Replies come back through
 * POST /api/bot/outbound and reach the browser as EVENTS.CHAT_MESSAGE on the customer's socket room.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { db } from '../db/index.js';
import { requireRole } from '../lib/auth.js';
import { parse, z } from '../lib/validate.js';
import { notFound } from '../lib/errors.js';
import { callBot, botConfigured } from '../services/botService.js';
import { startCustomerWebCall, webCallsReady } from '../services/voiceService.js';
import { pendingRings, declineRing } from '../services/ringService.js';

const r = Router();
r.use(requireRole('customer'));

async function me(req) {
  const cu = await db.one('SELECT id, mobile, first_name FROM customers WHERE id = $1', [req.auth.sub]);
  if (!cu) throw notFound('Account not found.');
  return cu;
}

r.get('/status', (_req, res) => res.json({ available: botConfigured(), voice: webCallsReady('customer') }));

r.get('/history', async (req, res) => {
  const cu = await me(req);
  if (!botConfigured()) return res.json({ available: false, history: [] });
  const h = await callBot('GET', `/api/sessions/${cu.mobile}/history?limit=150`);
  res.json({ available: true, mode: h.mode, history: h.history });
});

const send = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), id: z.string().max(80).optional(), text: z.string().trim().min(1).max(2000) }),
  z.object({ type: z.literal('reply'), id: z.string().max(80).optional(), replyId: z.string().min(1).max(200), text: z.string().max(200).optional() }),
  z.object({
    type: z.literal('location'), id: z.string().max(80).optional(),
    location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), address: z.string().max(300).optional() }),
  }),
]);

// A person types slowly; this only stops scripts from flooding the AI.
const limiter = rateLimit({ windowMs: 60_000, limit: 40, keyGenerator: (req) => `chat:${req.auth?.sub}`, standardHeaders: true, legacyHeaders: false });

r.post('/messages', limiter, async (req, res) => {
  const cu = await me(req);
  const m = parse(send, req.body);
  const msgId = m.id || `web_${crypto.randomUUID()}`;
  await callBot('POST', '/api/web/inbound', { phone: cu.mobile, msgId, profileName: cu.first_name || null, ...m });
  res.json({ ok: true, id: msgId });
});

// In-browser voice call with the AI agent (ElevenLabs). Every call costs voice minutes: a few per 10 minutes is plenty.
const callLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 6, keyGenerator: (req) => `voice:${req.auth?.sub}`, standardHeaders: true, legacyHeaders: false });
const callBody = z.object({
  lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(), accuracy: z.number().min(0).max(100000).optional(),
  ringId: z.number().int().positive().optional(), // answering "Across Assist calling…" (status update call)
});

r.post('/voice-call', callLimiter, async (req, res) => {
  const b = parse(callBody, req.body || {});
  res.json(await startCustomerWebCall(req.auth.sub, b));
});

// Outbound calls ring inside the chat app (online only): pending rings on (re)load, decline to stop ringing.
r.get('/rings', async (req, res) => res.json({ rings: await pendingRings('customer', req.auth.sub) }));
r.post('/rings/:id/decline', async (req, res) => res.json({ ok: await declineRing(req.params.id, 'customer', req.auth.sub) }));

export default r;
