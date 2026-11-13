import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ISSUES, ISSUE_KEYS, PLAN_PRODUCT } from '@rsa/shared';
import { useCrm } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, cx, ago, dur, OpsMap, MARKERS } from '../ui.jsx';

export function Vendors() {
  const nav = useNavigate();
  const [list, setList] = useState(null);
  const live = useCrm((s) => s.vendors);
  const { user, showToast } = useCrm();
  const load = () => api.get('/api/crm/vendors').then(setList);
  useEffect(() => {
    load();
  }, []);
  const patch = async (id, body) => {
    try {
      await api.patch(`/api/crm/vendors/${id}`, body);
      showToast('Partner updated');
      load();
    } catch (e) {
      showToast(e.message, 'bad');
    }
  };
  if (!list) return <div className="empty"><span className="spin" /></div>;
  const rows = list.map((v) => ({ ...v, ...(live[v.id] || {}) }));
  return (
    <div className="stack" style={{ '--g': '16px' }}>
      <div className="card mapcard" style={{ height: 320 }}>
        <OpsMap fitKey={rows.length} items={rows.filter((v) => v.lat != null).map((v) => ({ key: v.id, ll: { lat: v.lat, lng: v.lng }, icon: () => MARKERS.dot(v.status !== 'active' ? '#97A3B6' : v.online ? '#0E7A55' : '#C0262D', v.id), iconKey: `${v.online}${v.status}`, title: `${v.org} · ${v.online ? 'online' : 'offline'}` }))} />
      </div>
      <div className="card" style={{ overflow: 'auto' }}>
        <div className="card-h"><div><h2>Partner network</h2><span className="xs muted">Last 30 days · live counts update automatically · click a partner to edit</span></div>{user?.role === 'admin' && <button className="btn btn-sos" onClick={() => nav('/vendors/new')}><Ic n="plus" c="s" /> Add partner</button>}</div>
        <table className="t"><thead><tr><th>Partner</th><th>Zone</th><th>Fleet</th><th>Availability</th><th>Live</th><th>Offers</th><th>Completed</th><th>Timeouts</th><th>Avg accept</th><th>Last GPS</th>{user?.role === 'admin' && <th>Admin</th>}</tr></thead><tbody>
          {rows.map((v) => (
            <tr key={v.id} className="click" onClick={() => nav(`/vendors/${v.id}`)}>
              <td><b>{v.org}</b><div className="xs muted mono">{v.id} · {v.mobile}</div></td>
              <td className="sm">{v.zone}</td>
              <td className="xs">{(v.caps || []).join(', ')}<div className="muted">{(v.services || []).length} services</div></td>
              <td>{v.status !== 'active' ? <span className="badge b-grey">Inactive</span> : v.online ? <span className="badge b-ok b-live">Online</span> : <span className="badge b-bad">Offline</span>}</td>
              <td className="num">{v.live ?? 0}</td><td className="num">{v.offers30d ?? '—'}</td><td className="num">{v.completed30d ?? '—'}</td>
              <td className="num" style={{ color: v.timeouts30d ? 'var(--bad)' : undefined }}>{v.timeouts30d ?? '—'}</td>
              <td className="num">{dur(v.avgAcceptS)}</td><td className="xs muted">{ago(v.lastSeenAt) || '—'}</td>
              {user?.role === 'admin' && <td onClick={(e) => e.stopPropagation()}><div className="row">
                {v.status === 'active' && <button className="btn btn-ghost btn-sm" onClick={() => patch(v.id, { online: !v.online })}>{v.online ? 'Set offline' : 'Set online'}</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => patch(v.id, { status: v.status === 'active' ? 'inactive' : 'active' })}>{v.status === 'active' ? 'Deactivate' : 'Activate'}</button>
              </div></td>}
            </tr>
          ))}
        </tbody></table>
      </div>
    </div>
  );
}

/** Call-centre flow: create a case on behalf of a caller. The engine assigns it exactly like an app request. */
export function NewCase() {
  const nav = useNavigate();
  const showToast = useCrm((s) => s.showToast);
  const [mobile, setMobile] = useState('');
  const [cust, setCust] = useState(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ vehicleId: null, issue: 'breakdown', address: '', landmark: '', drop: 'workshop', dropAddr: '', remarks: '' });
  const [geo, setGeo] = useState(null);
  const [busy, setBusy] = useState(false);
  const lookup = async (e) => {
    e?.preventDefault();
    setErr('');
    setCust(null);
    try {
      const r = await api.get(`/api/crm/customers/lookup?mobile=${encodeURIComponent(mobile)}`);
      setCust(r);
      setF((x) => ({ ...x, vehicleId: r.vehicles[0]?.id || null }));
    } catch (e2) {
      setErr(e2.message);
    }
  };
  const find = async () => {
    setGeo('loading');
    try {
      setGeo((await api.get(`/api/geo/search?q=${encodeURIComponent(f.address)}`)) || 'none');
    } catch {
      setGeo('none');
    }
  };
  const tow = ISSUES[f.issue]?.tow;
  const create = async () => {
    setBusy(true);
    try {
      const body = {
        customerId: cust.customer.id, vehicleId: f.vehicleId, issue: f.issue, remarks: f.remarks,
        loc: { line1: f.address, landmark: f.landmark, ...(geo && typeof geo === 'object' ? { lat: geo.lat, lng: geo.lng, line2: geo.line2, city: geo.city, state: geo.state } : {}) },
        ...(tow ? { drop: f.drop === 'custom' ? { kind: 'custom', line1: f.dropAddr } : { kind: f.drop } } : {}),
      };
      const c = await api.post('/api/crm/cases', body);
      showToast(`Case ${c.id} created — finding a partner`);
      nav(`/cases/${c.id}`);
    } catch (e) {
      showToast(e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };
  const v = cust?.vehicles.find((x) => x.id === f.vehicleId);
  const plan = v && cust.plans.find((p) => p.id === v.planId);
  const open = v && cust.open.find((o) => o.vehicle_id === v.id);
  return (
    <div className="stack" style={{ '--g': '16px', maxWidth: 880 }}>
      <form className="card p stack" onSubmit={lookup}>
        <h2>1 · Find the caller</h2>
        <div className="row"><input className="input" style={{ maxWidth: 260 }} inputMode="numeric" placeholder="10-digit mobile number" value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} /><button className="btn btn-primary" disabled={mobile.length !== 10}>Look up</button></div>
        {err && <div className="err"><Ic n="alert" c="xs" />{err}</div>}
        {cust && <div className="note info"><Ic n="user" c="s" /><span><b>{cust.customer.name || 'Unnamed customer'}</b> · {cust.customer.city || '—'} · {cust.vehicles.length} vehicle(s)</span></div>}
      </form>
      {cust && (
        <div className="card p stack">
          <h2>2 · Vehicle & issue</h2>
          <div className="tabs">{cust.vehicles.map((x) => <button key={x.id} className={f.vehicleId === x.id ? 'on' : ''} onClick={() => setF({ ...f, vehicleId: x.id })}>{x.make} {x.model} <span className="mono">{x.reg}</span></button>)}</div>
          {v && <div className={cx('note', plan?.status === 'active' && plan.remaining > 0 ? 'ok' : 'warn')}><Ic n="shield" c="s" /><span>{plan ? `${PLAN_PRODUCT.short} · ${plan.status} till ${plan.end} · ${plan.remaining} of ${plan.included} services left` : 'No plan on this vehicle'}{!(plan?.status === 'active' && plan.remaining > 0) && ' — the app requires payment for uncovered requests; for phone requests collect payment first or escalate.'}</span></div>}
          {open && <div className="note bad"><Ic n="alert" c="s" /><span>This vehicle already has an open case <b className="mono">{open.id}</b>.</span></div>}
          <div className="tabs">{ISSUE_KEYS.map((k) => <button key={k} className={f.issue === k ? 'on' : ''} onClick={() => setF({ ...f, issue: k })}>{ISSUES[k].t}</button>)}</div>
          <h2>3 · Location</h2>
          <div className="row"><input className="input" placeholder="Address, road or area as the caller describes it" value={f.address} onChange={(e) => { setF({ ...f, address: e.target.value }); setGeo(null); }} /><button className="btn btn-ghost" disabled={f.address.length < 3} onClick={find}>Find on map</button></div>
          {geo === 'loading' && <span className="spin" />}
          {geo === 'none' && <div className="note warn">Couldn't place that address. The case will use an approximate location — ask for a landmark.</div>}
          {geo && typeof geo === 'object' && <div className="note ok"><Ic n="pin" c="s" /><span>{geo.line1}, {geo.line2} ({geo.lat.toFixed(5)}, {geo.lng.toFixed(5)})</span></div>}
          <input className="input" placeholder="Landmark" value={f.landmark} onChange={(e) => setF({ ...f, landmark: e.target.value })} />
          {tow && (
            <>
              <div className="tabs">{[['workshop', 'Nearest authorised workshop'], ['home', 'Customer home'], ['custom', 'Other address']].map(([k, l]) => <button key={k} className={f.drop === k ? 'on' : ''} onClick={() => setF({ ...f, drop: k })}>{l}</button>)}</div>
              {f.drop === 'custom' && <input className="input" placeholder="Drop address" value={f.dropAddr} onChange={(e) => setF({ ...f, dropAddr: e.target.value })} />}
            </>
          )}
          <textarea className="input" rows={2} placeholder="Remarks for the partner (optional)" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-sos" disabled={busy || !v || !!open || f.address.length < 3 || (tow && f.drop === 'custom' && f.dropAddr.length < 3)} onClick={create}>{busy ? <span className="spin" /> : 'Create case & auto-assign'}</button></div>
        </div>
      )}
    </div>
  );
}
