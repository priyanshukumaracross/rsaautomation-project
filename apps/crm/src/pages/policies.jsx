import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ISSUES, PLAN_PRODUCT, normalizeMobile } from '@rsa/shared';
import { useCrm } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, cx, Modal, fDT, fTimeS } from '../ui.jsx';

const iso = (d) => d.toISOString().slice(0, 10);
const plusYear = (s) => {
  const d = new Date(s + 'T00:00:00');
  d.setFullYear(d.getFullYear() + 1);
  d.setDate(d.getDate() - 1);
  return iso(d);
};
const fD = (s) => (s ? new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const STATUS = { active: ['b-ok', 'Active'], expired: ['b-bad', 'Expired'], upcoming: ['b-blue', 'Upcoming'] };
const PolicyBadge = ({ p }) => {
  if (p.status === 'active' && p.remaining === 0) return <span className="badge b-warn">Services used up</span>;
  const [cls, t] = STATUS[p.status] || ['b-grey', p.status];
  return <span className={`badge ${cls}`}>{t}</span>;
};

function Meter({ p }) {
  return (
    <div className="row" style={{ '--g': '3px' }} title={`${p.used} used · ${p.inProgress} in progress · ${p.remaining} left`}>
      {Array.from({ length: Math.max(p.included, 0) }, (_, i) => (
        <i key={i} style={{ width: 14, height: 8, borderRadius: 3, background: i < p.used ? 'var(--blue)' : i < p.used + p.inProgress ? 'var(--orange)' : 'var(--line)' }} />
      ))}
    </div>
  );
}

const TABS = [['', 'All'], ['active', 'Active'], ['exhausted', 'Services used up'], ['upcoming', 'Upcoming'], ['expired', 'Expired']];

export function Policies() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') || '';
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState(null);
  const load = useCallback(() => api.get(`/api/crm/policies?status=${status}&q=${encodeURIComponent(q)}&limit=50&offset=${page * 50}`).then(setData), [status, q, page]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  return (
    <div className="stack" style={{ '--g': '14px' }}>
      <div className="row between wrap">
        <div className="tabs">{TABS.map(([k, l]) => <button key={k} className={status === k ? 'on' : ''} onClick={() => { setPage(0); setSp(k ? { status: k } : {}); }}>{l}</button>)}</div>
        <div className="row">
          <input className="input" style={{ width: 280 }} placeholder="Search certificate, plate, mobile, name" value={q} onChange={(e) => { setPage(0); setQ(e.target.value); }} />
          <button className="btn btn-sos" onClick={() => nav('/policies/new')}><Ic n="plus" c="s" /> New policy</button>
        </div>
      </div>
      <div className="card" style={{ overflow: 'auto' }}>
        <table className="t"><thead><tr><th>Certificate</th><th>Customer</th><th>Vehicle</th><th>Validity</th><th>Status</th><th>Services</th><th>Usage</th></tr></thead><tbody>
          {data?.items.map((p) => (
            <tr key={p.id} className="click" onClick={() => nav(`/policies/${p.id}`)}>
              <td className="mono">{p.certificateNo}{!p.current && <div className="xs muted" style={{ fontFamily: 'var(--f-body)' }}>superseded</div>}</td>
              <td>{p.customer?.name || '—'}<div className="xs muted mono">{p.customer?.mobile}</div></td>
              <td>{p.vehicle?.make} {p.vehicle?.model}<div className="xs muted mono">{p.vehicle?.reg}</div></td>
              <td className="sm">{fD(p.start)} – {fD(p.end)}</td>
              <td><PolicyBadge p={p} /></td>
              <td className="num"><b>{p.remaining}</b> <span className="muted">left of {p.included}</span>{p.usedOverride != null && <div className="xs" style={{ color: 'var(--warn)' }}>usage set manually</div>}</td>
              <td><Meter p={p} /></td>
            </tr>
          ))}
        </tbody></table>
        {!data && <div className="empty"><span className="spin" /></div>}
        {data && !data.items.length && <div className="empty"><b>No policies</b><span className="sm">Try another filter, or issue a new policy.</span></div>}
      </div>
      {data && <div className="row between"><span className="xs muted">{data.total} policies</span>
        <div className="row"><button className="btn btn-ghost btn-sm" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button><button className="btn btn-ghost btn-sm" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button></div></div>}
    </div>
  );
}

/* ---------------- Issue a policy ---------------- */
export function NewPolicy() {
  const nav = useNavigate();
  const showToast = useCrm((s) => s.showToast);
  const today = iso(new Date());
  const [f, setF] = useState({
    mobile: '', first: '', last: '', email: '', city: '', state: '', pin: '', address: '',
    reg: '', make: '', model: '', kind: 'car', fuel: 'Petrol', transmission: '', drivetrain: '', color: '', year: '', engine: '', chassis: '',
    start: today, end: plusYear(today), included: PLAN_PRODUCT.included, certificateNo: '', amount: '326', reference: '',
  });
  const [existing, setExisting] = useState(null); // lookup result
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  // Look the mobile up once it is complete, and pre-fill what we already know.
  useEffect(() => {
    const m = normalizeMobile(f.mobile);
    if (m.length !== 10) return setExisting(null);
    api.get(`/api/crm/customers/lookup?mobile=${m}`).then((r) => {
      setExisting(r);
      const [first, ...rest] = (r.customer.name || '').split(' ');
      setF((x) => ({ ...x, first: x.first || first || '', last: x.last || rest.join(' '), city: x.city || r.customer.city || '', address: x.address || r.customer.address || '' }));
    }).catch(() => setExisting(false));
  }, [f.mobile]);

  const pickVehicle = (v) => setF((x) => ({ ...x, reg: v.reg, make: v.make, model: v.model, kind: v.kind, fuel: v.fuel || x.fuel, transmission: v.transmission || '', drivetrain: v.drivetrain || '', color: v.color || '', engine: v.engine || '', chassis: v.chassis || '' }));

  async function submit(e) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const p = await api.post('/api/crm/policies', {
        customer: { mobile: f.mobile, first: f.first, last: f.last, email: f.email, city: f.city, state: f.state, pin: f.pin, address: f.address },
        vehicle: { reg: f.reg, make: f.make, model: f.model, kind: f.kind, fuel: f.fuel, transmission: f.transmission, drivetrain: f.drivetrain, color: f.color, year: f.year, engine: f.engine, chassis: f.chassis },
        start: f.start, end: f.end, included: Number(f.included),
        certificateNo: f.certificateNo || undefined,
        amountPaise: f.amount === '' ? undefined : Math.round(Number(f.amount) * 100),
        reference: f.reference || undefined,
      });
      showToast(`Policy ${p.certificateNo} issued`);
      nav(`/policies/${p.id}`);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }

  const F = ({ label, k, ...rest }) => <label className="f">{label}<input className="input" value={f[k]} onChange={set(k)} {...rest} /></label>;
  return (
    <form className="stack" style={{ '--g': '16px', maxWidth: 900 }} onSubmit={submit}>
      <div className="row"><button type="button" className="btn btn-ghost btn-sm" onClick={() => nav('/policies')}><Ic n="left" c="s" /></button><span className="muted sm">Issue an RSA + Medical Assistance + Accident Cover policy</span></div>
      {err && <div className="note bad"><Ic n="alert" c="s" /><span>{err}</span></div>}

      <div className="card p stack">
        <h2>1 · Policy holder</h2>
        <div className="grid2">
          <label className="f">Mobile number *<input className="input" inputMode="numeric" required value={f.mobile} onChange={(e) => setF((x) => ({ ...x, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) }))} placeholder="10-digit mobile — the customer logs in with this" /></label>
          <div className="f" style={{ justifyContent: 'flex-end' }}>
            {existing && <div className="note info"><Ic n="user" c="s" /><span>Existing customer · {existing.vehicles.length} vehicle(s). Details on file are kept; blanks are filled in.</span></div>}
            {existing === false && <div className="note ok"><Ic n="plus" c="s" /><span>New customer — an account will be created.</span></div>}
          </div>
          {F({ label: 'First name *', k: 'first', required: true })}
          {F({ label: 'Last name', k: 'last' })}
          {F({ label: 'Email (certificate is sent here)', k: 'email', type: 'email' })}
          {F({ label: 'City', k: 'city' })}
          {F({ label: 'State', k: 'state' })}
          {F({ label: 'PIN code', k: 'pin', inputMode: 'numeric', maxLength: 6 })}
        </div>
        {F({ label: 'Address (used as the "Home" drop option)', k: 'address' })}
      </div>

      <div className="card p stack">
        <h2>2 · Vehicle</h2>
        {existing?.vehicles?.length > 0 && <div className="tabs">{existing.vehicles.map((v) => <button type="button" key={v.id} className={f.reg === v.reg ? 'on' : ''} onClick={() => pickVehicle(v)}>{v.make} {v.model} <span className="mono">{v.reg}</span></button>)}</div>}
        <div className="grid2">
          {F({ label: 'Registration number *', k: 'reg', required: true, style: { textTransform: 'uppercase', fontFamily: 'var(--f-mono)' } })}
          <label className="f">Type *<select className="select input" value={f.kind} onChange={set('kind')}><option value="car">4 Wheeler</option><option value="bike">2 Wheeler</option></select></label>
          {F({ label: 'Make *', k: 'make', required: true, placeholder: 'e.g. Hyundai' })}
          {F({ label: 'Model *', k: 'model', required: true, placeholder: 'e.g. Creta' })}
          <label className="f">Fuel<select className="select input" value={f.fuel} onChange={set('fuel')}>{['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'].map((x) => <option key={x}>{x}</option>)}</select></label>
          {f.kind === 'car' && <label className="f">Gearbox *<select className="select input" value={f.transmission} onChange={set('transmission')} required><option value="">Choose…</option><option value="manual">Manual (clutch pedal)</option><option value="automatic">Automatic (AMT / AT / CVT / DCT)</option></select></label>}
          {f.kind === 'car' && <label className="f">Drive *<select className="select input" value={f.drivetrain} onChange={set('drivetrain')} required><option value="">Choose…</option><option value="2wd">2WD</option><option value="awd">4x4 / AWD</option></select></label>}
          {F({ label: 'Colour', k: 'color' })}
          {F({ label: 'Engine number', k: 'engine', style: { fontFamily: 'var(--f-mono)' } })}
          {F({ label: 'Chassis number', k: 'chassis', style: { fontFamily: 'var(--f-mono)' } })}
        </div>
      </div>

      <div className="card p stack">
        <h2>3 · Cover & service cap</h2>
        <div className="grid2">
          <label className="f">Start date *<input className="input" type="date" required value={f.start} onChange={(e) => setF((x) => ({ ...x, start: e.target.value, end: plusYear(e.target.value) }))} /></label>
          <label className="f">End date *<input className="input" type="date" required min={f.start} value={f.end} onChange={set('end')} /></label>
          <label className="f">RSA services included (cap) *<input className="input" type="number" min={0} max={50} required value={f.included} onChange={set('included')} /><span className="xs muted">Standard plan: {PLAN_PRODUCT.included}. Each completed assistance uses one.</span></label>
          {F({ label: 'Certificate number', k: 'certificateNo', placeholder: 'Leave blank to auto-generate', style: { fontFamily: 'var(--f-mono)' } })}
          {F({ label: 'Premium paid (₹, incl. GST)', k: 'amount', type: 'number', min: 0, step: '0.01' })}
          {F({ label: 'Payment / sales reference', k: 'reference', placeholder: 'Optional' })}
        </div>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-ghost" onClick={() => nav('/policies')}>Cancel</button>
        <button className="btn btn-sos" disabled={busy}>{busy ? <span className="spin" /> : 'Issue policy'}</button>
      </div>
    </form>
  );
}

/* ---------------- Policy detail & capping ---------------- */
export function PolicyDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { user, showToast } = useCrm();
  const [p, setP] = useState(null);
  const [err, setErr] = useState('');
  const [modal, setModal] = useState(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => api.get(`/api/crm/policies/${id}`).then(setP).catch((e) => setErr(e.message)), [id]);
  useEffect(() => {
    load();
  }, [load]);
  if (err) return <div className="empty"><b>{err}</b></div>;
  if (!p) return <div className="empty"><span className="spin" /></div>;
  const admin = user?.role === 'admin';
  const save = async (body, msg) => {
    if (saving) return;
    setSaving(true);
    try {
      await api.patch(`/api/crm/policies/${id}`, body);
      showToast(msg);
      setModal(null);
      load();
    } catch (e) {
      showToast(e.message, 'bad');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="stack" style={{ '--g': '16px', maxWidth: 1100 }}>
      <div className="card p">
        <div className="row between wrap">
          <div className="row" style={{ '--g': '14px' }}>
            <button className="btn btn-ghost btn-sm" onClick={() => nav('/policies')}><Ic n="left" c="s" /></button>
            <div><div className="row"><b className="mono" style={{ fontSize: 18 }}>{p.certificateNo}</b><PolicyBadge p={p} />{!p.current && <span className="badge b-grey nodot">Superseded</span>}</div>
              <div className="xs muted">{PLAN_PRODUCT.short} · {fD(p.start)} – {fD(p.end)} · issued {fDT(p.createdAt)}</div></div>
          </div>
          {admin ? (
            <div className="row wrap">
              <button className="btn btn-primary" onClick={() => setModal('cap')}><Ic n="edit" c="s" /> Adjust service cap</button>
              <button className="btn btn-ghost" onClick={() => setModal('validity')}><Ic n="clock" c="s" /> Change validity</button>
            </div>
          ) : <span className="xs muted">Only admins can change caps or validity.</span>}
        </div>
      </div>
      <div className="kpis" style={{ marginBottom: 0 }}>
        <div className="kpi"><small>Service cap</small><b className="num">{p.included}</b><em>services this policy year</em></div>
        <div className="kpi"><small>Used</small><b className="num">{p.used}</b><em>{p.usedOverride != null ? `set manually (counted: ${p.usedAuto})` : 'counted from completed cases'}</em></div>
        <div className="kpi"><small>In progress</small><b className="num">{p.inProgress}</b><em>open cases on this policy</em></div>
        <div className={cx('kpi', p.status === 'active' && p.remaining === 0 && 'attn')}><small>Available now</small><b className="num">{p.remaining}</b><em>{p.status === 'active' ? 'customer can request' : `policy ${p.status}`}</em></div>
      </div>
      <div className="cd">
        <div className="stack" style={{ '--g': '16px' }}>
          <div className="card">
            <div className="card-h"><h2>Services used on this policy</h2><span className="xs muted">{p.cases.length} case(s)</span></div>
            <table className="t"><thead><tr><th>Case</th><th>Issue</th><th>Created</th><th>Status</th></tr></thead><tbody>
              {p.cases.map((c) => <tr key={c.id} className="click" onClick={() => nav(`/cases/${c.id}`)}><td className="mono">{c.id}</td><td>{ISSUES[c.issue]?.t}</td><td className="xs">{fDT(c.created_at)}</td><td><span className={`badge ${c.status === 'completed' ? 'b-ok' : c.status === 'cancelled' ? 'b-grey' : 'b-blue b-live'}`}>{c.status === 'completed' ? 'Counted' : c.status === 'cancelled' ? 'Not counted' : 'In progress'}</span></td></tr>)}
              {!p.cases.length && <tr><td colSpan="4" className="muted">No assistance requested on this policy yet.</td></tr>}
            </tbody></table>
          </div>
          <div className="card">
            <div className="card-h"><h2>Change history</h2></div>
            <div style={{ padding: '6px 18px 12px' }}><ul className="tl">
              {p.events.map((e) => <li key={e.id}><time>{fTimeS(e.created_at)}</time><div><span className="ty">{e.type}</span><div>{e.detail}</div><div className="xs muted">{fDT(e.created_at)}</div></div></li>)}
              {!p.events.length && <li><time /><div className="muted">No changes recorded.</div></li>}
            </ul></div>
          </div>
        </div>
        <div className="stack" style={{ '--g': '16px' }}>
          <div className="card p stack"><h2>Policy holder</h2><dl className="kv">
            <div><dt>Name</dt><dd>{p.customer?.name || '—'}</dd></div><div><dt>Mobile</dt><dd className="mono">{p.customer?.mobile}</dd></div>
          </dl></div>
          <div className="card p stack"><h2>Vehicle</h2><dl className="kv">
            <div><dt>Vehicle</dt><dd>{p.vehicle?.make} {p.vehicle?.model}</dd></div><div><dt>Registration</dt><dd className="mono">{p.vehicle?.reg}</dd></div>
            <div><dt>Premium</dt><dd>{p.amountPaise != null ? `₹${(p.amountPaise / 100).toLocaleString('en-IN')}` : '—'}</dd></div><div><dt>Product</dt><dd>{p.product}</dd></div>
          </dl></div>
        </div>
      </div>
      {modal === 'cap' && <CapModal p={p} saving={saving} onClose={() => setModal(null)} onSave={(b) => save(b, 'Service cap updated — customer notified')} />}
      {modal === 'validity' && <ValidityModal p={p} saving={saving} onClose={() => setModal(null)} onSave={(b) => save(b, 'Validity updated — customer notified')} />}
    </div>
  );
}

function CapModal({ p, saving, onClose, onSave }) {
  const [included, setIncluded] = useState(p.included);
  const [manual, setManual] = useState(p.usedOverride != null);
  const [used, setUsed] = useState(p.usedOverride ?? p.usedAuto);
  const [reason, setReason] = useState('');
  const effUsed = manual ? Number(used) : p.usedAuto;
  const remaining = Math.max(0, Number(included) - effUsed - p.inProgress);
  const tooLow = Number(included) < effUsed + p.inProgress;
  return (
    <Modal onClose={onClose}>
      <h3>Adjust service cap · {p.certificateNo}</h3>
      <label className="f">RSA services included (cap)
        <div className="row"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setIncluded(Math.max(0, Number(included) - 1))}><Ic n="minus" c="s" /></button>
          <input className="input" type="number" min={0} max={50} value={included} onChange={(e) => setIncluded(e.target.value)} style={{ width: 90, textAlign: 'center' }} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setIncluded(Math.min(50, Number(included) + 1))}><Ic n="plus" c="s" /></button>
          <span className="xs muted">was {p.included}</span></div></label>
      <div className="stack" style={{ '--g': '8px' }}>
        <b className="sm">Services used</b>
        <label className="row sm"><input type="radio" checked={!manual} onChange={() => setManual(false)} /> Count automatically from completed cases ({p.usedAuto})</label>
        <label className="row sm"><input type="radio" checked={manual} onChange={() => setManual(true)} /> Set manually (e.g. services used before this system, or a goodwill reset)</label>
        {manual && <input className="input" type="number" min={0} max={50} value={used} onChange={(e) => setUsed(e.target.value)} style={{ width: 120 }} />}
      </div>
      <div className={cx('note', tooLow ? 'bad' : 'info')}><Ic n={tooLow ? 'alert' : 'info'} c="s" /><span>{tooLow ? `The cap must be at least ${effUsed + p.inProgress} (used + in progress).` : <>After saving: <b>{remaining}</b> of {included} services available{p.inProgress ? ` · ${p.inProgress} in progress` : ''}.</>}</span></div>
      <label className="f">Reason (kept in the audit trail) *<input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Goodwill for delayed service on SRN…" /></label>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
        <button className="btn btn-primary" disabled={saving || tooLow || reason.trim().length < 3 || included === '' || (manual && used === '')} onClick={() => onSave({ included: Number(included), usedOverride: manual ? Number(used) : null, reason: reason.trim() })}>{saving ? <span className="spin" /> : 'Save'}</button>
      </div>
    </Modal>
  );
}

function ValidityModal({ p, saving, onClose, onSave }) {
  const [start, setStart] = useState(p.start);
  const [end, setEnd] = useState(p.end);
  const [reason, setReason] = useState('');
  return (
    <Modal onClose={onClose}>
      <h3>Change validity · {p.certificateNo}</h3>
      <div className="grid2">
        <label className="f">Start date<input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="f">End date<input className="input" type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      <div className="row wrap"><span className="xs muted">Quick:</span>{[1, 3, 6, 12].map((m) => <button key={m} type="button" className="btn btn-ghost btn-sm" onClick={() => { const d = new Date(p.end + 'T00:00:00'); d.setMonth(d.getMonth() + m); setEnd(iso(d)); }}>Extend {m} mo</button>)}</div>
      <label className="f">Reason (kept in the audit trail) *<input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
        <button className="btn btn-primary" disabled={saving || !start || !end || end < start || reason.trim().length < 3} onClick={() => onSave({ ...(start !== p.start ? { start } : {}), ...(end !== p.end ? { end } : {}), reason: reason.trim() })}>{saving ? <span className="spin" /> : 'Save'}</button>
      </div>
    </Modal>
  );
}
