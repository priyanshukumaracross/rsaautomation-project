import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { SERVICES, CAPS } from '@rsa/shared';
import { useCrm } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, cx, Modal, MapPicker, ago } from '../ui.jsx';

const EMPTY = {
  id: '', org: '', owner: '', mobile: '', password: '', cityName: '', state: '', zone: '', gst: '', vtype: 'Network',
  geo: '', depot: '', base: null, services: ['tow_bd', 'tyre', 'battery'], caps: ['RSR', '4W FBT'], fleetLoc: {}, status: 'active',
};
const SVC_ORDER = ['tow_bd', 'tow_acc', 'tyre', 'battery', 'fuel', 'key'];

/** Shown once after create / reset — the CRM never sees the password again. */
function PasswordModal({ id, password, onClose, title }) {
  const [copied, setCopied] = useState(false);
  const text = `Across Assist Partner app\nVendor ID: ${id}\nPassword: ${password}`;
  return (
    <Modal onClose={onClose}>
      <h3>{title}</h3>
      <p className="sm muted" style={{ margin: 0 }}>Share these with the partner securely. The password is shown <b>only now</b> — if it's lost, reset it.</p>
      <div className="card p" style={{ background: 'var(--surface-2)' }}>
        <div className="row between"><span className="muted sm">Vendor ID</span><b className="mono" style={{ fontSize: 18 }}>{id}</b></div>
        <div className="row between" style={{ marginTop: 8 }}><span className="muted sm">Password</span><b className="mono" style={{ fontSize: 18, userSelect: 'all' }}>{password}</b></div>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost" onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true))}><Ic n="copy" c="s" /> {copied ? 'Copied' : 'Copy login details'}</button>
        <button className="btn btn-primary" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}

export function VendorForm() {
  const { id } = useParams();
  const isNew = !id;
  const nav = useNavigate();
  const { user, showToast } = useCrm();
  const [f, setF] = useState(isNew ? EMPTY : null);
  const [meta, setMeta] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState(null);
  const [finding, setFinding] = useState(false);
  const admin = user?.role === 'admin';

  useEffect(() => {
    if (isNew) return;
    api.get(`/api/crm/vendors/${id}`).then((v) => {
      setMeta(v);
      setF({ ...EMPTY, ...v, gst: v.gst || '', zone: v.zone || '', geo: v.geo || '', depot: v.depot || '', base: v.base, password: '' });
    }).catch((e) => setErr(e.message));
  }, [id, isNew]);

  if (!f) return <div className="empty">{err ? <b>{err}</b> : <span className="spin" />}</div>;
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const toggle = (k, val) => setF((x) => ({ ...x, [k]: x[k].includes(val) ? x[k].filter((y) => y !== val) : [...x[k], val] }));

  async function findOnMap() {
    setFinding(true);
    try {
      const hit = await api.get(`/api/geo/search?q=${encodeURIComponent([f.geo, f.cityName, f.state].filter(Boolean).join(', '))}`);
      if (hit) setF((x) => ({ ...x, base: { lat: hit.lat, lng: hit.lng } }));
      else showToast("Couldn't find that address — click the map to pin the depot.", 'bad');
    } catch (e) {
      showToast(e.message, 'bad');
    } finally {
      setFinding(false);
    }
  }

  async function save(e) {
    e.preventDefault();
    setErr('');
    if (!f.base) return setErr('Pin the depot on the map (or use "Find on map").');
    setBusy(true);
    const body = {
      org: f.org, owner: f.owner, mobile: f.mobile, cityName: f.cityName, state: f.state, zone: f.zone, gst: f.gst, vtype: f.vtype,
      geo: f.geo, depot: f.depot, baseLat: f.base.lat, baseLng: f.base.lng, services: f.services, caps: f.caps,
      fleetLoc: Object.fromEntries(Object.entries(f.fleetLoc || {}).filter(([k, v]) => f.caps.includes(k) && v.trim())), status: f.status,
    };
    try {
      if (isNew) {
        const r = await api.post('/api/crm/vendors', { ...body, id: f.id || undefined, password: f.password || undefined });
        setSecret({ id: r.vendor.id, password: r.password, title: `Partner ${r.vendor.id} created` });
      } else {
        await api.patch(`/api/crm/vendors/${id}`, body);
        showToast('Partner updated');
        nav('/vendors');
      }
    } catch (e2) {
      setErr(e2.message);
      document.querySelector('.content')?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  }

  async function resetPw() {
    if (!window.confirm(`Reset the password for ${id}? The partner's current password stops working immediately.`)) return;
    try {
      const r = await api.post(`/api/crm/vendors/${id}/reset-password`);
      setSecret({ id, password: r.password, title: 'Password reset' });
    } catch (e) {
      showToast(e.message, 'bad');
    }
  }

  const F = ({ label, k, req, ...rest }) => <label className="f">{label}{req && ' *'}<input className="input" value={f[k] ?? ''} onChange={set(k)} required={req} disabled={!admin} {...rest} /></label>;
  return (
    <form className="stack" style={{ '--g': '16px', maxWidth: 980 }} onSubmit={save}>
      <div className="row between wrap">
        <div className="row"><button type="button" className="btn btn-ghost btn-sm" onClick={() => nav('/vendors')}><Ic n="left" c="s" /></button>
          <span className="muted sm">{isNew ? 'Onboard a new service partner. They can log in to the Partner app as soon as you save.' : <>Partner <b className="mono">{id}</b> · since {meta?.since}{meta?.last?.at ? ` · last GPS ${ago(meta.last.at)}` : ''}</>}</span></div>
        {!isNew && admin && <div className="row">{meta?.locked && <span className="badge b-bad">Login locked</span>}<button type="button" className="btn btn-ghost" onClick={resetPw}><Ic n="lock" c="s" /> Reset password</button></div>}
      </div>
      {!admin && <div className="note warn"><Ic n="lock" c="s" /><span>Only admins can add or edit partners.</span></div>}
      {err && <div className="note bad"><Ic n="alert" c="s" /><span>{err}</span></div>}

      <div className="card p stack">
        <h2>1 · Company & login</h2>
        <div className="grid2">
          {F({ label: 'Company name', k: 'org', req: true, placeholder: 'e.g. Shree Balaji Towing Services' })}
          {F({ label: 'Owner / contact person', k: 'owner', req: true })}
          <label className="f">Registered mobile *<input className="input" inputMode="numeric" required disabled={!admin} value={f.mobile} onChange={(e) => setF((x) => ({ ...x, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) }))} placeholder="Partner can also log in with this" /></label>
          {F({ label: 'GSTIN', k: 'gst', placeholder: '06ABCPA1234F1Z5', style: { textTransform: 'uppercase', fontFamily: 'var(--f-mono)' } })}
          {isNew && F({ label: 'Vendor ID', k: 'id', placeholder: 'Leave blank to auto-assign (VND-####)', style: { textTransform: 'uppercase', fontFamily: 'var(--f-mono)' } })}
          {isNew && F({ label: 'Password', k: 'password', type: 'text', placeholder: 'Leave blank to generate a strong one', autoComplete: 'new-password' })}
          <label className="f">Partner type<select className="select input" value={f.vtype} onChange={set('vtype')} disabled={!admin}>{['Network', 'Dealer', 'In-house'].map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="f">Status<select className="select input" value={f.status} onChange={set('status')} disabled={!admin}><option value="active">Active — can log in and receive cases</option><option value="inactive">Inactive — login blocked</option></select></label>
        </div>
      </div>

      <div className="card p stack">
        <h2>2 · Depot & service area</h2>
        <div className="grid2">
          {F({ label: 'City', k: 'cityName', req: true, placeholder: 'Gurugram' })}
          {F({ label: 'State', k: 'state', req: true, placeholder: 'Haryana' })}
          {F({ label: 'Service zone', k: 'zone', placeholder: 'e.g. Gurugram · South Delhi' })}
          {F({ label: 'Depot name', k: 'depot', placeholder: 'e.g. Sector 34 yard, NH 48 service road' })}
        </div>
        <div className="row">{F({ label: 'Depot address', k: 'geo', placeholder: 'Plot 12, NH 48 Service Road, Sector 34, Gurugram' })}<button type="button" className="btn btn-ghost" style={{ alignSelf: 'flex-end' }} disabled={!admin || finding || f.geo.length < 5} onClick={findOnMap}>{finding ? <span className="spin" /> : 'Find on map'}</button></div>
        <MapPicker value={f.base} onChange={(base) => admin && setF((x) => ({ ...x, base }))} />
        <p className="xs muted" style={{ margin: 0 }}>{f.base ? `Depot pin: ${f.base.lat}, ${f.base.lng} — drag to adjust. ` : ''}The engine measures road distance from here until the partner's live GPS is available.</p>
      </div>

      <div className="card p stack">
        <h2>3 · Services offered</h2>
        <div className="tabs">{SVC_ORDER.map((k) => <button type="button" key={k} disabled={!admin} className={f.services.includes(k) ? 'on' : ''} onClick={() => toggle('services', k)}>{f.services.includes(k) && <Ic n="check" c="xs" />}{SERVICES[k].t}</button>)}</div>
        <h2 style={{ marginTop: 8 }}>4 · Fleet types & where each is parked</h2>
        <div className="stack" style={{ '--g': '8px' }}>
          {CAPS.map(([k, d]) => {
            const on = f.caps.includes(k);
            return (
              <div key={k} className={cx('row wrap')} style={{ '--g': '12px', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 10, background: on ? 'var(--blue-50)' : 'var(--surface)' }}>
                <label className="row" style={{ minWidth: 260, cursor: 'pointer' }}><input type="checkbox" checked={on} disabled={!admin} onChange={() => toggle('caps', k)} /> <b className="mono">{k}</b> <span className="sm muted">{d}</span></label>
                {on && <input className="input grow" style={{ minWidth: 220 }} disabled={!admin} placeholder="Fleet location (address / plus code) — optional" value={f.fleetLoc?.[k] || ''} onChange={(e) => setF((x) => ({ ...x, fleetLoc: { ...x.fleetLoc, [k]: e.target.value } }))} />}
              </div>
            );
          })}
        </div>
        <p className="xs muted" style={{ margin: 0 }}>Towing needs a tow vehicle (flatbed / under-lift / mini truck); tyre, battery, fuel and key need RSR. Cases are only offered to partners whose fleet can carry the customer's vehicle.</p>
      </div>

      {admin && <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-ghost" onClick={() => nav('/vendors')}>Cancel</button>
        <button className="btn btn-sos" disabled={busy}>{busy ? <span className="spin" /> : isNew ? 'Create partner' : 'Save changes'}</button>
      </div>}
      {secret && <PasswordModal {...secret} onClose={() => { setSecret(null); if (isNew) nav(`/vendors`); }} />}
    </form>
  );
}
