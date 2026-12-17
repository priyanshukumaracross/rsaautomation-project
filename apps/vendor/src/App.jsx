import { useEffect, useRef, useState } from 'react';
import { EVENTS, SLA } from '@rsa/shared';
import { useV, ACTIVE, urg } from './store.js';
import { connectSocket, setUnauthorizedHandler } from './lib/api.js';
import { SND } from './lib/sound.js';
import { i18nWatch, setLangValue, getLang } from './lib/i18n.js';
import { startTracking } from './lib/tracking.js';
import { Ic, SheetHost, ToastHost, BannerHost, StatusBadge, cd, useNow } from './ui/kit.jsx';
import { CallHost, wireRings } from './ui/IncomingCall.jsx';
import { Login, Home, Cases, CaseDetail, Alerts, Profile, openPendingOffer } from './screens/main.jsx';
import { Job } from './screens/job.jsx';
import { Vcrf, Report } from './screens/vcrf.jsx';
import { SERVICES } from '@rsa/shared';
import { acceptTotal, acceptWarn, acceptTimerOn, dispatchWarn, win, awaitingMovement } from './lib/sla.js';

const SCREENS = { login: Login, home: Home, job: Job, cases: Cases, case: CaseDetail, alerts: Alerts, profile: Profile, vcrf: Vcrf, report: Report };
const NAV_SCREENS = ['home', 'cases', 'alerts', 'profile', 'case'];

function useClock() {
  const [t, setT] = useState('');
  useEffect(() => {
    const f = () => { const d = new Date(); setT(`${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`); };
    f();
    const i = setInterval(f, 20000);
    return () => clearInterval(i);
  }, []);
  return t;
}

export default function App() {
  const s = useV();
  const { screen, params, token } = s;
  const sock = useRef(null);
  const clock = useClock();
  const [booted, setBooted] = useState(false);
  const [needUnlock, setNeedUnlock] = useState(false);

  /* boot: restore session, language, listeners */
  useEffect(() => {
    setLangValue(getLang());
    i18nWatch();
    setUnauthorizedHandler(() => {
      useV.getState().logout();
      useV.getState().set({ sessionExpired: true });
    });
    const unlock = () => { if (SND.locked) { SND.unlock(); setNeedUnlock(false); } };
    document.addEventListener('pointerdown', unlock, { capture: true });
    const onPop = () => useV.getState().popNav();
    window.addEventListener('popstate', onPop);
    try { history.replaceState({ v: 1 }, ''); } catch {}
    (async () => {
      const st = useV.getState();
      if (st.token) {
        try {
          let session = null;
          try { session = JSON.parse(localStorage.getItem('aa_vendor_session') || 'null'); } catch {}
          st.set({ session: session || { at: Date.now(), until: Date.now() + 12 * 3600e3, rem: false } });
          await st.loadAll();
          useV.getState().go('home');
          openPendingOffer();
          setNeedUnlock(true);
        } catch {
          useV.getState().logout();
        }
      }
      setBooted(true);
    })();
    return () => {
      document.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  /* realtime */
  useEffect(() => {
    if (!token) return;
    const so = connectSocket(token);
    sock.current = so;
    so.on(EVENTS.CASE_UPDATE, (c) => {
      const st = useV.getState();
      const prev = st.cases.find((x) => x.assignmentId === c.assignmentId);
      st.upsertCase(c);
      if (prev && prev.status !== 'cancelled' && c.status === 'cancelled') {
        if (['accept_timeout', 'dispatch_timeout'].includes(c.cancel)) SND.bad();
      }
    });
    so.on(EVENTS.CASE_LOCATION, (p) => useV.getState().applyLocation(p));
    so.on(EVENTS.VENDOR_ALARM, async (al) => {
      const st = useV.getState();
      const { api } = await import('./lib/api.js');
      const c = await api.get(`/api/vendor/cases/${al.caseId}`).catch(() => null);
      if (c) st.upsertCase(c);
      if (al.type === 'not_moving') {
        SND.alarmDispatch();
        const left = Math.max(0, new Date(al.reassignAt).getTime() - Date.now());
        st.showBanner('warn', 'Vehicle not moving', `${al.caseId}: start driving now — the case will be reassigned in ${win(left)}.`, al.caseId);
        try { if (window.Notification && Notification.permission === 'granted') new Notification('Vehicle not moving', { body: `${al.caseId}: start driving now or the case will be reassigned.`, icon: '/icon-192.png', requireInteraction: true }); } catch {}
      } else if (al.type === 'moving') {
        SND.done();
        st.showToast('Vehicle is moving — the customer can see you on the way.', 'nav');
      }
    });
    so.on(EVENTS.NOTIFICATION, (n) => {
      const st = useV.getState();
      st.pushNotif(n);
      const onIt = st.screen === 'job' && st.params.id === n.caseId;
      if (!onIt && n.kind !== 'new') st.showBanner(n.kind, n.title, n.body, n.caseId);
      try { if (window.Notification && Notification.permission === 'granted' && document.hidden) new Notification(n.title, { body: n.body, icon: '/icon-192.png' }); } catch {}
    });
    so.on(EVENTS.VENDOR_OFFER, async ({ caseId }) => {
      SND.newCase();
      const { api } = await import('./lib/api.js');
      try {
        const c = await api.get(`/api/vendor/cases/${caseId}`);
        const st = useV.getState();
        st.upsertCase(c);
        const cur = st.screen === 'job' && st.params.id ? st.cases.find((x) => x.id === st.params.id) : null;
        const busy = cur && ACTIVE.includes(cur.status) && cur.status !== 'offered';
        if (!busy && !['vcrf'].includes(st.screen)) st.go('job', { id: caseId });
        else st.showBanner('new', 'New case assigned', `${SERVICES[c.svc].short} · ${c.vehicle.make} ${c.vehicle.model} · ${c.distKm} km away. Accept within ${win(acceptTotal(c))}.`, caseId);
      } catch {}
    });
    wireRings(so);
    let first = true;
    so.on('connect', () => { if (!first) useV.getState().loadAll().catch(() => {}); first = false; });
    const stop = startTracking(() => sock.current);
    const onVis = () => document.visibilityState === 'visible' && useV.getState().token && useV.getState().loadAll().catch(() => {});
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
      so.disconnect();
    };
  }, [token]);

  /* SLA alarms (deadlines are enforced by the server; this only warns) */
  const warned = useRef({});
  useEffect(() => {
    if (!token) return;
    const i = setInterval(() => {
      const st = useV.getState();
      const now = Date.now();
      for (const c of st.cases) {
        const k = c.assignmentId;
        const here = st.screen === 'job' && st.params.id === c.id;
        if (c.status === 'offered' && acceptTimerOn()) {
          const rem = c.acceptDeadline - now;
          if (rem <= acceptWarn(c) && rem > 0 && !warned.current[`a${k}`]) {
            warned.current[`a${k}`] = 1;
            SND.alarmAccept();
            const sec = Math.ceil(rem / 1000);
            if (!here) st.showBanner('warn', `Only ${sec} seconds left!`, `Only ${sec} seconds remaining! Please accept or reject this case immediately.`, c.id);
          }
          if (rem <= 10000 && rem > 0) SND.tick();
        } else if (c.status === 'accepted') {
          const rem = c.dispatchDeadline - now;
          if (rem <= dispatchWarn(c) && rem > 0 && !warned.current[`d${k}`]) {
            warned.current[`d${k}`] = 1;
            SND.alarmDispatch();
            const sec = Math.ceil(rem / 1000);
            if (!here) st.showBanner('warn', `URGENT: ${sec} seconds left to dispatch`, `Only ${sec} seconds remaining to dispatch the vehicle. Failure to dispatch within the stipulated time will result in the case being reassigned to another service partner.`, c.id);
          }
          if (rem <= 10000 && rem > 0) SND.tick();
        } else if (awaitingMovement(c) && c.stallWarnedAt) {
          // Vehicle not moving after dispatch: keep sounding every 15 s until it moves or is reassigned.
          const last = warned.current[`m${k}`] || 0;
          if (now - last >= 15000) {
            warned.current[`m${k}`] = now;
            SND.alarmDispatch();
          }
        }
      }
    }, 1000);
    return () => clearInterval(i);
  }, [token]);

  if (!booted) return <div className="stage"><div className="device app" id="device"><div className="view" id="view" /></div></div>;
  const Screen = SCREENS[token ? screen : 'login'] || Home;
  const c = screen === 'job' ? s.cases.find((x) => x.id === params.id) : null;
  const dark = (screen === 'job' && c && (c.status === 'offered' || c.status === 'accepted')) || screen === 'login' || screen === 'profile' || !token;
  const blue = screen === 'home';
  const green = screen === 'job' && c?.status === 'completed';
  const sbBg = dark ? '#0B1220' : blue ? 'var(--blue)' : green ? '#0E7A55' : screen === 'job' ? 'var(--map-land)' : 'var(--bg)';
  const sbFg = dark || blue || green ? '#fff' : 'var(--ink)';
  return (
    <div className="stage">
      <div className="device app" id="device">
        <div className="sbar" id="sbar" style={{ '--sbar-bg': sbBg, '--sbar-fg': sbFg }}><span id="clock">{clock}</span><span className="isl" /><span className="ic">
          <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx="1" /><rect x="5" y="5" width="3" height="7" rx="1" /><rect x="10" y="2.5" width="3" height="9.5" rx="1" /><rect x="15" y="0" width="3" height="12" rx="1" /></svg>
          <svg width="26" height="12" viewBox="0 0 26 12" fill="none" stroke="currentColor"><rect x=".5" y=".5" width="22" height="11" rx="3" /><rect x="2.5" y="2.5" width="15" height="7" rx="1.5" fill="currentColor" stroke="none" /><path d="M24.5 4v4" strokeLinecap="round" /></svg></span></div>
        <div className="view" id="view">
          {s.sessionExpired && screen === 'login' && <div className="note bad" style={{ margin: 12 }}><Ic n="lock" c="s" /><span>Your session has expired for security. Log in again — any running case timers continued on the server.</span></div>}
          <Screen p={params || {}} />
        </div>
        {token && NAV_SCREENS.includes(screen) && <Nav />}
        {token && ['cases', 'alerts', 'profile', 'case'].includes(screen) && <CaseBar />}
        <div id="ovl"><SheetHost /><BannerHost />{token && <CallHost />}
          {needUnlock && SND.locked && <button className="snd-unlock" onClick={() => { SND.unlock(); setNeedUnlock(false); }}><Ic n="sound" c="s" /><span>Tap to turn on sound alerts for new cases</span></button>}
        </div>
        <ToastHost />
      </div>
    </div>
  );
}

function Nav() {
  const s = useV();
  const unread = s.notifs.filter((x) => !x.read).length;
  const act = s.cases.filter((c) => ACTIVE.includes(c.status)).length;
  const it = [['home', 'home', 'Home'], ['cases', 'list', 'Cases'], ['alerts', 'bell', 'Alerts'], ['profile', 'user', 'Profile']];
  return (
    <nav className="nav" id="nav" aria-label="Main">
      {it.map(([k, i, l]) => (
        <button key={k} className={s.screen === k || (k === 'cases' && s.screen === 'case') ? 'on' : ''} onClick={() => s.go(k)} aria-label={l}>
          <Ic n={i} />{l}
          {k === 'alerts' && unread > 0 && <span className="cnt">{unread}</span>}
          {k === 'cases' && act > 0 && <span className="cnt" style={{ background: 'var(--orange)', color: 'var(--ink)' }}>{act}</span>}
        </button>
      ))}
    </nav>
  );
}

function CaseBar() {
  const s = useV();
  useNow(1000);
  const c = s.cases.filter((x) => ACTIVE.includes(x.status)).sort((a, b) => urg(a) - urg(b))[0];
  if (!c) return null;
  const sub = c.status === 'offered' ? (acceptTimerOn() ? `New case · accept within ${cd(c.acceptDeadline - Date.now())}` : 'New case · tap to review') : c.status === 'accepted' ? `Dispatch within ${cd(c.dispatchDeadline - Date.now())}` : null;
  return (
    <div className="case-bar" id="caseBar" onClick={() => s.go('job', { id: c.id })}>
      <span className="lv" /><div className="grow"><b>{SERVICES[c.svc].short} · {c.vehicle.reg}</b><br /><span>{sub || <><StatusBadge c={c} /> · {c.id.slice(-4)}</>}</span></div>
      <span className="go">{c.status === 'offered' ? 'Respond' : 'Open'}</span>
    </div>
  );
}
