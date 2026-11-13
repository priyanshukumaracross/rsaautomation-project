/**
 * App state (zustand). Mirrors the prototype's `S` object, but the data comes from the API
 * and live updates arrive over Socket.IO.
 */
import { create } from 'zustand';
import { api, tokenStore } from './lib/api.js';

const nowStr = () => new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toUpperCase();

export const useApp = create((set, get) => ({
  /* ---------------- navigation (stack, like the prototype) ---------------- */
  screen: 'splash',
  params: {},
  stack: [],
  go(screen, params = {}, opts = {}) {
    const s = get();
    if (!opts.replace && s.screen && s.screen !== 'splash') {
      set({ stack: [...s.stack, { screen: s.screen, params: s.params }] });
      try {
        history.pushState({ rsa: true }, '');
      } catch {}
    }
    set({ screen, params, sheet: null });
    scrollTop();
  },
  /** Back from UI controls — goes through history so the hardware back button stays in sync. */
  back() {
    if (get().stack.length) history.back();
    else get().go('home', {}, { replace: true });
  },
  /** Called from popstate. */
  popNav() {
    const s = get();
    if (s.sheet) {
      set({ sheet: null });
      try {
        history.pushState({ rsa: true }, '');
      } catch {}
      return;
    }
    const prev = s.stack[s.stack.length - 1];
    if (prev) set({ screen: prev.screen, params: prev.params, stack: s.stack.slice(0, -1), sheet: null });
    else if (s.token && s.screen !== 'home') set({ screen: 'home', params: {}, sheet: null });
    scrollTop();
  },
  tab(t) {
    set({ stack: [], screen: t, params: {}, sheet: null });
    scrollTop();
  },

  /* ---------------- overlays ---------------- */
  sheet: null, // { node, locked }
  openSheet(node, opts = {}) {
    set({ sheet: { node, locked: !!opts.locked, key: Math.random() } });
  },
  closeSheet() {
    set({ sheet: null });
  },
  toast: null,
  showToast(msg, icon = 'check') {
    set({ toast: { msg, icon, key: Date.now() } });
  },
  banner: null,
  showBanner(title, body, onTap) {
    set({ banner: { title, body, onTap, key: Date.now() } });
  },

  /* ---------------- session ---------------- */
  token: tokenStore.get(),
  mobile: '',
  loaded: false,
  user: null,
  vehicles: [],
  plans: [],
  cases: [],
  notifs: [],
  unread: 0,
  lastSync: nowStr(),
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  setOnline(online) {
    set(online ? { online, lastSync: nowStr() } : { online });
  },

  setToken(token) {
    tokenStore.set(token);
    set({ token });
  },
  logout() {
    tokenStore.set(null);
    set({ token: null, user: null, vehicles: [], plans: [], cases: [], notifs: [], unread: 0, loaded: false, stack: [], screen: 'login', params: {}, sheet: null, req: null });
  },

  async loadMe() {
    const me = await api.get('/api/customer/me');
    const cur = get().vehicle;
    const vehicle = me.vehicles.find((v) => v.id === cur) ? cur : me.vehicles.find((v) => usableFrom(v, me.plans))?.id || me.vehicles[0]?.id || null;
    set({ user: me.user, vehicles: me.vehicles, plans: me.plans, cases: me.cases, unread: me.unread, loaded: true, vehicle, lastSync: nowStr() });
    return me;
  },
  async loadNotifs() {
    const notifs = await api.get('/api/customer/notifications');
    set({ notifs });
  },
  async markRead() {
    set({ unread: 0 });
    api.post('/api/customer/notifications/read').catch(() => {});
  },

  /** Live case update from the server (socket) or an API response. */
  upsertCase(c) {
    const s = get();
    const prev = s.cases.find((x) => x.id === c.id);
    const cases = prev ? s.cases.map((x) => (x.id === c.id ? { ...x, ...c } : x)) : [c, ...s.cases];
    set({ cases });
    // Plan usage changes when a case finishes or is cancelled.
    if (!prev || prev.state !== c.state) s.loadMe().catch(() => {});
  },
  applyLocation(p) {
    set({ cases: get().cases.map((x) => (x.id === p.caseId ? { ...x, partnerLoc: p.loc, eta: p.eta ?? x.eta, distanceKm: p.distanceKm ?? x.distanceKm, ...(p.route ? { partnerRoute: p.route } : {}) } : x)) });
  },
  pushNotif(n) {
    set({ notifs: [n, ...get().notifs.filter((x) => x.id !== n.id)], unread: get().unread + 1 });
  },

  /* ---------------- UI state ---------------- */
  vehicle: null, // selected vehicle on Home
  req: null, // request-assistance draft
  setReq(patch) {
    set({ req: { ...get().req, ...patch } });
  },
  filter: 'all',
  fVehicle: 'all',
  fType: 'all',
  fDate: 'all',
  planTab: 'rsa',
  set: (patch) => set(patch),
}));

function scrollTop() {
  requestAnimationFrame(() => {
    const v = document.getElementById('view');
    if (v) v.scrollTop = 0;
  });
}

function usableFrom(v, plans) {
  const p = plans.find((x) => x.id === v.planId);
  return p && p.status === 'active' && p.remaining > 0;
}

/* ---------------- selectors / domain helpers ---------------- */
export const sel = {
  active: (s) => s.cases.find((c) => c.state === 'active') || null,
  vehicleById: (s, id) => s.vehicles.find((v) => v.id === id),
  planById: (s, id) => s.plans.find((p) => p.id === id),
};
export const vName = (v) => (v ? `${v.make} ${v.model}` : '');
export const planOf = (s, v) => (v ? s.plans.find((p) => p.id === v.planId) : null);
export const usable = (s, v) => {
  const p = planOf(s, v);
  return !!p && p.status === 'active' && p.remaining > 0;
};
export const renewable = (s, p) => !!p && p.status === 'expired' && p.current;
export const maskMobile = (m) => `+91 ••••• •${String(m || '').slice(-4)}`;
export const greet = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
