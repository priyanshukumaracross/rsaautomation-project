/**
 * Voice bot (ElevenLabs Agents) ↔ CRM.
 *   POST /api/voice/elevenlabs/init        conversation-initiation webhook   header x-voice-secret: VOICE_TOOL_SECRET
 *   POST /api/voice/tools/:name            server (webhook) tools            header x-voice-secret: VOICE_TOOL_SECRET
 *   POST /api/voice/elevenlabs/post-call   post-call webhook                 ElevenLabs-Signature (HMAC, ELEVENLABS_WEBHOOK_SECRET)
 *   GET  /api/voice/status                 what is configured (no secrets)
 * Agent prompt + tool definitions: backend/voice/ (scripts/elevenlabs-setup.mjs creates them).
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { HttpError, notFound } from '../lib/errors.js';
import * as voice from '../services/voiceService.js';

const r = Router();
voice.wireVoice();

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
function requireSecret(req, _res, next) {
  if (!config.voice.toolSecret) return next(new HttpError(503, 'voice_not_configured', 'VOICE_TOOL_SECRET is not set on the API.'));
  const given = req.get('x-voice-secret') || (req.get('authorization') || '').replace(/^Bearer /, '');
  if (!given || !safeEqual(given.trim(), config.voice.toolSecret)) return next(new HttpError(401, 'unauthorized', 'Invalid voice secret.'));
  next();
}

r.get('/status', (_req, res) => {
  const v = config.voice;
  res.json({
    webCalls: voice.webCallsReady('customer'), vendorWebCalls: voice.webCallsReady('vendor'), tools: !!v.toolSecret, postCallWebhook: !!v.webhookSecret, outboundCalls: voice.outboundReady(), vendorCalls: !!(v.vendorAgentId && voice.outboundReady()),
    telephony: v.telephony, persona: v.personaName, toolNames: voice.TOOL_NAMES,
  });
});

r.post('/elevenlabs/init', requireSecret, async (req, res) => res.json(await voice.onInitiation(req.body || {})));

r.post('/tools/:name', requireSecret, async (req, res) => {
  const out = await voice.runTool(req.params.name, req.body || {});
  if (out === null) throw notFound(`Unknown tool ${req.params.name}`);
  res.json(out);
});

r.post('/elevenlabs/post-call', async (req, res) => {
  if (!config.voice.webhookSecret) throw new HttpError(503, 'voice_not_configured', 'ELEVENLABS_WEBHOOK_SECRET is not set on the API.');
  if (!voice.verifySignature(req.get('elevenlabs-signature'), req.rawBody)) throw new HttpError(401, 'bad_signature', 'Invalid ElevenLabs signature.');
  res.json(await voice.onPostCall(req.body || {}));
});

export default r;
