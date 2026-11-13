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
import logo from './assets/logo.png';

const TITLES = [['/vendors/new', 'Add partner'], ['/vendors/', 'Partner'], ['/policies/new', 'Issue a policy'], ['/policies/', 'Policy'], ['/policies', 'Policies'], ['/cases/', 'Case'], ['/cases', 'Cases'], ['/vendors', 'Partners'], ['/new', 'New case (call centre)'], ['/events', 'Event log'], ['/', 'Live operations']];

function Shell() {
  const { user, logout, connected, cases } = useCrm();
  const loc = useLocation();
  const title = TITLES.find(([p]) => loc.pathname.startsWith(p))?.[1];
  const attention = Object.values(cases).filter((c) => c.status === 'searching' && c.needsAttention).length;
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><img src={logo} alt="" /><div><b>RSA Control Tower</b><small>Across Assist CRM</small></div></div>
        <NavLink to="/" end className="nav"><Ic n="nav" c="s" />Live operations</NavLink>
        <NavLink to="/cases" className="nav"><Ic n="list" c="s" />Cases{attention > 0 && <span className="cnt">{attention}</span>}</NavLink>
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
    const so = connectSocket(token);
    so.on('connect', () => {
      useCrm.getState().set({ connected: true });
      useCrm.getState().loadDashboard().catch(() => {});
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
