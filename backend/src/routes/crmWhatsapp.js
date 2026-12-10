/** CRM → WhatsApp live chat (bot hand-offs). Mounted at /api/crm/whatsapp. */
import { Router } from 'express';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { requireRole } from '../lib/auth.js';
import { parse, z } from '../lib/validate.js';
import { badRequest, notFound } from '../lib/errors.js';
import { normalizeMobile, isIndianMobile } from '@rsa/shared';
import * as bot from '../services/botService.js';

const r = Router();
r.use(requireRole('crm'));
const agent = (req) => ({ sub: req.auth.sub, name: req.auth.name || 'Agent' });
const phoneParam = (req) => {
  const p = normalizeMobile(req.params.phone);
  if (!isIndianMobile(p)) throw badRequest('Invalid phone number.');
  return p;
};

r.get('/status', async (_req, res) => {
  if (!bot.botConfigured()) return res.json({ connected: false, reason: 'BOT_URL is not set on the API' });
  try {
    const h = await fetch(`${config.bot.url}/health`, { signal: AbortSignal.timeout(5000) }).then((x) => x.json());
    res.json({ connected: true, ai: h.ai, whatsapp: h.whatsapp });
  } catch (e) {
    res.json({ connected: false, reason: `Bot not reachable (${e.message})` });
  }
});

r.get('/chats', async (req, res) => {
  const status = ['waiting', 'active', 'closed'].includes(req.query.status) ? req.query.status : null;
  const rows = await db.many(
    `SELECT ch.*, (SELECT text FROM wa_messages m WHERE m.phone = ch.phone ORDER BY id DESC LIMIT 1) AS last_text
       FROM wa_chats ch ${status ? 'WHERE ch.status = $1' : "WHERE ch.status <> 'closed' OR ch.last_message_at > now() - interval '2 days'"}
      ORDER BY (ch.status = 'waiting') DESC, ch.priority DESC, ch.last_message_at DESC LIMIT 200`,
    status ? [status] : [],
  );
  res.json(rows.map(bot.chatView));
});

r.get('/chats/:phone', async (req, res) => {
  const phone = phoneParam(req);
  const chat = await bot.loadChat(phone);
  if (!chat) throw notFound('No WhatsApp conversation with this number yet.');
  const [messages, openCases] = await Promise.all([
    db.many('SELECT * FROM wa_messages WHERE phone = $1 ORDER BY id DESC LIMIT 300', [phone]),
    db.many(`SELECT id, status, issue, created_at FROM cases WHERE (whatsapp = $1 OR customer_id = $2) ORDER BY created_at DESC LIMIT 5`, [phone, chat.customer_id || 0]),
  ]);
  await bot.markRead(phone);
  res.json({ chat: { ...bot.chatView(chat), unread: 0 }, messages: messages.reverse().map(bot.messageView), cases: openCases });
});

r.post('/chats/:phone/join', async (req, res) => res.json(await bot.agentJoin(phoneParam(req), agent(req))));

r.post('/chats/:phone/messages', async (req, res) => {
  const { text } = parse(z.object({ text: z.string().trim().min(1).max(4000) }), req.body);
  res.json(await bot.agentSend(phoneParam(req), agent(req), text));
});

r.post('/chats/:phone/release', async (req, res) => {
  const { returnToBot } = parse(z.object({ returnToBot: z.boolean().optional() }), req.body || {});
  res.json(await bot.agentRelease(phoneParam(req), agent(req), returnToBot));
});

// Full assistant conversation for a number (case view → "Claim intimation").
r.get('/conversation/:phone', async (req, res) => {
  if (!bot.botConfigured()) return res.json({ available: false, history: [] });
  const h = await bot.callBot('GET', `/api/sessions/${phoneParam(req)}/history?limit=200`);
  res.json({ available: true, channel: h.channel, history: h.history });
});

r.get('/chats/:phone/assist', async (req, res) => res.json(await bot.agentAssist(phoneParam(req))));

export default r;
