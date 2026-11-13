import { useEffect, useRef, useState } from 'react';
import { EVENTS } from '@rsa/shared';
import { useApp, sel } from './store.js';
import { api, connectSocket, setUnauthorizedHandler } from './lib/api.js';
import { Ic, SheetHost, ToastHost, BannerHost } from './ui/kit.jsx';
import { startRequest } from './actions.jsx';
import { Splash, Login, Otp, Verify } from './screens/auth.jsx';
import { Home, Notifs, homeStatusBar } from './screens/home.jsx';
import { Plans, Plan, Benefits, Usage, Renew, Renewed } from './screens/plans.jsx';
import { Services, CaseSummary, caseStatusBar } from './screens/services.jsx';
import { ReqVehicle, ReqIssue, ReqLocation, ReqConfirm, ReqError, Created } from './screens/request.jsx';
import { Track } from './screens/track.jsx';
import { Viewer, VcrfList } from './screens/docs.jsx';
import { Profile, Vehicle, Help, Legal } from './screens/profile.jsx';

const W = '#fff';
/** Screen registry — same flags as the prototype (nav, tab, status bar tint, auth). */
const SCREENS = {
  splash: { C: Splash, auth: true, sbar: W },
  login: { C: Login, auth: true, sbar: W },
  otp: { C: Otp, auth: true, sbar: W },
  verify: { C: Verify, auth: true },
  home: { C: Home, nav: true, tab: 'home', sbar: homeStatusBar },
  notifs: { C: Notifs },
  plans: { C: Plans, nav: true, tab: 'plans' },
  plan: { C: Plan },
  benefits: { C: Benefits },
  usage: { C: Usage },
  services: { C: Services, nav: true, tab: 'services' },
  case: { C: CaseSummary, sbar: caseStatusBar },
  reqVehicle: { C: ReqVehicle },
  reqIssue: { C: ReqIssue },
  reqLocation: { C: ReqLocation },
  reqConfirm: { C: ReqConfirm },
  reqError: { C: ReqError },
  created: { C: Created },
  track: { C: Track, sbar: ['var(--map-land)', 'var(--ink)'] },
  renew: { C: Renew },
  renewed: { C: Renewed },
  viewer: { C: Viewer, sbar: ['#141922', '#fff'] },
  vcrfList: { C: VcrfList },
  profile: { C: Profile, nav: true, tab: 'profile' },
  vehicle: { C: Vehicle },
  help: { C: Help },
  legal: { C: Legal, auth: true },
};

function useClock() {
  const fmt = () => new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s?(am|pm)/i, '');
  const [t, setT] = useState(fmt);
  useEffect(() => {
    const i = setInterval(() => setT(fmt()), 20000);
    return () => clearInterval(i);
  }, []);
  return t;
}

export default function App() {
  const s = useApp();
  const { screen, params, token, online } = s;
  const def = SCREENS[screen] || SCREENS.home;
  const clock = useClock();
  const sockRef = useRef(null);

  /* ---------- boot ---------- */
  useEffect(() => {
    setUnauthorizedHandler(() => {
      const st = useApp.getState();
      st.logout();
      st.go('login', { expired: true }, { replace: true });
    });
    const t = setTimeout(async () => {
      const st = useApp.getState();
      if (!st.token) return st.go('login', {}, { replace: true });
      try {
        await st.loadMe();
        useApp.getState().go('home', {}, { replace: true });
        if (sel.active(useApp.getState())) setTimeout(() => useApp.getState().showToast('Your assistance request is still in progress.', 'info'), 300);
      } catch (e) {
        if (e.status !== 401) {
          useApp.getState().go('home', {}, { replace: true });
          useApp.getState().showToast(e.message, 'wifiOff');
        }
      }
    }, 1300);
    const onPop = () => useApp.getState().popNav();
    const on = () => useApp.getState().setOnline(true);
    const off = () => useApp.getState().setOnline(false);
    window.addEventListener('popstate', onPop);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    try {
      history.replaceState({ rsa: true }, '');
    } catch {}
    return () => {
      clearTimeout(t);
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  /* ---------- after OTP verify: load data, then home ---------- */
  useEffect(() => {
    if (screen !== 'verify') return;
    let cancelled = false;
    Promise.all([useApp.getState().loadMe(), new Promise((r) => setTimeout(r, 900))])
      .then(() => {
        if (cancelled) return;
        const st = useApp.getState();
        st.set({ stack: [] });
        st.go('home', {}, { replace: true });
        if (sel.active(st)) setTimeout(() => useApp.getState().showToast('Welcome back. Your assistance request is still in progress.', 'info'), 300);
      })
      .catch((e) => !cancelled && useApp.getState().showToast(e.message, 'alert'));
    return () => {
      cancelled = true;
    };
  }, [screen]);

  /* ---------- realtime ---------- */
  useEffect(() => {
    if (!token) return;
    const sock = connectSocket(token);
    sockRef.current = sock;
    sock.on(EVENTS.CASE_UPDATE, (c) => useApp.getState().upsertCase(c));
    sock.on(EVENTS.CASE_LOCATION, (p) => useApp.getState().applyLocation(p));
    sock.on(EVENTS.NOTIFICATION, (n) => {
      const st = useApp.getState();
      st.pushNotif(n);
      if (!n.caseId) st.loadMe().catch(() => {}); // plan issued / cap changed in the CRM
      const live = n.caseId && st.cases.find((c) => c.id === n.caseId && c.state === 'active');
      if (st.screen === 'track' && live) return; // the tracking screen already shows it
      st.showBanner(n.title, n.body, () => {
        const s2 = useApp.getState();
        const c = s2.cases.find((x) => x.id === n.caseId);
        if (c?.state === 'active') s2.go('track');
        else if (c) s2.go('case', { id: c.id });
        else s2.go('notifs');
      });
    });
    let first = true;
    sock.on('connect', () => {
      if (!first) useApp.getState().loadMe().catch(() => {}); // catch up after a reconnect
      first = false;
    });
    sock.on('connect_error', (e) => {
      if (e.message === 'unauthorized') useApp.getState().logout();
    });
    const onVis = () => document.visibilityState === 'visible' && useApp.getState().token && useApp.getState().loadMe().catch(() => {});
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      sock.disconnect();
    };
  }, [token]);

  /* ---------- notifications list ---------- */
  useEffect(() => {
    if (screen === 'notifs') {
      s.loadNotifs().catch(() => {});
      s.markRead();
    }
  }, [screen]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- completion: move from tracking to the summary ---------- */
  const active = sel.active(s);
  useEffect(() => {
    if (active) {
      if (s.lastActiveId !== active.id) s.set({ lastActiveId: active.id });
      return;
    }
    const last = s.lastActiveId && s.cases.find((c) => c.id === s.lastActiveId);
    if (!last || last.state === 'active') return;
    if (last.state === 'done' && useApp.getState().screen === 'track') {
      const t = setTimeout(() => {
        const st = useApp.getState();
        if (st.screen === 'track') {
          st.set({ stack: [], lastActiveId: null });
          st.go('case', { id: last.id, fresh: true }, { replace: true });
        }
      }, 2200);
      return () => clearTimeout(t);
    }
    if (last.state === 'cancelled' && useApp.getState().screen === 'track') {
      s.set({ lastActiveId: null });
      s.tab('home');
    }
  }, [active?.id, active?.state, s.cases]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- status bar tint ---------- */
  const sb = typeof def.sbar === 'function' ? def.sbar(s) : Array.isArray(def.sbar) ? def.sbar : [def.sbar || 'var(--bg)', 'var(--ink)'];
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    const c = String(sb[0]).startsWith('var(') ? getComputedStyle(document.documentElement).getPropertyValue(sb[0].slice(4, -1)).trim() : sb[0];
    if (meta && c) meta.setAttribute('content', c);
  }, [sb[0]]); // eslint-disable-line react-hooks/exhaustive-deps

  const Screen = def.C;
  const showOffline = !online && !def.auth && screen !== 'viewer' && screen !== 'splash';
  return (
    <div className="stage">
      <div className="device app" id="device" style={{ '--sbar-bg': sb[0], '--sbar-fg': sb[1] }}>
        <div className="sbar" id="sbar"><span id="clock">{clock}</span><span className="isl" /><span className="ic">
          <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx="1" /><rect x="5" y="5" width="3" height="7" rx="1" /><rect x="10" y="2.5" width="3" height="9.5" rx="1" /><rect x="15" y="0" width="3" height="12" rx="1" /></svg>
          <svg width="26" height="12" viewBox="0 0 26 12" fill="none" stroke="currentColor"><rect x=".5" y=".5" width="22" height="11" rx="3" /><rect x="2.5" y="2.5" width="15" height="7" rx="1.5" fill="currentColor" stroke="none" /><path d="M24.5 4v4" strokeLinecap="round" /></svg>
        </span></div>
        <div className="view" id="view">
          {showOffline && <div className="offline"><Ic n="wifiOff" c="s" /><span>You're offline. Showing info from {s.lastSync}.</span></div>}
          <div className="fade-in" key={screen + JSON.stringify(params?.id || params?.plan || '')} style={{ minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
            <Screen p={params || {}} />
          </div>
        </div>
        {def.nav && <BottomNav cur={def.tab} />}
        <div id="ovl"><SheetHost /></div>
        <ToastHost />
        <BannerHost />
      </div>
    </div>
  );
}

function BottomNav({ cur }) {
  const s = useApp();
  const live = !!sel.active(s);
  const item = (k, icn, l) => (
    <button className={cur === k ? 'on' : ''} onClick={() => s.tab(k)} aria-current={cur === k ? 'page' : 'false'}><Ic n={icn} /><span>{l}</span></button>
  );
  return (
    <nav className="nav" id="nav" aria-label="Main">
      {item('home', 'home', 'Home')}
      {item('plans', 'shield', 'My Plans')}
      <button className={`nav-help ${live ? 'live' : ''}`} onClick={() => (live ? s.go('track') : startRequest())} aria-label={live ? 'Track your assistance' : 'Get roadside help'}>
        <span className="fab"><Ic n={live ? 'nav' : 'tow'} /></span><span>{live ? 'Track' : 'Get help'}</span>
      </button>
      {item('services', 'list', 'My Services')}
      {item('profile', 'user', 'Profile')}
    </nav>
  );
}

export { api };
