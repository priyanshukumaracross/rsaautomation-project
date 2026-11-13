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
    set({ token: null, user: null, cases: {}, vendors: {}, events: [], kpis: null });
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

  toast: null,
  showToast(msg, kind = 'ok') {
    set({ toast: { msg, kind, key: Date.now() } });
  },
  set: (p) => set(p),
}));
