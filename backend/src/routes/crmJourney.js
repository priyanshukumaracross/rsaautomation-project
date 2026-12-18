/** CRM — automation journey: human queue, AI case summary, bot/human ownership, KPIs. */
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole } from '../lib/auth.js';
import { parse, z } from '../lib/validate.js';
import { notFound } from '../lib/errors.js';
import * as journey from '../services/journeyService.js';
import { callsOfCase, recordingAudio, recordings } from '../services/recordingService.js';
import { log } from '../lib/logger.js';
import { decideLesson, learningOverview } from '../services/learningService.js';

const r = Router();
r.use(requireRole('crm'));
const user = (req) => ({ sub: req.auth.sub, name: req.auth.name });

r.get('/tasks', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['open', 'done', 'all']).default('open') }), req.query);
  res.json(await journey.listTasks({ status }));
});
r.post('/tasks/:id/take', async (req, res) => res.json(await journey.takeTask(Number(req.params.id), user(req))));
r.post('/tasks/:id/resolve', async (req, res) => {
  const b = parse(z.object({ resolution: z.string().trim().max(500).default(''), handBack: z.boolean().default(false) }), req.body || {});
  res.json(await journey.resolveTask(Number(req.params.id), user(req), b));
});

r.get('/cases/:id/summary', async (req, res) => {
  const c = await db.one('SELECT ai_summary FROM cases WHERE id = $1', [req.params.id]);
  if (!c) throw notFound('Case not found.');
  res.json(c.ai_summary || (await journey.refreshSummary(req.params.id)));
});
r.post('/cases/:id/summary', async (req, res) => res.json(await journey.refreshSummary(req.params.id, req.body?.trigger || null)));

r.post('/cases/:id/owner', async (req, res) => {
  const { owner } = parse(z.object({ owner: z.enum(['bot', 'human']) }), req.body);
  await journey.setOwner(req.params.id, owner, user(req));
  res.json({ ok: true });
});
r.post('/cases/:id/escalate', async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  res.json(await journey.escalate(req.params.id, { trigger: 'agent', reason, actor: `crm:${req.auth.sub}`, notifyCustomer: false }));
});

r.get('/cases/:id/interactions', async (req, res) => {
  res.json(await db.many(
    `SELECT id, channel, direction, started_at, ended_at, duration_sec, summary, sentiment, intent, drop_flag, recording_url, transcript, meta
       FROM interactions WHERE case_id = $1 ORDER BY started_at`,
    [req.params.id],
  ));
});

r.get('/kpis', async (req, res) => {
  const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }), req.query);
  res.json(await journey.kpis({ days }));
});

// Call recordings: per case, all cases, and the audio itself (proxied, so the provider key stays here).
r.get('/cases/:id/calls', async (req, res) => res.json(await callsOfCase(req.params.id)));
r.get('/recordings', async (req, res) => {
  const b = parse(z.object({ q: z.string().trim().max(80).default(''), page: z.coerce.number().int().min(0).max(5000).default(0), unlinked: z.enum(['true', 'false']).default('false') }), req.query);
  res.json(await recordings({ ...b, unlinked: b.unlinked === 'true' }));
});
r.get('/recordings/:id/audio', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw notFound('There is no recording for this call.');
  const audio = await recordingAudio(id);
  log.info(`[recordings] call ${id} opened by crm:${req.auth.sub}`);
  res.setHeader('content-type', audio.headers.get('content-type') || 'audio/mpeg');
  res.setHeader('cache-control', 'private, no-store');
  await pipeline(Readable.fromWeb(audio.body), res).catch(() => res.destroy()); // listener left / provider cut off mid-way
});

// Bot learning: calls the quality check flagged + lessons waiting for approval.
r.get('/learning', async (req, res) => {
  const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }), req.query);
  res.json(await learningOverview({ days }));
});
r.post('/learning/lessons/:id', async (req, res) => {
  const b = parse(z.object({ status: z.enum(['approved', 'rejected']), scenario: z.string().trim().max(200).optional(), handling: z.string().trim().max(300).optional() }), req.body || {});
  res.json(await decideLesson(Number(req.params.id), b, req.auth.name || String(req.auth.sub)));
});

export default r;
