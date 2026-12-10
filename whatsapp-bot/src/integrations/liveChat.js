// Bridge to YOUR live-chat (agent) system. The bot POSTs events to LIVECHAT_WEBHOOK_URL:
//
//   { event: 'handoff.created', phone, customer, reason, priority, summary, suggestedReply, transcript, context }
//   { event: 'customer.message', phone, message: { type, text, location? }, at }
//
// Your live-chat system talks back through the bot's API (src/index.js):
//   POST /api/agent/messages  { phone, text, agentName }   → delivered on WhatsApp
//   POST /api/agent/join      { phone, agentName }         → "agent has joined" message
//   POST /api/agent/release   { phone, returnToBot }       → bot resumes / chat closes
//   GET  /api/agent/assist/:phone                          → AI summary + suggested reply
import { config } from '../config.js';
import { log } from '../lib/log.js';

export async function notifyLiveChat(event) {
  if (!config.liveChat.webhookUrl) {
    log(event.phone, 'handoff', `DEV: LIVECHAT_WEBHOOK_URL not set — ${event.event}`, event.reason || event.message?.text);
    return;
  }
  const res = await fetch(config.liveChat.webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(config.liveChat.apiKey ? { 'x-api-key': config.liveChat.apiKey } : {}) },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Live chat webhook ${res.status}`);
}
