// Conversation state per WhatsApp number. The backend — not the AI — owns verification, the draft
// case and the stage, so the flow is auditable and cannot be talked around.
import { getDb, save } from '../lib/store.js';
import { uid } from '../lib/util.js';

export const emptyDraft = () => ({
  flowId: uid('flow_'), // CRM Idempotency-Key: one case per registration flow
  categoryCode: null,
  summary: null,
  answers: {},
  location: null,
  emergency: false,
  emergencyNoted: false,
  announced: false,
});

export function getSession(phone) {
  const db = getDb();
  if (!db.sessions[phone]) {
    const now = new Date().toISOString();
    db.sessions[phone] = {
      phone,
      profileName: null,
      lang: 'en',
      langChosen: false, // the customer picks English / Hindi once; the bot then never switches on its own
      channel: 'whatsapp', // whatsapp | web (in-house chat app)
      mode: 'bot', // bot | agent  (agent = your live-chat system owns the conversation)
      stage: 'idle',
      goal: null, // register | track
      customerId: null,
      customerName: null,
      verified: false,
      otp: null,
      lookupFailures: 0,
      vehicleReg: null,
      draft: emptyDraft(),
      pendingField: null,
      outOfScopeCount: 0,
      lastCaseId: null,
      handoff: null, // { reason, at, agentName }
      history: [],
      createdAt: now,
      updatedAt: now,
    };
    save();
  }
  return db.sessions[phone];
}

export function setStage(s, stage) {
  s.stage = stage;
  save();
}

export function setMode(s, mode) {
  s.mode = mode;
  save();
}

/** Start a fresh registration attempt (identity is kept). */
export function resetFlow(s) {
  s.draft = emptyDraft();
  s.pendingField = null;
  s.goal = null;
  s.vehicleReg = null;
  setStage(s, 'idle');
}

/** Plain-text rendering of a message for transcripts / AI context. */
export function messageText(msg) {
  if (!msg) return '';
  switch (msg.type) {
    case 'reply':
      return `[tapped] ${msg.text}`;
    case 'location':
      return `[location] ${msg.location?.address || `${msg.location?.lat},${msg.location?.lng}`}`;
    case 'buttons':
      return `${msg.text}  [${msg.buttons.map((b) => b.title).join(' | ')}]`;
    case 'list':
      return `${msg.text}  [list: ${msg.rows.map((r) => r.title).join(' | ')}]`;
    case 'media':
      return `[${msg.media?.kind}] ${msg.text || ''}`;
    default:
      return msg.text || '';
  }
}

export function recentHistory(s, n = 6) {
  return s.history.slice(-n - 1, -1).map((h) => ({ sender: h.sender, text: messageText(h.msg).slice(0, 300) }));
}

export function transcriptOf(s, n = 40) {
  return s.history
    .slice(-n)
    .map((h) => `${h.sender === 'agent' ? `agent(${h.agentName || ''})` : h.sender}: ${messageText(h.msg)}`)
    .join('\n');
}
