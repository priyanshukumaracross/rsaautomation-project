import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ISSUES, SERVICES } from '@rsa/shared';
import { useCrm } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, cx, StatusBadge, STATUS, statusKey, OpsMap, MARKERS, fTime, fTimeS, ago, dur, useTick, partnerPosition, GpsBadge } from '../ui.jsx';
import { remainingPath } from '@rsa/shared/livemap';
import logo from '../assets/logo.png';

export function Login() {
  const login = useCrm((s) => s.login);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    const f = e.currentTarget.elements;
    setBusy(true);
    setErr('');
    try {
      const r = await api.post('/api/auth/crm/login', { email: f.email.value, password: f.password.value });
      login(r.token, r.user);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <img src={logo} alt="Across Assist" />
        <div><h1>RSA Control Tower</h1><p className="muted" style={{ margin: '4px 0 0' }}>Live case operations for Across Assist staff.</p></div>
        {err && <div className="note bad"><Ic n="alert" c="s" /><span>{err}</span></div>}
        <label className="f">Work email<input className="input" name="email" type="email" autoComplete="username" required /></label>
        <label className="f">Password<input className="input" name="password" type="password" autoComplete="current-password" required /></label>
        <button className="btn btn-primary" disabled={busy}>{busy ? <span className="spin" /> : 'Sign in'}</button>
        {import.meta.env.DEV && <p className="xs muted" style={{ margin: 0 }}>Dev: admin@acrossassist.com / Admin@123 · agent@acrossassist.com / Agent@123</p>}
      </form>
    </div>
  );
}

export function caseMarkers(cases, vendors, onClick) {
  const items = [];
  const lines = [];
  const shown = new Set(); // partners drawn as "assigned to a case"
  for (const c of cases) {
    const k = statusKey(c);
    const color = STATUS[k]?.color || '#FF8B26';
    if (c.loc?.lat != null) items.push({ key: `c:${c.id}`, ll: c.loc, icon: () => MARKERS.dot(color, c.id), iconKey: k, title: `${c.id} · ${STATUS[k]?.t}`, onClick: () => onClick(c.id), z: k === 'attention' ? 500 : 100 });
    const pos = partnerPosition(c, vendors);
    if (!pos?.ll) continue;
    shown.add(pos.vid);
    const name = c.vendor?.org || vendors[pos.vid]?.org || pos.vid;
    items.push({ key: `p:${c.id}`, ll: pos.ll, icon: () => (pos.trip ? MARKERS.partner(c.tow ? 'tow' : 'wrench') : MARKERS.vendorBlue('user')), iconKey: String(!!pos.trip), title: `${name} → ${c.id}${pos.trip ? '' : ' (not dispatched yet)'}`, onClick: () => onClick(c.id), z: 300 });
    const target = ['todrop', 'atdrop'].includes(c.status) ? c.drop : c.loc;
    if (target?.lat == null) continue;
    if (pos.trip) lines.push({ key: `l:${c.id}`, points: remainingPath(c.partnerRoute, pos.ll, target), style: { color: '#1363DF', weight: 3.5, opacity: 0.7 } });
    else lines.push({ key: `l:${c.id}`, points: [pos.ll, target], style: { color: '#6B4BD8', weight: 2.5, opacity: 0.6, dashArray: '4 8' } });
  }
  return { items, lines, shown };
}

/** "3.2 km by road" — live once dispatched, from the offer before that. */
function partnerDistance(c) {
  if (c.distanceKm != null && !['searching', 'assigned'].includes(c.status)) return `${c.distanceKm} km to go`;
  if (c.assignment?.distanceKm != null) return `${c.assignment.distanceKm} km by road at offer`;
  return '';
}

export function Dashboard() {
  const nav = useNavigate();
  const { kpis, cases, vendors, events } = useCrm();
  useTick(3000); // keeps "12 s ago" GPS ages ticking
  const active = Object.values(cases).filter((c) => !['completed', 'cancelled'].includes(c.status)).sort((a, b) => (b.needsAttention - a.needsAttention) || new Date(b.createdAt) - new Date(a.createdAt));
  const attention = active.filter((c) => c.status === 'searching');
  const vlist = Object.values(vendors);
  const { items, lines, shown } = caseMarkers(active, vendors, (id) => nav(`/cases/${id}`));
  for (const v of vlist) {
    if (v.status !== 'active' || v.lat == null || shown.has(v.id)) continue;
    items.push({ key: `v:${v.id}`, ll: { lat: v.lat, lng: v.lng }, icon: () => MARKERS.dot(v.online ? '#0E7A55' : '#97A3B6', v.id), iconKey: String(v.online), title: `${v.org} (${v.id}) · ${v.online ? 'online' : 'offline'} · ${v.live || 0} live`, z: 50 });
  }
  const k = kpis || {};
  const live = active.length;
  const Kpi = ({ label, value, sub, attn, onClick }) => (
    <button className={cx('kpi', attn && 'attn')} onClick={onClick}><small>{label}</small><b className="num">{value ?? '—'}</b>{sub && <em>{sub}</em>}</button>
  );
  return (
    <>
      <div className="kpis">
        <Kpi label="Active cases" value={live} sub={`${k.created_today ?? 0} created today`} onClick={() => nav('/cases?status=active')} />
        <Kpi label="Needs attention" value={active.filter((c) => c.needsAttention).length} sub="No partner available" attn={active.some((c) => c.needsAttention)} onClick={() => nav('/cases?status=attention')} />
        <Kpi label="Searching" value={attention.length} sub="Offer in progress" onClick={() => nav('/cases?status=searching')} />
        <Kpi label="On the road" value={active.filter((c) => ['dispatched', 'enroute', 'reached', 'todrop', 'atdrop'].includes(c.status)).length} sub="Live GPS" />
        <Kpi label="Completed today" value={k.completed_today} sub={`${k.cancelled_today ?? 0} cancelled`} onClick={() => nav('/cases?status=completed')} />
        <Kpi label="Partners online" value={vlist.filter((v) => v.online).length} sub={`of ${vlist.filter((v) => v.status === 'active').length} active`} onClick={() => nav('/vendors')} />
        <Kpi label="SLA (7 days)" value={k.sla_pct != null ? `${k.sla_pct}%` : '—'} sub={`accept ${dur(k.avg_accept_s)} · dispatch ${dur(k.avg_dispatch_s)}`} />
      </div>
      <div className="dash">
        <div className="stack" style={{ '--g': '16px' }}>
          <div className="card mapcard">
            <OpsMap maxZoom={13} items={items} lines={lines} fitKey={`${active.length}:${vlist.length}`} fitPoints={[...active.map((c) => c.loc), ...vlist.filter((v) => v.online).map((v) => ({ lat: v.lat, lng: v.lng }))]} />
            <div className="legend">
              <span><i style={{ background: STATUS.attention.color }} />No partner</span>
              <span><i style={{ background: STATUS.searching.color }} />Searching</span>
              <span><i style={{ background: STATUS.assigned.color }} />Accepted</span>
              <span><i style={{ background: STATUS.enroute.color }} />On the way</span>
              <span><i style={{ background: STATUS.todrop.color }} />Towing</span>
              <span><i style={{ background: '#1363DF', border: '2px solid #fff', boxShadow: '0 0 0 1px #1363DF' }} />Assigned partner</span>
              <span><i style={{ background: '#0E7A55' }} />Partner online</span>
            </div>
          </div>
          <div className="card">
            <div className="card-h"><h2>Active cases</h2><button className="btn btn-ghost btn-sm" onClick={() => nav('/cases?status=active')}>Open list</button></div>
            {active.length ? (
              <table className="t"><thead><tr><th>Case</th><th>Issue</th><th>Customer · vehicle</th><th>Status</th><th>Partner</th><th>Partner location</th><th>ETA</th><th>Age</th></tr></thead><tbody>
                {active.map((c) => { const pos = partnerPosition(c, vendors); return (
                  <tr key={c.id} className={cx('click', c.needsAttention && 'attn')} onClick={() => nav(`/cases/${c.id}`)}>
                    <td className="mono">{c.id}</td>
                    <td>{ISSUES[c.issue]?.t}<div className="xs muted">{SERVICES[c.service]?.short}{c.paid ? ' · paid' : ''}</div></td>
                    <td>{c.customer?.name}<div className="xs muted">{c.vehicle?.make} {c.vehicle?.model} · {c.vehicle?.reg}</div></td>
                    <td><StatusBadge c={c} /></td>
                    <td>{c.vendor?.org || (pos && vendors[pos.vid]?.org) || <span className="muted">—</span>}{c.driver && <div className="xs muted">{c.driver.name}</div>}{!c.vendor && pos && <div className="xs muted">offered</div>}</td>
                    <td>{pos ? <><GpsBadge pos={pos} /><div className="xs muted">{partnerDistance(c)}</div></> : <span className="muted">—</span>}</td>
                    <td className="num">{c.eta != null && ['enroute', 'todrop', 'dispatched', 'assigned'].includes(c.status) ? `${c.eta} min` : '—'}</td>
                    <td className="xs muted">{ago(c.createdAt)}</td>
                  </tr>
                ); })}
              </tbody></table>
            ) : <div className="empty"><Ic n="check" c="l" /><b>No active cases right now</b><span className="sm">New requests appear here instantly.</span></div>}
          </div>
        </div>
        <div className="stack" style={{ '--g': '16px' }}>
          <div className="card">
            <div className="card-h"><h2>Partner search queue</h2><span className="badge b-or nodot">{attention.length}</span></div>
            <div className="list">
              {attention.length ? attention.map((c) => (
                <button key={c.id} className="li" onClick={() => nav(`/cases/${c.id}`)}>
                  <Ic n={c.needsAttention ? 'alert' : 'search'} />
                  <div className="grow"><div className="row between"><b className="mono">{c.id}</b><span className="xs muted">{ago(c.createdAt)}</span></div>
                    <div className="sm">{ISSUES[c.issue]?.t} · {c.loc?.line1}</div>
                    <div style={{ marginTop: 6 }}><StatusBadge c={c} /></div></div>
                </button>
              )) : <div className="empty sm">Every case has a partner.</div>}
            </div>
          </div>
          <div className="card">
            <div className="card-h"><h2>Live events</h2><button className="btn btn-ghost btn-sm" onClick={() => nav('/events')}>All</button></div>
            <EventFeed events={events.slice(0, 80)} />
          </div>
        </div>
      </div>
    </>
  );
}

export function EventFeed({ events, max }) {
  const nav = useNavigate();
  return (
    <div className="feed" style={max ? { maxHeight: max } : undefined}>
      {events.length ? events.map((e) => (
        <div key={e.id} className="ev"><time>{fTimeS(e.created_at)}</time>
          <div><b className={e.tone}>{e.type}</b>{e.case_id && <> · <a onClick={() => nav(`/cases/${e.case_id}`)}>{e.case_id.slice(-4)}</a></>}{e.vendor_id && !e.case_id && <> · {e.vendor_id}</>}{e.detail && <span className="muted"> — {e.detail}</span>}</div>
        </div>
      )) : <div className="empty sm">No events yet.</div>}
    </div>
  );
}

export function Events() {
  const events = useCrm((s) => s.events);
  return <div className="card"><div className="card-h"><h2>Event log</h2><span className="xs muted">Every automated and manual action, newest first · {events.length} shown</span></div><EventFeed events={events} max="calc(100vh - 180px)" /></div>;
}

export { fTime };
