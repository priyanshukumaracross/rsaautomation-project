// Hand-off to your live-chat system. While mode === 'agent' the bot stays silent and forwards every
// customer message; agents reply through the bot's /api/agent/* endpoints (src/index.js).
import { save } from '../lib/store.js';
import { log } from '../lib/log.js';
import { getCategory } from '../data/catalogue.js';
import { crm } from '../integrations/crm.js';
import { notifyLiveChat } from '../integrations/liveChat.js';
import * as wa from '../channels/whatsapp.js';
import * as ai from '../ai/index.js';
import { getSession, setMode, setStage, transcriptOf } from './sessions.js';
import { t } from './i18n.js';

async function contextOf(s) {
  const customer = s.customerId ? await crm.getCustomer(s.customerId).catch(() => null) : null;
  const vehicle = customer?.vehicles.find((v) => v.registration === s.vehicleReg);
  return {
    customer: customer ? { id: customer.id, name: customer.name, phone: customer.phone } : null,
    whatsappNumber: s.phone,
    verified: s.verified,
    vehicle: vehicle ? { registration: vehicle.registration, makeModel: vehicle.makeModel, plan: vehicle.policy?.plan, policyStatus: vehicle.policy?.status, validTill: vehicle.policy?.validTill } : null,
    draft: {
      category: getCategory(s.draft.categoryCode)?.en || null,
      summary: s.draft.summary,
      answers: s.draft.answers,
      location: s.draft.location,
      emergency: s.draft.emergency,
    },
    lastCaseId: s.lastCaseId,
    handoffReason: s.handoff?.reason || null,
    language: s.lang,
  };
}

/** AI copilot for agents: summary + suggested reply (also sent with the hand-off). */
export async function assist(phone) {
  const s = getSession(phone);
  const context = await contextOf(s);
  const r = await ai.agentAssist({ transcript: transcriptOf(s), context, lang: s.lang });
  return { summary: r.summary, suggestedReply: r.suggestedReply, engine: r.engine, context };
}

/** Hand-off reason → the journey's escalation trigger (Build Summary → "Escalate immediately"). */
export function triggerFor(reason) {
  const r = String(reason || '');
  if (/^Agent takeover/.test(r)) return 'agent';
  if (/EMERGENCY|unsafe|unwell|112|injur/i.test(r)) return 'not_safe';
  if (/abus|upset|L-A-S-T|frustrated/i.test(r)) return 'abusive_or_distressed';
  if (/understand/i.test(r)) return 'not_understood_twice';
  if (/legal|police|threat|social media|medical/i.test(r)) return 'legal_medical_police';
  if (/OTP verification failed|Could not find customer/i.test(r)) return 'verification_failed';
  if (/CRM case creation failed/i.test(r)) return 'system';
  if (/misconduct|extra money|compensation/i.test(r)) return 'customer_request';
  return 'customer_request';
}

/** Open case on this number → it is escalated in the CRM too (owner = human, summary card, human queue). */
async function escalateOpenCase(s, reason, priority) {
  if (!s.customerId) return;
  const open = await crm.listOpenCases(s.customerId).catch(() => []);
  const c = open.find((x) => x.caseId === s.lastCaseId) || open[0];
  if (!c) return; // no case: the live-chat inbox entry is the human queue
  await crm.escalate({ caseId: c.caseId, phone: s.phone, trigger: triggerFor(reason), reason, priority });
  log(s.phone, 'handoff', `case ${c.caseId} escalated in the CRM (${triggerFor(reason)})`);
}

export async function createHandoff(s, reason, { notifyCustomer = true, priority = false, escalate = true } = {}) {
  if (s.mode === 'agent') return;
  s.handoff = { reason, at: new Date().toISOString(), agentName: null };
  setMode(s, 'agent');
  log(s.phone, 'handoff', reason);
  if (notifyCustomer) await wa.sendText(s.phone, t(s.lang, 'handoffQueued'));
  const a = await assist(s.phone).catch(() => null);
  await notifyLiveChat({
    event: 'handoff.created',
    phone: s.phone,
    customer: a?.context.customer || null,
    reason,
    priority: priority || s.draft.emergency,
    summary: a?.summary || null,
    suggestedReply: a?.suggestedReply || null,
    transcript: transcriptOf(s),
    context: a?.context || null,
    at: s.handoff.at,
  }).catch((err) => log(s.phone, 'handoff', 'live chat webhook failed', err.message));
  if (escalate) await escalateOpenCase(s, reason, priority || s.draft.emergency).catch((err) => log(s.phone, 'handoff', 'CRM escalation failed', err.message));
}

/** Customer wrote while with an agent → forward to the live-chat system. */
export async function forwardToAgent(s, msg) {
  await notifyLiveChat({ event: 'customer.message', phone: s.phone, message: msg, at: new Date().toISOString() }).catch((err) =>
    log(s.phone, 'handoff', 'forward failed', err.message),
  );
}

// ── Called by your live-chat system (via src/index.js) ──

export async function agentJoined(phone, agentName) {
  const s = getSession(phone);
  if (s.mode !== 'agent') await createHandoff(s, 'Agent takeover', { notifyCustomer: false });
  s.handoff.agentName = agentName;
  save();
  return wa.sendText(phone, t(s.lang, 'agentJoined', { agent: agentName }));
}

export async function agentMessage(phone, text, agentName) {
  const s = getSession(phone);
  if (s.mode !== 'agent') throw new Error('Conversation is not with an agent — call /api/agent/join first');
  return wa.sendText(phone, text, { sender: 'agent', agentName: agentName || s.handoff?.agentName });
}

export async function release(phone, { returnToBot = false } = {}) {
  const s = getSession(phone);
  if (s.mode !== 'agent') return;
  s.handoff = null;
  setMode(s, 'bot');
  setStage(s, 'idle');
  log(phone, 'handoff', returnToBot ? 'returned to bot' : 'closed by agent');
  if (returnToBot) {
    return wa.sendButtons(phone, t(s.lang, 'backToBot'), [
      { id: 'MENU_REGISTER', title: t(s.lang, 'btnRegister') },
      { id: 'MENU_TRACK', title: t(s.lang, 'btnTrack') },
    ]);
  }
  return wa.sendText(phone, t(s.lang, 'agentClosed'));
}
