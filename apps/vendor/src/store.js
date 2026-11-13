import { create } from 'zustand';
import { api, tokenStore } from './lib/api.js';

export const ACTIVE = ['offered', 'accepted', 'dispatched', 'enroute', 'reached', 'todrop', 'atdrop'];
export const INPROG = ['dispatched', 'enroute', 'reached', 'todrop', 'atdrop'];

export const useV = create((set, get) => ({
  /* navigation */
  screen: 'login',
  params: {},
  go(screen, params = {}) {
    if (screen !== 'login' && !get().token) screen = 'login';
    const cur = get();
    if (cur.screen !== screen || JSON.stringify(cur.params) !== JSON.stringify(params)) {
      try {
        history.pushState({ v: 1 }, '');
      } catch {}
    }
    set({ screen, params, sheet: null });
    requestAnimationFrame(() => {
      const v = document.getElementById('view');
      if (v) v.scrollTop = 0;
    });
  },
  /** Hardware back: close sheets, then go "up" to home. */
  popNav() {
    const s = get();
    if (s.sheet) return set({ sheet: null });
    if (s.screen === 'vcrf') return set({ screen: 'job', params: { id: s.params.id } });
    if (s.screen === 'report' || s.screen === 'case') return set({ screen: 'cases', params: {} });
    if (s.screen !== 'home' && s.screen !== 'login') return set({ screen: 'home', params: {} });
  },

  /* overlays */
  sheet: null,
  openSheet(node) {
    set({ sheet: { node, key: Math.random() } });
  },
  closeSheet() {
    set({ sheet: null });
  },
  toast: null,
  showToast(msg, icon = 'check') {
    set({ toast: { msg, icon, key: Date.now() } });
  },
  banner: null,
  showBanner(kind, title, body, caseId) {
    set({ banner: { kind, title, body, caseId, key: Date.now() } });
  },

  /* session */
  token: tokenStore.get(),
  vendor: null,
  session: null,
  cases: [],
  notifs: [],
  online: true,
  setToken(token, session) {
    tokenStore.set(token);
    set({ token, session, sessionExpired: false });
    try {
      session ? localStorage.setItem('aa_vendor_session', JSON.stringify(session)) : localStorage.removeItem('aa_vendor_session');
    } catch {}
  },
  logout() {
    tokenStore.set(null);
    try {
      localStorage.removeItem('aa_vendor_session');
    } catch {}
    set({ token: null, vendor: null, session: null, cases: [], notifs: [], screen: 'login', params: {}, sheet: null });
  },
  async loadAll() {
    const [vendor, cases, notifs] = await Promise.all([api.get('/api/vendor/me'), api.get('/api/vendor/cases'), api.get('/api/vendor/notifications')]);
    set({ vendor, cases, notifs, online: vendor.online });
    return vendor;
  },
  upsertCase(c) {
    const cases = get().cases;
    const i = cases.findIndex((x) => x.assignmentId === c.assignmentId);
    if (i >= 0) {
      const next = cases.slice();
      next[i] = { ...cases[i], ...c };
      set({ cases: next });
    } else set({ cases: [c, ...cases] });
  },
  applyLocation(p) {
    set({ cases: get().cases.map((c) => (c.id === p.caseId && INPROG.includes(c.status) ? { ...c, partnerLoc: p.loc, liveKm: p.distanceKm ?? c.liveKm, liveEta: p.eta ?? c.liveEta, ...(p.route ? { partnerRoute: p.route } : {}) } : c)) });
  },
  pushNotif(n) {
    set({ notifs: [n, ...get().notifs.filter((x) => x.id !== n.id)] });
  },

  /* ui state */
  ui: { period: 'today', seg: 'active', cperiod: 'all', cf: null, q: '', dsp: {}, dspTried: {}, justDone: null, gpsMode: (() => { try { return localStorage.getItem('aa_vendor_gps') || 'device'; } catch { return 'device'; } })(), simSpeed: 1 },
  setUi(patch) {
    set({ ui: { ...get().ui, ...patch } });
  },
  set: (p) => set(p),
}));

/** Latest assignment of a case for this partner (a case can be re-offered to the same partner by the CRM). */
export const myCase = (s, id) => s.cases.filter((c) => c.id === id).sort((a, b) => b.assignmentId - a.assignmentId)[0];
export const urg = (c) => (c.status === 'offered' ? c.acceptDeadline - Date.now() : c.status === 'accepted' ? 1e9 + c.dispatchDeadline - Date.now() : 2e9);
