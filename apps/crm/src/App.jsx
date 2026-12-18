import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, NavLink, Navigate, useLocation } from 'react-router-dom';
import { EVENTS } from '@rsa/shared';
import { useCrm } from './store.js';
import { connectSocket, setUnauthorizedHandler } from './lib/api.js';
import { Ic, Toast } from './ui.jsx';
import { Login, Dashboard, Events } from './pages/dashboard.jsx';
import { Cases, CaseDetail } from './pages/cases.jsx';
import { Vendors, NewCase } from './pages/admin.jsx';
import { Policies, NewPolicy, PolicyDetail } from './pages/policies.jsx';
import { VendorForm } from './pages/vendorForm.jsx';
import { WhatsApp } from './pages/whatsapp.jsx';
import { Journey } from './pages/journey.jsx';
import { Recordings } from './pages/recordings.jsx';
import logo from './assets/logo.png';

const TITLES = [['/recordings', 'Call recordings'], ['/automation', 'Automation — human queue & call quality'], ['/whatsapp', 'Live chat (AI assistant hand-offs)'], ['/vendors/new', 'Add partner'], ['/vendors/', 'Partner'], ['/policies/new', 'Issue a policy'], ['/policies/', 'Policy'], ['/policies', 'Policies'], ['/cases/', 'Case'], ['/cases', 'Cases'], ['/vendors', 'Partners'], ['/new', 'New case (call centre)'], ['/events', 'Event log'], ['/', 'Live operations']];

function Shell() {
  const { user, logout, connected, cases, waChats, tasks } = useCrm();
  const openTasks = Object.values(tasks).filter((t) => t.status !== 'done');
  const urgent = openTasks.filter((t) => t.priority || (t.dueAt && new Date(t.dueAt) < new Date())).length;
  const waWaiting = Object.values(waChats).filter((c) => c.status === 'waiting' || (c.status === 'active' && c.unread > 0)).length;
  const loc = useLocation();
  const title = TITLES.find(([p]) => loc.pathname.startsWith(p))?.[1];
  const attention = Object.values(cases).filter((c) => c.status === 'searching' && c.needsAttention).length;
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><img src={logo} alt="" /><div><b>RSA Control Tower</b><small>Across Assist CRM</small></div></div>
        <NavLink to="/" end className="nav"><Ic n="nav" c="s" />Live operations</NavLink>
        <NavLink to="/cases" className="nav"><Ic n="list" c="s" />Cases{attention > 0 && <span className="cnt">{attention}</span>}</NavLink>
        <NavLink to="/automation" className="nav"><Ic n="headset" c="s" />Human queue{openTasks.length > 0 && <span className="cnt" style={urgent ? undefined : { background: 'var(--ink-3)' }}>{openTasks.length}</span>}</NavLink>
        <NavLink to="/whatsapp" className="nav"><Ic n="msg" c="s" />Live chat{waWaiting > 0 && <span className="cnt">{waWaiting}</span>}</NavLink>
        <NavLink to="/recordings" className="nav"><Ic n="phone" c="s" />Call recordings</NavLink>
        <NavLink to="/new" className="nav"><Ic n="plus" c="s" />New case</NavLink>
        <NavLink to="/policies" className="nav"><Ic n="shield" c="s" />Policies</NavLink>
        <NavLink to="/vendors" className="nav"><Ic n="users" c="s" />Partners</NavLink>
        <NavLink to="/events" className="nav"><Ic n="route" c="s" />Event log</NavLink>
        <div className="foot"><b>{user?.name}</b>{user?.email} · {user?.role}<br /><button className="link" style={{ color: '#8FB3F5', marginTop: 8 }} onClick={logout}>Sign out</button></div>
      </aside>
      <div className="main">
        <div className="topbar"><h1>{title}</h1><span className="grow" /><span className={connected ? 'live' : 'live off'}><i />{connected ? 'Live' : 'Reconnecting…'}</span></div>
        <div className="content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/cases" element={<Cases />} />
            <Route path="/cases/:id" element={<CaseDetail />} />
            <Route path="/vendors" element={<Vendors />} />
            <Route path="/vendors/new" element={<VendorForm />} />
            <Route path="/vendors/:id" element={<VendorForm />} />
            <Route path="/policies" element={<Policies />} />
            <Route path="/policies/new" element={<NewPolicy />} />
            <Route path="/policies/:id" element={<PolicyDetail />} />
            <Route path="/new" element={<NewCase />} />
            <Route path="/events" element={<Events />} />
            <Route path="/automation" element={<Journey />} />
            <Route path="/recordings" element={<Recordings />} />
            <Route path="/whatsapp" element={<WhatsApp />} />
            <Route path="/whatsapp/:phone" element={<WhatsApp />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const token = useCrm((s) => s.token);
  useEffect(() => {
    setUnauthorizedHandler(() => useCrm.getState().logout());
  }, []);
  useEffect(() => {
    if (!token) return;
    const st = useCrm.getState();
    st.loadDashboard().catch(() => {});
    st.loadWaChats().catch(() => {});
    st.loadTasks().catch(() => {});
    const so = connectSocket(token);
    so.on('connect', () => {
      useCrm.getState().set({ connected: true });
      useCrm.getState().loadDashboard().catch(() => {});
      useCrm.getState().loadWaChats().catch(() => {});
    });
    so.on('disconnect', () => useCrm.getState().set({ connected: false }));
    so.on('connect_error', (e) => {
      useCrm.getState().set({ connected: false });
      if (e.message === 'unauthorized') useCrm.getState().logout();
    });
    so.on(EVENTS.CRM_CASE, (c) => useCrm.getState().upsertCase(c));
    so.on(EVENTS.CASE_LOCATION, (p) => useCrm.getState().applyLocation(p));
    so.on(EVENTS.CRM_VENDOR, (v) => useCrm.getState().upsertVendor(v));
    so.on(EVENTS.CRM_EVENT, (e) => useCrm.getState().pushEvent(e));
    so.on(EVENTS.CRM_TASK, (t) => {
      const before = useCrm.getState().tasks[t.id];
      useCrm.getState().upsertTask(t);
      if (!before && t.status === 'open') useCrm.getState().showToast(`${t.priority ? '🚨 ' : ''}Human queue: ${t.triggerLabel || t.reason}${t.caseId ? ` · ${t.caseId}` : ''}`, t.priority ? 'bad' : 'ok');
    });
    so.on(EVENTS.CRM_WA, (p) => {
      const before = useCrm.getState().waChats[p.chat?.phone];
      useCrm.getState().applyWa(p);
      if (p.chat?.status === 'waiting' && before?.status !== 'waiting') useCrm.getState().showToast(`WhatsApp: ${p.chat.customerName || p.chat.phone} needs an agent`);
    });
    // KPIs are aggregate queries — refresh them periodically rather than per event.
    const i = setInterval(() => useCrm.getState().loadDashboard().catch(() => {}), 30000);
    return () => {
      clearInterval(i);
      so.disconnect();
    };
  }, [token]);
  return (
    <BrowserRouter>
      {token ? <Shell /> : <Login />}
      <Toast />
    </BrowserRouter>
  );
}
