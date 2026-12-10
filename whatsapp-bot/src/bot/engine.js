// Inbound pipeline (Tata Tele webhook and the in-house chat app): de-duplicate → record → per-number queue → flow.
import { config } from '../config.js';
import { getDb, save } from '../lib/store.js';
import { phone10 } from '../lib/util.js';
import * as wa from '../channels/whatsapp.js';
import { getSession, resetFlow } from './sessions.js';
import { handleCustomer } from './customerFlow.js';
import { t } from './i18n.js';

// Messages from one number are processed strictly in order; different numbers run in parallel.
const queues = new Map();
function enqueue(phone, fn) {
  const next = (queues.get(phone) || Promise.resolve()).then(fn, fn).finally(() => {
    if (queues.get(phone) === next) queues.delete(phone);
  });
  queues.set(phone, next);
  return next;
}

function seen(msgId) {
  if (!msgId) return false;
  const db = getDb();
  if (db.processedMsgIds.includes(msgId)) return true;
  db.processedMsgIds.push(msgId);
  if (db.processedMsgIds.length > 2000) db.processedMsgIds.splice(0, 1000);
  save();
  return false;
}

/** inbound: { from, msgId, type: 'text'|'reply'|'location'|'media', text, replyId, location, media, profileName } */
export function handleInbound(inbound) {
  const phone = phone10(inbound.from);
  if (phone.length !== 10 || seen(inbound.msgId)) return Promise.resolve();

  const s = getSession(phone);
  if (inbound.profileName) s.profileName = inbound.profileName;
  // Idle conversations restart cleanly (identity is kept).
  if (s.mode === 'bot' && s.stage !== 'idle' && Date.now() - Date.parse(s.updatedAt) > config.sessionIdleResetMs) resetFlow(s);

  const msg =
    inbound.type === 'location'
      ? { type: 'location', location: inbound.location }
      : inbound.type === 'reply'
        ? { type: 'reply', text: inbound.text, replyId: inbound.replyId }
        : inbound.type === 'media'
          ? { type: 'media', media: inbound.media, text: inbound.text }
          : { type: 'text', text: inbound.text };
  wa.recordMessage(phone, { id: inbound.msgId || null, direction: 'in', sender: 'customer', msg, at: new Date().toISOString() });

  return enqueue(phone, async () => {
    try {
      await handleCustomer(s, inbound, msg);
    } catch (err) {
      console.error(`flow error for ${phone}:`, err);
      await wa.sendText(phone, t(s.lang, 'error')).catch(() => {});
    }
  });
}
