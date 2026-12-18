// Case status updates pushed by the RSA API (CRM / vendor app / journey rules) → WhatsApp / web chat.
//   POST /api/case-events
//   { caseId, phone, status, dealer?: { name, contact, phone, etaMinutes }, vehicleNo?, trackingUrl?, promisedEtaMin?, etaMinutes?, reassigned?, askFeedback? }
// phone = the customer's WhatsApp number (the case is created with `customer.whatsapp`).
// Status: DEALER_ASSIGNED | REASSIGNING | ON_THE_WAY | REACHED | COMPLETED | DELAYED   (case status)
//         ETA_BREACH | ESCALATED | TRACKING_LINK                                      (automation journey)
// Note: if the customer's last message is older than 24h, WhatsApp only allows approved templates —
// send those from your CRM's template flow (or extend this with sendTemplate).
import { phone10 } from '../lib/util.js';
import { log } from '../lib/log.js';
import { save } from '../lib/store.js';
import * as wa from '../channels/whatsapp.js';
import { getSession } from './sessions.js';
import { t } from './i18n.js';
import { createHandoff } from './handoff.js';

export async function notifyCaseEvent({ caseId, phone, status, dealer, vehicleNo, trackingUrl, promisedEtaMin, etaMinutes, reassigned, askFeedback }) {
  const to = phone10(phone);
  if (to.length !== 10 || !caseId || !status) throw new Error('caseId, phone and status are required');
  const s = getSession(to);
  log(to, 'case', `case event ${caseId} → ${status}`);

  switch (status) {
    case 'DEALER_ASSIGNED':
      if (!dealer?.name) throw new Error('dealer.name is required for DEALER_ASSIGNED');
      // The customer hears ONE ETA: what is left of the promise (system ETA + buffer), else the partner's own.
      return wa.sendText(to, t(s.lang, 'dealerAssigned', {
        caseId, dealer: dealer.name, contact: dealer.contact || '-', phone: dealer.phone || '-',
        eta: promisedEtaMin ?? dealer.etaMinutes ?? '-', vehicleNo, trackingUrl,
      }));
    case 'REASSIGNING':
      return wa.sendText(to, t(s.lang, 'reassigning'));
    case 'DELAYED':
      return wa.sendText(to, t(s.lang, 'noDealer'));
    case 'ON_THE_WAY':
      await wa.sendText(to, t(s.lang, 'status_ON_THE_WAY', { caseId }));
      return trackingUrl ? wa.sendText(to, t(s.lang, 'trackingLink', { url: trackingUrl })) : undefined;
    case 'TRACKING_LINK':
      return trackingUrl ? wa.sendText(to, t(s.lang, 'trackingLink', { url: trackingUrl })) : undefined;
    case 'REACHED':
      // Stage 9: confirm the arrival with the customer (geofence + partner swipe are the system's view).
      return wa.sendButtons(to, t(s.lang, 'arrivalQ', { caseId }), [
        { id: `ARRIVED:${caseId}:yes`, title: t(s.lang, 'btnArrivedYes') },
        { id: `ARRIVED:${caseId}:no`, title: t(s.lang, 'btnArrivedNo') },
      ]);
    case 'COMPLETED':
      // The closing call asks (or they already answered): only say it's done, never ask twice.
      if (askFeedback === false) return wa.sendText(to, t(s.lang, 'completedInfo', { caseId }));
      // Stage 10: the customer confirms closure first; the rating (Stage 11) follows a "yes".
      return wa.sendButtons(to, t(s.lang, 'closureQ', { caseId }), [
        { id: `RESOLVED:${caseId}:yes`, title: t(s.lang, 'btnResolvedYes') },
        { id: `RESOLVED:${caseId}:no`, title: t(s.lang, 'btnResolvedNo') },
      ]);
    case 'ETA_BREACH':
      return wa.sendText(to, t(s.lang, 'etaBreach', { eta: etaMinutes ?? null, reassigned: reassigned !== false }));
    case 'ESCALATED':
      return wa.sendText(to, t(s.lang, 'escalated'));
    default:
      throw new Error(`Unsupported status ${status}`);
  }
}

/** Rating list (Stage 11), sent after the customer confirms the job is done. */
export function askRating(s, caseId) {
  return wa.sendList(
    s.phone,
    t(s.lang, 'status_COMPLETED', { caseId }).split('\n\n').pop(),
    t(s.lang, 'rateBtn'),
    [5, 4, 3, 2, 1].map((n) => ({ id: `RATE:${caseId}:${n}`, title: '⭐'.repeat(n), description: t(s.lang, 'ratingWords')[n] })),
  );
}

/** Messages that are not about a case status: call-drop recovery, location link (Stage 3). */
export async function notifyCustomer({ phone, kind, caseId, url, token, lang, channel, reason, priority }) {
  const to = phone10(phone);
  if (to.length !== 10) throw new Error('valid phone is required');
  const s = getSession(to);
  // In-app (web) voice call: follow-ups belong in the in-app chat, not on WhatsApp.
  if (channel === 'web' && s.channel !== 'web') {
    s.channel = 'web';
    save();
  }
  // Someone who has only ever called us: use the call's language until they pick one in chat.
  if (!s.langChosen && (lang === 'hi' || lang === 'en')) s.lang = lang;
  switch (kind) {
    case 'call_dropped':
      log(to, 'case', 'call dropped → recovery message');
      return wa.sendText(to, t(s.lang, s.channel === 'web' ? 'callDroppedWeb' : 'callDropped', { caseId }));
    case 'location_request':
      // A pin shared on WhatsApp while this is pending is forwarded to the CRM as the answer (customerFlow).
      s.locationRequest = { token, expiresAt: Date.now() + 60 * 60_000 };
      save();
      log(to, 'case', 'location link sent (call in progress)');
      return wa.sendText(to, t(s.lang, 'locationLink', { url }));
    case 'handoff':
      // The voice agent escalated (the CRM task already exists): a person continues in the chat.
      await createHandoff(s, String(reason || 'Voice call escalation').slice(0, 300), { notifyCustomer: true, priority: Boolean(priority), escalate: false });
      return { ok: true, mode: s.mode };
    default:
      throw new Error(`Unsupported kind ${kind}`);
  }
}
