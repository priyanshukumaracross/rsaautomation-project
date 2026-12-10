// Channel facade: enforces WhatsApp limits, records the message in the conversation, and delivers
// it through Tata Tele (or logs it when WHATSAPP_DRY_RUN / TTBS not configured).
//
// Normalized outbound message types:
//   { type: 'text', text }
//   { type: 'buttons', text, buttons: [{ id, title }] }                 ≤3 buttons, title ≤20
//   { type: 'list', text, button, rows: [{ id, title, description }] }  ≤10 rows, title ≤24, desc ≤72
//   { type: 'location_request', text }
//   { type: 'template', template: { name, params }, text, buttons }     outside the 24h window
import { config } from '../config.js';
import { getDb, save } from '../lib/store.js';
import { clip, uid } from '../lib/util.js';
import { log } from '../lib/log.js';
import * as tata from './tatatele.js';

// Test hook: lets tests capture outbound messages.
const listeners = new Set();
export const onOutbound = (fn) => (listeners.add(fn), () => listeners.delete(fn));

function enforceLimits(msg) {
  const m = { ...msg, text: clip(msg.text || '', msg.type === 'text' ? 4096 : 1024) };
  if (m.buttons) m.buttons = m.buttons.slice(0, 3).map((b) => ({ id: b.id, title: clip(b.title, 20) }));
  if (m.rows) m.rows = m.rows.slice(0, 10).map((r) => ({ id: r.id, title: clip(r.title, 24), description: r.description ? clip(r.description, 72) : '' }));
  if (m.button) m.button = clip(m.button, 20);
  return m;
}

export function recordMessage(phone, entry) {
  const s = getDb().sessions[phone];
  if (!s) return;
  s.history.push(entry);
  if (s.history.length > 200) s.history.splice(0, s.history.length - 200);
  s.updatedAt = entry.at;
  save();
}

/** Web channel: hand the message to the RSA API, which pushes it to the customer's chat app. */
async function deliverWeb(phone, entry) {
  if (!config.web.outboundUrl) throw new Error('RSA_API_URL (WEB_OUTBOUND_URL) not set — web chat replies cannot be delivered');
  const res = await fetch(config.web.outboundUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(config.web.apiKey ? { authorization: `Bearer ${config.web.apiKey}` } : {}) },
    body: JSON.stringify({ phone, entry: { ...entry, mode: getDb().sessions[phone]?.mode || 'bot' } }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`web delivery ${res.status}`);
}

/** sender: 'bot' | 'agent' */
export async function send(phone, msg, { sender = 'bot', agentName = null } = {}) {
  const m = enforceLimits(msg);
  const entry = { id: uid('m_'), direction: 'out', sender, agentName, msg: m, at: new Date().toISOString(), delivery: 'dry_run' };
  if (getDb().sessions[phone]?.channel === 'web') {
    try {
      await deliverWeb(phone, entry);
      entry.delivery = 'sent';
    } catch (err) {
      entry.delivery = 'failed';
      entry.error = err.message;
      log(phone, 'web', 'delivery failed', err.message);
    }
  } else if (!config.tata.dryRun) {
    try {
      await tata.send(phone, m);
      entry.delivery = 'sent';
    } catch (err) {
      entry.delivery = 'failed';
      entry.error = err.message;
      log(phone, 'whatsapp', 'send failed', err.message);
    }
  } else {
    log(phone, 'whatsapp', `DRY RUN → ${m.type}`, m);
  }
  recordMessage(phone, entry);
  for (const fn of listeners) fn(phone, entry);
  return entry;
}

export const sendText = (phone, text, opts) => send(phone, { type: 'text', text }, opts);
export const sendButtons = (phone, text, buttons, opts) => send(phone, { type: 'buttons', text, buttons }, opts);
export const sendList = (phone, text, button, rows, opts) => send(phone, { type: 'list', text, button, rows }, opts);
export const requestLocation = (phone, text) => send(phone, { type: 'location_request', text });
export const sendTemplate = (phone, name, params, text, buttons) => send(phone, { type: 'template', template: { name, params }, text, buttons });
