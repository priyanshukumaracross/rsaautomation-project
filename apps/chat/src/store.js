import { create } from 'zustand';
import { api, tokenStore } from './lib/api.js';

const uid = () => `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
const TYPING_MS = 30000;
let typingTimer = null;

export const useChat = create((set, get) => ({
  token: tokenStore.get(),
  me: null, // { first, mobile }
  messages: [], // { id, direction: 'in'|'out', sender, agentName, msg, at, pending?, failed? }
  loaded: false,
  available: true,
  voice: false, // in-app voice call with the AI agent is set up on the API
  ring: null, // Across Assist is calling (partner confirmed / revised ETA): { id, caseId, purpose, data, expiresAt }
  typing: false,
  mode: 'bot', // bot | agent
  agentName: null,
  activeCase: null,
  connected: false,
  sheet: null, // list message being chosen from
  error: '',

  login(token) {
    tokenStore.set(token);
    set({ token });
  },
  logout() {
    tokenStore.set(null);
    set({ token: null, me: null, messages: [], loaded: false, activeCase: null, typing: false });
  },

  async load() {
    const [profile, h, st, rg] = await Promise.all([
      api.get('/api/customer/me'), api.get('/api/chat/history'), api.get('/api/chat/status').catch(() => ({})), api.get('/api/chat/rings').catch(() => ({})),
    ]);
    // History from the assistant: 'in' = customer → bot. In this UI the customer's own messages are "out".
    const messages = (h.history || []).map((x) => ({ ...x, direction: x.direction === 'in' ? 'out' : 'in' }));
    const lastAgent = [...messages].reverse().find((m) => m.sender === 'agent');
    set({
      me: profile.user,
      activeCase: profile.active || null,
      messages,
      loaded: true,
      available: h.available !== false,
      voice: !!st.voice,
      ...(rg.rings?.[0] && !get().ring ? { ring: rg.rings[0] } : {}),
      mode: h.mode || 'bot',
      agentName: h.mode === 'agent' ? lastAgent?.agentName || 'Agent' : null,
    });
  },

  /** A message from the assistant or an agent (socket). */
  receive(m) {
    if (get().messages.some((x) => x.id && x.id === m.id)) return;
    clearTimeout(typingTimer);
    const patch = { messages: [...get().messages, { ...m, direction: 'in' }], typing: false };
    // The assistant reports who owns the conversation (bot | agent) with every message.
    if (m.mode === 'agent') Object.assign(patch, { mode: 'agent', agentName: m.sender === 'agent' ? m.agentName || 'Agent' : get().agentName || 'Agent' });
    else if (m.mode === 'bot') Object.assign(patch, { mode: 'bot', agentName: null });
    // The assistant often sends 2–3 messages in a row: keep "typing…" briefly between them.
    if (m.sender === 'bot' && m.mode !== 'agent') {
      patch.typing = true;
      typingTimer = setTimeout(() => set({ typing: false }), 1200);
    }
    set(patch);
  },

  /** Socket: { ring } starts ringing, { cancelled: id } stops it (answered elsewhere, expired, partner arrived). */
  onRing(m) {
    if (m?.ring && m.ring.expiresAt > Date.now()) set({ ring: m.ring });
    else if (m?.cancelled && get().ring?.id === m.cancelled) set({ ring: null });
  },
  declineRing() {
    const r = get().ring;
    set({ ring: null });
    if (r) api.post(`/api/chat/rings/${r.id}/decline`, {}).catch(() => {});
  },

  setCase(c) {
    const cur = get().activeCase;
    if (c.state === 'active') set({ activeCase: c });
    else if (cur?.id === c.id) set({ activeCase: { ...c } }); // keep the final state visible
  },

  /** Sends a customer message; shows it immediately with a clock, then ✓✓. */
  async send(body, preview) {
    const id = uid();
    const local = { id, direction: 'out', sender: 'customer', msg: preview, at: new Date().toISOString(), pending: true };
    clearTimeout(typingTimer);
    set({ messages: [...get().messages, local], typing: get().mode === 'bot', error: '' });
    typingTimer = setTimeout(() => set({ typing: false }), TYPING_MS);
    try {
      await api.post('/api/chat/messages', { ...body, id });
      set({ messages: get().messages.map((m) => (m.id === id ? { ...m, pending: false } : m)) });
    } catch (e) {
      clearTimeout(typingTimer);
      set({ typing: false, error: e.message, messages: get().messages.map((m) => (m.id === id ? { ...m, pending: false, failed: true } : m)) });
    }
  },
  sendText(text) {
    const t = text.trim();
    if (t) return get().send({ type: 'text', text: t }, { type: 'text', text: t });
  },
  sendReply(replyId, title) {
    return get().send({ type: 'reply', replyId, text: title }, { type: 'reply', replyId, text: title });
  },
  sendLocation(loc) {
    return get().send({ type: 'location', location: loc }, { type: 'location', location: loc });
  },

  set: (p) => set(p),
}));
