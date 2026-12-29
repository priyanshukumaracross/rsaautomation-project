import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ISSUES, SERVICES, STAGES, PARTS, VCRF_TERMS, vehicleCategory, inr } from '@rsa/shared';
import { useCrm } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, cx, StatusBadge, OpsMap, MARKERS, Modal, fDT, fTime, fTimeS, ago, dur, useTick, partnerPosition, GpsBadge } from '../ui.jsx';
import { remainingPath, routePoints } from '@rsa/shared/livemap';
import { JourneyPanel } from './journey.jsx';
import { CaseCalls } from './recordings.jsx';
import { HoldNote, ProbePanel, ClosurePanel } from './playbook.jsx';

const TABS = [['active', 'Active'], ['attention', 'Needs attention'], ['searching', 'Searching'], ['enroute', 'En route'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['', 'All']];

export function Cases() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') ?? 'active';
  const [q, setQ] = useState(sp.get('q') || '');
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const live = useCrm((s) => s.cases);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.get(`/api/crm/cases?status=${encodeURIComponent(status)}&q=${encodeURIComponent(q)}&limit=50&offset=${page * 50}`));
    } finally {
      setLoading(false);
    }
  }, [status, q, page]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  // Merge realtime updates into the visible page.
  const items = data.items.map((c) => (live[c.id] ? { ...c, ...live[c.id] } : c));
  return (
    <div className="stack" style={{ '--g': '14px' }}>
      <div className="row between wrap">
        <div className="tabs">{TABS.map(([k, l]) => <button key={k} className={status === k ? 'on' : ''} onClick={() => { setPage(0); setSp(k ? { status: k } : { status: '' }); }}>{l}</button>)}</div>
        <div className="row"><input className="input" style={{ width: 300 }} placeholder="Search case ID, plate, mobile, name, vendor" value={q} onChange={(e) => { setPage(0); setQ(e.target.value); }} /><button className="btn btn-ghost" onClick={load}><Ic n="refresh" c="s" /></button></div>
      </div>
      <div className="card" style={{ overflow: 'auto' }}>
        <table className="t"><thead><tr><th>Case</th><th>Created</th><th>Issue</th><th>Customer</th><th>Vehicle</th><th>Location</th><th>Status</th><th>Partner</th><th>Source</th></tr></thead><tbody>
          {items.map((c) => (
            <tr key={c.id} className={cx('click', c.needsAttention && c.status === 'searching' && 'attn')} onClick={() => nav(`/cases/${c.id}`)}>
              <td className="mono">{c.id}</td><td className="xs">{fDT(c.createdAt)}</td>
              <td>{ISSUES[c.issue]?.t}<div className="xs muted">{c.paid ? `Paid ${inr(c.amount)}` : 'Plan'}</div></td>
              <td>{c.customer?.name}<div className="xs muted mono">{c.customer?.mobile}</div></td>
              <td>{c.vehicle?.make} {c.vehicle?.model}<div className="xs muted mono">{c.vehicle?.reg}</div></td>
              <td className="sm" style={{ maxWidth: 240 }}>{c.loc?.line1}</td>
              <td><StatusBadge c={c} />{c.hold && <div><span className="badge b-warn nodot" title="Playbook hold — not offered to partners until released">{({ tech_desk: 'Tech desk', emergency: 'Emergency hold', scheduled: 'Scheduled', coverage_check: 'Coverage check', not_responding: 'Not responding' })[c.hold] || c.hold}</span></div>}</td>
              <td>{c.vendor?.org || <span className="muted">—</span>}</td>
              <td><SourceBadge s={c.source} /></td>
            </tr>
          ))}
        </tbody></table>
        {!loading && !items.length && <div className="empty"><b>No cases</b><span className="sm">Try another filter.</span></div>}
        {loading && <div className="empty"><span className="spin" /></div>}
      </div>
      <div className="row between"><span className="xs muted">{data.total} cases</span>
        <div className="row"><button className="btn btn-ghost btn-sm" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button><button className="btn btn-ghost btn-sm" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button></div></div>
    </div>
  );
}

const A_STATUS = { offered: ['b-or b-live', 'Offered'], accepted: ['b-pur', 'Accepted'], active: ['b-blue', 'Working'], completed: ['b-ok', 'Completed'], rejected: ['b-grey', 'Rejected'], accept_timeout: ['b-bad', 'No response in time'], dispatch_timeout: ['b-bad', 'Not dispatched in time'], no_movement: ['b-bad', 'Vehicle not moving'], released: ['b-grey', 'Released'], customer: ['b-grey', 'Customer cancelled'], revoked: ['b-grey', 'Revoked by CRM'] };

const SRC = { whatsapp: ['b-ok', 'WhatsApp'], chat: ['b-ok', 'AI chat'], app: ['b-grey', 'app'], crm: ['b-grey', 'call centre'] };
function SourceBadge({ s, via }) {
  const [cls, t] = SRC[s] || ['b-grey', s];
  return <span className={`badge nodot ${cls}`}>{via ? `via ${t}` : t}</span>;
}

/** What the customer told the AI assistant, and the full conversation. */
function Intimation({ c }) {
  const k = c.intake;
  const [conv, setConv] = useState(null);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    return api.get(`/api/crm/whatsapp/conversation/${c.whatsapp}`).then(setConv).catch((e) => setErr(e.message));
  }, [c.whatsapp]);
  useEffect(() => {
    if (open && c.whatsapp) load();
  }, [open, load, c.whatsapp, c.status]);
  return (
    <div className="card">
      <div className="card-h">
        <h2>Claim intimation · {k.channel === 'chat' ? 'AI chat assistant' : 'WhatsApp assistant'}</h2>
        <div className="row" style={{ '--g': '6px' }}>
          {k.emergency && <span className="badge b-bad">Emergency</span>}
          <span className="badge b-blue nodot">{k.language === 'hi' ? 'Hindi' : 'English'}</span>
          <span className="xs muted">{fDT(k.at)}</span>
        </div>
      </div>
      <div className="p stack" style={{ padding: '14px 18px', '--g': '12px' }}>
        {k.summary && <div><div className="xs muted" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em' }}>AI summary</div><div style={{ fontSize: 15 }}>{k.summary}</div></div>}
        <dl className="kv">
          {k.service && <div><dt>Problem category</dt><dd>{k.service}</dd></div>}
          {k.location?.address && <div><dt>Location shared</dt><dd style={{ fontWeight: 400 }}>{k.location.address}{k.location.source ? <span className="xs muted"> · {k.location.source.replace('_', ' ')}</span> : ''}</dd></div>}
          {(k.answers || []).map((x, i) => <div key={i}><dt>{x.q}</dt><dd>{x.a}</dd></div>)}
        </dl>
        {c.whatsapp && (
          <div>
            <button className="btn btn-ghost btn-sm" onClick={() => setOpen(!open)}><Ic n="msg" c="s" /> {open ? 'Hide conversation' : 'Show full conversation'}</button>
            {open && (
              <div className="wa-msgs" style={{ maxHeight: 420, borderRadius: 12, marginTop: 10 }}>
                {err && <div className="note bad xs">{err}</div>}
                {!conv && !err && <span className="spin" />}
                {conv?.history.map((h) => (
                  <div key={h.id} className={cx('wa-b', h.direction === 'in' ? 'in' : 'out')} style={h.direction === 'in' ? { background: '#DCF7C5', alignSelf: 'flex-end' } : { background: '#fff', alignSelf: 'flex-start' }}>
                    <div className="xs" style={{ opacity: 0.7, fontWeight: 700 }}>{h.direction === 'in' ? 'Customer' : h.sender === 'agent' ? h.agentName || 'Agent' : 'Saathi (AI)'}</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{convText(h.msg)}</div>
                    <div className="xs" style={{ opacity: 0.6, textAlign: 'right' }}>{fTime(h.at)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
const convText = (m) => {
  if (!m) return '';
  if (m.type === 'location') return `📍 ${m.location?.address || `${m.location?.lat}, ${m.location?.lng}`}`;
  if (m.type === 'reply') return `↩ ${m.text}`;
  if (m.type === 'buttons') return `${m.text}\n[ ${m.buttons.map((b) => b.title).join(' | ')} ]`;
  if (m.type === 'list') return `${m.text}\n[ ${m.rows.map((r) => r.title).join(' | ')} ]`;
  if (m.type === 'location_request') return `${m.text}\n[ 📍 Send location ]`;
  return String(m.text || '').replace(/\*([^*\n]+)\*/g, '$1');
};

export function CaseDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [modal, setModal] = useState(null);
  const live = useCrm((s) => s.cases[id]);
  const vendors = useCrm((s) => s.vendors);
  const events = useCrm((s) => s.events);
  const { showToast, user } = useCrm();
  useTick(1000);
  const load = useCallback(() => api.get(`/api/crm/cases/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => {
    load();
  }, [load]);
  // Reload details when this case changes or emits an event (cheap, keeps assignments/events exact).
  const lastEv = events.find((e) => e.case_id === id)?.id;
  useEffect(() => {
    if (lastEv) load();
  }, [lastEv, live?.status, live?.assignment?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <div className="empty"><b>{err}</b><button className="btn btn-ghost" onClick={() => nav('/cases')}>Back to cases</button></div>;
  if (!d) return <div className="empty"><span className="spin" /></div>;
  const c = { ...d, ...(live || {}) };
  const trail = [...(d.trail || []).map((p) => ({ lat: p.lat, lng: p.lng })), ...(c.partnerLoc ? [c.partnerLoc] : [])];
  const items = [];
  if (c.loc?.lat != null) items.push({ key: 'inc', ll: c.loc, icon: () => MARKERS.incident(['todrop', 'atdrop', 'completed'].includes(c.status)), iconKey: c.status, title: 'Incident' });
  if (c.tow && c.drop?.lat != null) items.push({ key: 'drop', ll: c.drop, icon: MARKERS.drop, title: 'Drop' });
  const pos = ['completed', 'cancelled'].includes(c.status) ? null : partnerPosition(c, vendors);
  if (pos?.ll) items.push({ key: 'veh', ll: pos.ll, icon: () => (pos.trip ? MARKERS.partner(c.tow ? 'tow' : 'wrench') : MARKERS.vendorBlue('user')), iconKey: String(!!pos.trip), title: pos.trip ? c.driver?.name || 'Partner' : `${vendors[pos.vid]?.org || pos.vid} (not dispatched yet)`, z: 300 });
  const preDispatch = pos?.ll && !pos.trip && c.loc?.lat != null ? [{ key: 'offer', points: [pos.ll, c.loc], style: { color: '#6B4BD8', weight: 3, opacity: 0.6, dashArray: '4 8' } }] : [];
  const lines = trail.length > 1 ? [{ key: 'trail', points: trail, style: { color: '#97A3B6', weight: 4, opacity: 0.8 } }] : [];
  // Street route still to drive (blue) and the planned tow leg (ink), on top of the driven GPS trail (grey).
  if (c.partnerLoc && c.partnerRoute) lines.push({ key: 'route', points: remainingPath(c.partnerRoute, c.partnerLoc, c.partnerRoute.to === 'drop' ? c.drop : c.loc), style: { color: '#1363DF', weight: 5, opacity: 0.9 } });
  lines.push(...preDispatch);
  if (c.tow && c.dropRoute?.points?.length && !['todrop', 'atdrop', 'completed', 'cancelled'].includes(c.status)) lines.push({ key: 'droproute', points: routePoints(c.dropRoute), style: { color: '#0B1220', weight: 4, opacity: 0.45, dashArray: '3 9' } });
  const active = !['completed', 'cancelled'].includes(c.status);
  const a = c.assignment;
  const countdown = (deadline) => {
    const ms = new Date(deadline).getTime() - Date.now();
    if (ms <= 0) return '00:00';
    const s = Math.ceil(ms / 1000);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  const act = async (fn, msg) => {
    try {
      await fn();
      showToast(msg);
      setModal(null);
      load();
    } catch (e) {
      showToast(e.message, 'bad');
    }
  };
  return (
    <div className="stack" style={{ '--g': '16px' }}>
      <div className="card p">
        <div className="row between wrap" style={{ '--g': '14px' }}>
          <div className="row" style={{ '--g': '14px' }}>
            <button className="btn btn-ghost btn-sm" onClick={() => nav(-1)}><Ic n="left" c="s" /></button>
            <div><div className="row"><b className="mono" style={{ fontSize: 18 }}>{c.id}</b><StatusBadge c={c} />{c.paid && <span className="badge b-warn nodot">Paid {inr(c.amount)}</span>}<SourceBadge s={c.source} via />{c.whatsapp && <Link className="badge b-ok nodot" to={`/whatsapp/${c.whatsapp}`} title={c.waStatus ? `Last chat update: ${c.waStatus}` : 'Status updates go to the customer’s chat'}><Ic n="msg" c="xs" /> Live chat</Link>}</div>
              <div className="xs muted">Created {fDT(c.createdAt)} · {ISSUES[c.issue]?.t} → {SERVICES[c.service]?.t}{c.reassigned ? ' · reassigned' : ''}{c.delayed ? ' · delayed' : ''}</div></div>
          </div>
          <div className="row wrap">
            {['searching', 'assigned'].includes(c.status) && <button className="btn btn-primary" onClick={() => setModal('assign')}><Ic n="user" c="s" /> Assign partner</button>}
            {c.status === 'searching' && <button className="btn btn-ghost" onClick={() => act(() => api.post(`/api/crm/cases/${id}/retry`), 'Auto-assignment retried')}><Ic n="refresh" c="s" /> Retry auto-assign</button>}
            <button className="btn btn-ghost" onClick={() => setModal('note')}><Ic n="edit" c="s" /> Add note</button>
            {c.vcrfStatus !== 'none' && <button className="btn btn-ghost" onClick={() => setModal('vcrf')}><Ic n="docCheck" c="s" /> VCRF</button>}
            {active && <button className="btn btn-danger" onClick={() => setModal('cancel')}>Cancel case</button>}
          </div>
        </div>
        <div className="stepper" style={{ marginTop: 16 }}>
          {STAGES.map((s, i) => <div key={s.k} className={c.status === 'cancelled' ? '' : c.skip?.includes(i) ? 'sk' : i < c.stage || c.stage === 6 ? 'd' : i === c.stage ? 'c' : ''}><i />{s.t}<span className="mono muted" style={{ fontWeight: 500 }}>{fTime(c.times?.[i])}</span></div>)}
        </div>
        {c.needsAttention && !c.hold && c.status === 'searching' && <div className="note bad" style={{ marginTop: 14 }}><Ic n="alert" c="s" /><span><b>No eligible partner is online and in range.</b> Assign one manually, or call a partner and ask them to go online — the engine retries automatically.</span></div>}
        {a?.status === 'offered' && <div className="note warn" style={{ marginTop: 14 }}><Ic n="clock" c="s" /><span>Offered to <b>{a.vendorId}</b> ({a.distanceKm} km) {a.acceptDeadline - Date.now() > 3600000 ? <> — waiting for the partner to accept or reject (no accept timer).</> : <> — accept window ends in <b className="mono">{countdown(a.acceptDeadline)}</b>. If it lapses the engine moves to the next nearest partner.</>}</span></div>}
        {a?.status === 'accepted' && <div className="note info" style={{ marginTop: 14 }}><Ic n="tow" c="s" /><span><b>{a.vendorId}</b> accepted — vehicle must be dispatched within <b className="mono">{countdown(a.dispatchDeadline)}</b>.</span></div>}
        {c.flags?.length > 0 && <div className="note warn" style={{ marginTop: 14 }}><Ic n="flag" c="s" /><span>{c.flags.join(' · ')}</span></div>}
        <HoldNote c={c} act={act} />
      </div>
      <div className="cd">
        <div className="stack" style={{ '--g': '16px' }}>
          {c.intake?.probe && <ProbePanel c={c} />}
          {c.intake && <Intimation c={c} />}
          <div className="card mapcard" style={{ height: 420 }}>
            <OpsMap items={items} lines={lines} fitKey={`${c.status}:${!!pos?.ll}:${pos?.vid}`} fitPoints={[c.loc, c.tow ? c.drop : null, pos?.ll].filter(Boolean)} />
            {c.eta != null && active && c.partnerLoc && <div className="legend"><span>ETA {c.eta} min · {c.distanceKm} km {c.partnerRoute?.source === 'osrm' ? 'by road' : '(estimate)'} · last ping {ago(c.partnerLoc.at)}{c.partnerLoc.source === 'sim' ? ' (simulated)' : ''}</span></div>}
          </div>
          <CaseCalls c={c} />
          <div className="card">
            <div className="card-h"><h2>Assignment history</h2><span className="xs muted">{d.assignments.length} offer(s)</span></div>
            <table className="t"><thead><tr><th>Partner</th><th>Offered</th><th>Accepted</th><th>Dispatched</th><th>Distance</th><th>Payout</th><th>Outcome</th></tr></thead><tbody>
              {d.assignments.map((x) => { const [cls, t] = A_STATUS[x.status] || ['b-grey', x.status]; return (
                <tr key={x.id}><td><b>{x.org}</b><div className="xs muted">{x.vendor_id}{x.source === 'crm' ? ' · manual' : ''}</div></td>
                  <td className="xs">{fTimeS(x.offered_at)}</td>
                  <td className="xs">{x.accepted_at ? `${fTimeS(x.accepted_at)} (${dur((new Date(x.accepted_at) - new Date(x.offered_at)) / 1000)})` : '—'}</td>
                  <td className="xs">{x.dispatched_at ? `${fTimeS(x.dispatched_at)} (${dur((new Date(x.dispatched_at) - new Date(x.accepted_at)) / 1000)})` : '—'}</td>
                  <td className="num">{x.distance_km} km</td><td className="num">₹{x.payout}</td>
                  <td><span className={`badge ${cls}`}>{t}</span>{x.reason && <div className="xs muted">{x.reason}</div>}</td></tr>); })}
              {!d.assignments.length && <tr><td colSpan="7" className="muted">Not offered to any partner yet.</td></tr>}
            </tbody></table>
          </div>
          <div className="card">
            <div className="card-h"><h2>Audit trail</h2><span className="xs muted">{d.events.length} events</span></div>
            <div style={{ padding: '6px 18px 12px' }}><ul className="tl">
              {d.events.slice().reverse().map((e) => <li key={e.id}><time>{fTimeS(e.created_at)}</time><div><span className={cx('ty', e.tone === 'g' ? 'muted' : '')} style={{ color: e.tone === 'r' ? 'var(--bad)' : e.tone === 'o' ? 'var(--warn)' : e.tone === 'g' ? 'var(--ok)' : undefined }}>{e.type}</span> <span className="muted">{e.actor !== 'system' ? `· ${e.actor}` : ''}</span><div>{e.detail}</div></div></li>)}
            </ul></div>
          </div>
        </div>
        <div className="stack" style={{ '--g': '16px' }}>
          <JourneyPanel c={c} onChange={load} />
          <ClosurePanel c={c} act={act} />
          <div className="card p stack"><h2>Customer</h2><dl className="kv">
            <div><dt>Name</dt><dd>{c.customer?.name || '—'}</dd></div><div><dt>Mobile</dt><dd className="mono"><a href={`tel:+91${c.customer?.mobile}`}>{c.customer?.mobile}</a></dd></div>
            <div className="full"><dt>Incident</dt><dd>{c.loc?.line1}{c.loc?.line2 ? `, ${c.loc.line2}` : ''}{c.loc?.approx && <span className="badge b-warn nodot" style={{ marginLeft: 6 }}>approx.</span>}</dd></div>
            {c.landmark && <div className="full"><dt>Landmark</dt><dd>{c.landmark}</dd></div>}
            {c.tow && <div className="full"><dt>Drop</dt><dd>{c.dropLabel || '—'}</dd></div>}
            {c.description && <div className="full"><dt>Description</dt><dd style={{ fontWeight: 400 }}>{c.description}</dd></div>}
          </dl></div>
          <div className="card p stack"><h2>Vehicle & plan</h2><dl className="kv">
            <div><dt>Vehicle</dt><dd>{c.vehicle?.make} {c.vehicle?.model}</dd></div><div><dt>Registration</dt><dd className="mono">{c.vehicle?.reg}</dd></div>
            <div><dt>Type</dt><dd>{c.vehicle?.type} · {c.vehicle?.fuel}</dd></div><div><dt>Coverage</dt><dd>{c.plan ? `Plan ${c.plan.certificateNo}` : c.paid ? `Pay-per-use · ${c.method || ''}` : '—'}</dd></div>
            {c.txn && <div className="full"><dt>Transaction</dt><dd className="mono">{c.txn}</dd></div>}
            {c.vehicle?.kind === 'car' && <div><dt>Gearbox / drive</dt><dd>{[c.vehicle?.transmission || 'gearbox not known', c.vehicle?.drivetrain === 'awd' ? '4x4 / AWD' : c.vehicle?.drivetrain === '2wd' ? '2WD' : 'drive not known'].join(' · ')}</dd></div>}
            {c.towing && <div className="full"><dt>Tow method (vehicle master)</dt><dd style={{ fontWeight: 400 }}><b>{c.towing.labels.join(' → ')}</b> — {c.towing.reason}{c.towing.ask?.length ? <span className="muted"> · still to confirm: {c.towing.ask.map((k) => ({ transmission: 'gearbox', drivetrain: '4x4 / AWD', wheels_roll: 'do all wheels roll' })[k] || k).join(', ')}</span> : null}</dd></div>}
          </dl></div>
          <div className="card p stack"><h2>Partner</h2>
            {pos && <div className="row between" style={{ background: 'var(--surface-2)', borderRadius: 10, padding: '8px 10px' }}><span className="sm"><b>Partner location</b><div className="xs muted">{pos.trip ? 'Trip GPS' : pos.depot ? 'Depot (no GPS from the app)' : 'Partner app GPS'}{pos.ll ? ` · ${pos.ll.lat.toFixed(5)}, ${pos.ll.lng.toFixed(5)}` : ''}</div></span><GpsBadge pos={pos} /></div>}
            {!c.vendor && pos && <div className="sm">Offered to <b>{vendors[pos.vid]?.org || pos.vid}</b> ({pos.vid}) — {c.assignment?.distanceKm} km by road</div>}
            {c.vendor ? <dl className="kv">
            <div><dt>Partner</dt><dd>{c.vendor.org}</dd></div><div><dt>Vendor ID</dt><dd className="mono">{c.vendor.id}</dd></div>
            <div><dt>Driver</dt><dd>{c.driver?.name || 'Not dispatched yet'}</dd></div><div><dt>Driver mobile</dt><dd className="mono">{c.driver ? <a href={`tel:+91${c.driver.phone.replace(/\s/g, '')}`}>{c.driver.phone}</a> : '—'}</dd></div>
            <div><dt>Tow vehicle</dt><dd>{c.towVehicle ? `${c.towVehicle.vtype} · ${c.towVehicle.plate}` : '—'}</dd></div><div><dt>Owner mobile</dt><dd className="mono">{c.vendor.mobile}</dd></div>
          </dl> : !pos && <span className="muted">No partner yet.</span>}</div>
          {c.state === 'done' && <div className="card p row between"><span><b>Customer rating</b></span><span style={{ color: 'var(--orange)', fontSize: 18 }}>{c.rating ? '★'.repeat(c.rating) + '☆'.repeat(5 - c.rating) : <span className="muted sm">Not rated</span>}</span></div>}
        </div>
      </div>
      {modal === 'assign' && <AssignModal id={id} onClose={() => setModal(null)} onAssign={(vid) => act(() => api.post(`/api/crm/cases/${id}/assign`, { vendorId: vid }), `Offered to ${vid}`)} />}
      {modal === 'cancel' && <TextModal title="Cancel this case?" label="Reason (shared with the customer)" cta="Cancel case" danger onClose={() => setModal(null)} onSubmit={(t) => act(() => api.post(`/api/crm/cases/${id}/cancel`, { reason: t }), 'Case cancelled')} />}
      {modal === 'note' && <TextModal title="Add an internal note" label={`Note by ${user?.name}`} cta="Save note" onClose={() => setModal(null)} onSubmit={(t) => act(() => api.post(`/api/crm/cases/${id}/note`, { text: t }), 'Note added')} />}
      {modal === 'vcrf' && <VcrfModal id={id} onClose={() => setModal(null)} />}
    </div>
  );
}

function AssignModal({ id, onClose, onAssign }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.get(`/api/crm/cases/${id}/vendors`).then(setList).catch((e) => setErr(e.message));
  }, [id]);
  return (
    <Modal onClose={onClose}>
      <h3>Assign a partner</h3>
      <p className="sm muted" style={{ margin: 0 }}>Partners that offer this service and fleet type, nearest first. The partner gets the standard 5-minute accept window; any open offer is withdrawn.</p>
      {err && <div className="note bad">{err}</div>}
      {!list && !err && <div className="empty"><span className="spin" /></div>}
      {list && (list.length ? (
        <div className="card list">{list.map((v) => (
          <div key={v.id} className="li" style={{ alignItems: 'center' }}>
            <div className="grow"><b>{v.org}</b><div className="xs muted">{v.id} · {v.distanceKm} km {v.tried ? '· already offered this case' : ''}{v.pending ? ' · has a pending offer' : ''}</div></div>
            <span className={`badge ${v.online ? 'b-ok' : 'b-grey'}`}>{v.online ? 'Online' : 'Offline'}</span>
            <button className="btn btn-primary btn-sm" onClick={() => onAssign(v.id)}>Offer</button>
          </div>
        ))}</div>
      ) : <div className="note warn">No partner offers this service and fleet type.</div>)}
      <button className="btn btn-ghost" onClick={onClose}>Close</button>
    </Modal>
  );
}

function TextModal({ title, label, cta, danger, onClose, onSubmit }) {
  const [t, setT] = useState('');
  return (
    <Modal onClose={onClose}>
      <h3>{title}</h3>
      <label className="f">{label}<textarea className="input" rows={3} value={t} onChange={(e) => setT(e.target.value)} autoFocus /></label>
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-ghost" onClick={onClose}>Close</button><button className={cx('btn', danger ? 'btn-danger' : 'btn-primary')} disabled={t.trim().length < 3} onClick={() => onSubmit(t.trim())}>{cta}</button></div>
    </Modal>
  );
}

function VcrfModal({ id, onClose }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    api.get(`/api/crm/cases/${id}/vcrf`).then(setD);
  }, [id]);
  if (!d) return <Modal onClose={onClose}><div className="empty"><span className="spin" /></div></Modal>;
  const V = d.vcrf || {};
  const P = V.pickup || {};
  const D = V.drop || {};
  const SO = V.signoff || {};
  const parts = PARTS[vehicleCategory(d.vehicle)] || [];
  const Photos = ({ list }) => <div className="row wrap">{(list || []).map((p) => <a key={p.id} href={api.url(p.url)} target="_blank" rel="noreferrer"><img src={api.url(p.url)} alt="" style={{ width: 120, height: 90, objectFit: 'cover', borderRadius: 8 }} /></a>)}{!(list || []).length && <span className="muted sm">No photos</span>}</div>;
  const Sig = ({ s }) => (s ? <img src={s} alt="Signature" style={{ height: 50, background: '#fff', border: '1px solid var(--line)', borderRadius: 8 }} /> : <span className="muted sm">—</span>);
  return (
    <Modal onClose={onClose}>
      <div className="row between"><h3>VCRF · {d.id}</h3><span className={`badge ${d.status === 'ready' ? 'b-ok' : 'b-warn'}`}>{d.status === 'ready' ? 'Generated' : 'In progress'}</span></div>
      {V.legacyPdf ? <div className="note info">This case has the original PDF VCRF (available to the customer in the app).</div> : (
        <>
          <dl className="kv"><div><dt>Engine</dt><dd className="mono">{P.engine || '—'}</dd></div><div><dt>Chassis</dt><dd className="mono">{P.chassis || '—'}</dd></div></dl>
          <div><b className="sm">Parts present (pickup / drop)</b><div className="sm">{parts.map((x) => <div key={x} className="row between" style={{ borderTop: '1px dashed var(--line)', padding: '3px 0' }}><span>{x}</span><span className="mono">{P.items?.[x] ? '✓' : '✗'} / {d.tow ? (D.items?.[x] ? '✓' : '✗') : '—'}</span></div>)}</div></div>
          <div className="stack" style={{ '--g': '6px' }}><b className="sm">At incident</b><Photos list={P.photos?.inc} />{d.tow && <><b className="sm">Loading</b><Photos list={P.photos?.load} /><b className="sm">At drop</b><Photos list={D.photos?.drop} /></>}</div>
          <div className="row wrap" style={{ '--g': '18px' }}><div><div className="xs muted">Customer (pickup)</div><Sig s={P.sigCust} /></div><div><div className="xs muted">Technician</div><Sig s={P.sigTech} /></div>{d.tow && <><div><div className="xs muted">Customer (drop)</div><Sig s={D.sigCust} /></div><div><div className="xs muted">Dealer</div><Sig s={D.sigDealer} /></div></>}</div>
          <div className="xs muted">Terms accepted: {SO.terms ? `yes · ${fDT(SO.at)}` : 'not yet'} ({VCRF_TERMS.length} clauses)</div>
        </>
      )}
      <button className="btn btn-ghost" onClick={onClose}>Close</button>
    </Modal>
  );
}
