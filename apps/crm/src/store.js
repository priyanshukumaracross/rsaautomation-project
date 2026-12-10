import { create } from 'zustand';
import { api, tokenStore } from './lib/api.js';

const USER_KEY = 'aa_crm_user';
const readUser = () => {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
  } catch {
    return null;
  }
};

export const useCrm = create((set, get) => ({
  token: tokenStore.get(),
  user: readUser(),
  login(token, user) {
    tokenStore.set(token);
    try {
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch {}
    set({ token, user });
  },
  logout() {
    tokenStore.set(null);
    try {
      localStorage.removeItem(USER_KEY);
    } catch {}
    set({ token: null, user: null, cases: {}, vendors: {}, events: [], kpis: null, waChats: {}, waMessages: {}, tasks: {} });
  },

  /* live data */
  connected: false,
  kpis: null,
  cases: {}, // active (and recently touched) cases by id
  vendors: {},
  events: [],
  async loadDashboard() {
    const d = await api.get('/api/crm/dashboard');
    set({
      kpis: d.kpis,
      cases: Object.fromEntries(d.cases.map((c) => [c.id, c])),
      vendors: Object.fromEntries(d.vendors.map((v) => [v.id, v])),
      events: d.events,
    });
  },
  upsertCase(c) {
    set({ cases: { ...get().cases, [c.id]: { ...(get().cases[c.id] || {}), ...c } } });
  },
  applyLocation(p) {
    const c = get().cases[p.caseId];
    if (!c) return;
    set({ cases: { ...get().cases, [p.caseId]: { ...c, partnerLoc: p.loc, eta: p.eta ?? c.eta, distanceKm: p.distanceKm ?? c.distanceKm, ...(p.route ? { partnerRoute: p.route } : {}) } } });
  },
  upsertVendor(v) {
    const cur = get().vendors[v.id] || {};
    set({ vendors: { ...get().vendors, [v.id]: { ...cur, ...v, partial: undefined } } });
  },
  pushEvent(e) {
    set({ events: [e, ...get().events].slice(0, 300) });
  },

  /* WhatsApp live chat (bot hand-offs) */
  waChats: {}, // by phone
  waMessages: {}, // phone → messages (only for chats opened in this session)
  async loadWaChats() {
    const list = await api.get('/api/crm/whatsapp/chats');
    set({ waChats: Object.fromEntries(list.map((c) => [c.phone, c])) });
  },
  applyWa({ chat, message }) {
    if (chat) set({ waChats: { ...get().waChats, [chat.phone]: { ...(get().waChats[chat.phone] || {}), ...chat } } });
    if (message && chat && get().waMessages[chat.phone]) {
      const cur = get().waMessages[chat.phone];
      if (!cur.some((m) => m.id === message.id)) set({ waMessages: { ...get().waMessages, [chat.phone]: [...cur, message] } });
    }
  },
  setWaMessages(phone, list) {
    set({ waMessages: { ...get().waMessages, [phone]: list } });
  },

  /* Automation journey: human queue (escalations, safety, low CSAT…) */
  tasks: {}, // by id
  async loadTasks(status = 'open') {
    const list = await api.get(`/api/crm/journey/tasks?status=${status}`);
    set({ tasks: { ...(status === 'open' ? Object.fromEntries(Object.entries(get().tasks).filter(([, t]) => t.status === 'done')) : get().tasks), ...Object.fromEntries(list.map((t) => [t.id, t])) } });
  },
  upsertTask(t) {
    set({ tasks: { ...get().tasks, [t.id]: { ...(get().tasks[t.id] || {}), ...t } } });
  },

  toast: null,
  showToast(msg, kind = 'ok') {
    set({ toast: { msg, kind, key: Date.now() } });
  },
  set: (p) => set(p),
}));
