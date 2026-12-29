// Across Assist RSA Playbook on the case: what the bot asked and why it booked this service, the hold it is in,
// the technician finding, the resolution code (R01–R12), the QA root cause (RC-01–09) and the
// customer-not-responding SOP (3 attempts over 30 min).
import { useState } from 'react';
import { RESOLUTION_CODES, ROOT_CAUSES } from '@rsa/shared/playbook/codes';
import { api } from '../lib/api.js';
import { Ic, Modal, fDT, fTimeS } from '../ui.jsx';

const HOLD = {
  tech_desk: ['Technical desk', 'Playbook D1: an expert calls the customer to confirm the fault before anyone is sent.'],
  emergency: ['Emergency hold', 'Playbook D9: safety first (112 / fire / ambulance). Release to dispatch once the scene is safe.'],
  scheduled: ['Scheduled service', 'Nobody is at the vehicle now, or it is booked for later. Confirm the time with the customer, then release.'],
  coverage_check: ['Coverage check', 'Commercial use on a private policy (exclusion). Confirm a paid service and the rate card with the customer before dispatch.'],
  not_responding: ['Customer not responding', 'Three attempts over 30 minutes. SMS sent; the case stays open 24 hours, then closes as R09. It resumes when the customer gets back in touch.'],
};
const label = (list, code) => list.find((x) => x.code === code)?.label || code;
const H = ({ children }) => <div className="xs muted" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em' }}>{children}</div>;

/** Hold banner + actions, shown in the case header. */
export function HoldNote({ c, act }) {
  if (!c.hold) return null;
  const [t, why] = HOLD[c.hold] || [c.hold, ''];
  return (
    <div className="note warn row between wrap" style={{ marginTop: 14 }}>
      <span><Ic n="clock" c="s" /> <b>On hold — {t}.</b> {why} Partners are not offered this case until it is released.</span>
      {c.hold !== 'not_responding' && <button className="btn btn-primary btn-sm" onClick={() => act(() => api.post(`/api/crm/cases/${c.id}/release-hold`, {}), 'Released to dispatch')}>Release to dispatch</button>}
    </div>
  );
}

/** How the playbook diagnosed this case. */
export function ProbePanel({ c }) {
  const p = c.intake?.probe;
  const [open, setOpen] = useState(false);
  if (!p) return null;
  const o = p.outcome || {};
  const b = p.booking || {};
  const asked = (p.path || []).filter((x) => !x.auto);
  const complaint = p.complaint && typeof p.complaint === 'object' ? p.complaint : p.complaint ? { id: p.complaint, name: '' } : null;
  const emo = c.intake?.emotion;
  return (
    <div className="card">
      <div className="card-h">
        <h2>Playbook diagnosis</h2>
        <div className="row" style={{ '--g': '6px' }}>
          {p.priority && <span className={`badge ${p.priority === 'P0' ? 'b-bad' : 'b-warn'}`}>{p.priority}</span>}
          <span className="badge b-blue nodot">{b.dispatchClass || '—'}</span>
          <span className="xs muted">{p.channel} · {fDT(p.at)} · v{p.version}</span>
        </div>
      </div>
      <div className="p stack" style={{ padding: '14px 18px', '--g': '12px' }}>
        <dl className="kv">
          <div><dt>Complaint</dt><dd>{complaint ? `${complaint.id} ${complaint.name}`.trim() : '—'}</dd></div>
          <div><dt>Outcome</dt><dd>{o.id} — {o.name}</dd></div>
          <div><dt>Confidence</dt><dd>{o.confidence || '—'}</dd></div>
          <div><dt>Likely issue(s)</dt><dd className="mono">{(o.issues || []).join(', ') || '—'}</dd></div>
          <div><dt>Service</dt><dd>{b.srv} {b.srvName}{b.fallbackFrom ? <span className="muted"> · after {b.fallbackFrom} did not resolve</span> : ''}</dd></div>
          <div><dt>Alternative</dt><dd>{o.alt ? `${o.alt} ${o.altName || ''}` : '—'}</dd></div>
          {b.tech && <div><dt>Technician / equipment</dt><dd style={{ fontWeight: 400 }}>{b.tech}{b.equipment ? ` · ${b.equipment}` : ''}</dd></div>}
          {b.pays && <div><dt>Customer pays</dt><dd style={{ fontWeight: 400 }}>{b.pays}{c.intake?.consent ? <span className="badge b-ok nodot" style={{ marginLeft: 6 }}>agreed {fTimeS(c.intake.consent.at)}</span> : ''}</dd></div>}
          {o.notes && <div className="full"><dt>Agent note</dt><dd style={{ fontWeight: 400 }}>{o.notes}</dd></div>}
          {c.intake?.exclusion || p.exclusion ? <div className="full"><dt>Exclusion</dt><dd className="bad">{c.intake?.exclusion || p.exclusion}</dd></div> : null}
          {c.intake?.repeatOf && <div className="full"><dt>Repeat</dt><dd>Same vehicle completed {c.intake.repeatOf.caseId} in the last 72 h — treat as a frustrated customer.</dd></div>}
        </dl>
        {(p.safety || []).length > 0 && (
          <div><H>Safety rules given</H><div className="row wrap" style={{ '--g': '6px', marginTop: 4 }}>{p.safety.map((s) => <span key={s.id} className={`badge ${s.priority === 'P0' ? 'b-bad' : 'b-warn'} nodot`} title={s.trigger}>{s.id} {s.trigger}</span>)}</div></div>
        )}
        {(p.flags || []).filter((f) => !/^SAF-/.test(f)).length > 0 && <div><H>Flags</H><div className="sm">{p.flags.filter((f) => !/^SAF-/.test(f)).join(' · ')}</div></div>}
        {p.handoff && <div className="note warn sm"><Ic n="user" c="s" /><span>Handed to {p.handoff.to}: {p.handoff.reason}</span></div>}
        {emo && <div><H>Customer emotion</H><div className="sm">{emo.emotion} · intensity {emo.intensity}/3{emo.trend ? ` · ${emo.trend}` : ''}{emo.handover_reason ? ` · hand-over: ${emo.handover_reason}` : ''}</div></div>}
        <div>
          <button className="btn btn-ghost btn-sm" onClick={() => setOpen(!open)}><Ic n="list" c="s" /> {open ? 'Hide' : 'Show'} questions asked ({asked.length})</button>
          {open && (
            <table className="t" style={{ marginTop: 8 }}><thead><tr><th>Step</th><th>Question</th><th>Answer</th></tr></thead><tbody>
              {(p.path || []).map((x, i) => (
                <tr key={i} className={x.auto ? 'muted' : ''}>
                  <td className="mono xs">{x.q}{x.a ? ` → ${x.a.replace(`${x.q}-`, '')}` : ''}</td>
                  <td className="sm">{x.qText || (x.auto === 'safety' ? 'Safety rule' : '')}{x.auto ? <span className="xs muted"> · {x.auto === 'router' ? 'automatic' : x.auto === 'hidden' ? 'not shown (vehicle)' : x.auto === 'known' ? 'known from the record' : x.auto}</span> : ''}</td>
                  <td className="sm">{x.aText}{x.text ? <div className="xs muted">“{x.text}”</div> : null}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
      </div>
    </div>
  );
}

/** Closure: resolution code, technician finding, QA root cause, customer-not-responding attempts. */
export function ClosurePanel({ c, act }) {
  const [modal, setModal] = useState(null);
  const active = !['completed', 'cancelled'].includes(c.status);
  const f = c.finding || {};
  const planned = c.intake?.probe?.outcome?.issues || [];
  const mismatch = f.issueId && planned.length && !planned.includes(f.issueId);
  const attempts = c.contactAttempts || [];
  return (
    <div className="card p stack">
      <div className="row between"><h2>Closure (playbook)</h2>{c.resolution && <span className="badge b-blue nodot" title={label(RESOLUTION_CODES, c.resolution)}>{c.resolution}</span>}</div>
      <dl className="kv">
        <div className="full"><dt>Resolution</dt><dd>{c.resolution ? `${c.resolution} ${label(RESOLUTION_CODES, c.resolution)}` : <span className="muted">Not set yet</span>}</dd></div>
        {f.issueId && <div><dt>Technician found</dt><dd className={mismatch ? 'bad' : ''}>{f.issueId}{f.issueText ? ` — ${f.issueText}` : ''}</dd></div>}
        {f.serviceDone && <div><dt>Service done</dt><dd>{f.serviceDone}</dd></div>}
        {f.parts && <div><dt>Parts</dt><dd>{f.parts}</dd></div>}
        {f.customerPaid && <div><dt>Customer paid</dt><dd>{f.customerPaid}</dd></div>}
        {f.equipmentRight === false && <div className="full"><dt>Equipment</dt><dd className="bad">Wrong equipment sent{f.equipmentNeeded ? ` — needed ${f.equipmentNeeded}` : ''}</dd></div>}
        {f.customerConfirmed && <div><dt>Customer confirmed</dt><dd>{({ in_person: 'In person', callback: 'On a call', otp: 'By OTP', no: 'Not confirmed' })[f.customerConfirmed] || f.customerConfirmed}</dd></div>}
        {f.rootCause && <div className="full"><dt>Root cause (QA)</dt><dd>{f.rootCause} {label(ROOT_CAUSES, f.rootCause)}</dd></div>}
      </dl>
      {mismatch && !f.rootCause && <div className="note warn sm"><Ic n="flag" c="s" /><span>Diagnosis mismatch: planned {planned.join(', ')}, technician found {f.issueId}. QA to assign a root cause.</span></div>}
      <div className="row wrap" style={{ '--g': '6px' }}>
        <button className="btn btn-ghost btn-sm" onClick={() => setModal('resolution')}><Ic n="docCheck" c="s" /> {c.resolution ? 'Change' : 'Set'} resolution</button>
        {(mismatch || f.issueId) && <button className="btn btn-ghost btn-sm" onClick={() => setModal('rc')}><Ic n="flag" c="s" /> Root cause</button>}
      </div>
      {active && (
        <div className="stack" style={{ '--g': '6px', borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          <div className="row between"><b className="sm">Customer not responding</b><span className="xs muted">{attempts.length}/3 attempts</span></div>
          {attempts.map((x, i) => <div key={i} className="xs muted">{i + 1}. {fTimeS(x.at)} · {x.channel} · {x.by}</div>)}
          <div className="row" style={{ '--g': '6px' }}>
            {['call', 'whatsapp'].map((ch) => <button key={ch} className="btn btn-ghost btn-sm" disabled={c.hold === 'not_responding'} onClick={() => act(() => api.post(`/api/crm/cases/${c.id}/no-response`, { channel: ch }), 'Attempt recorded')}>No answer ({ch === 'call' ? 'call' : 'WhatsApp'})</button>)}
          </div>
          <span className="xs muted">Three attempts over 30 minutes → SMS, case kept open 24 h, then closed as R09.</span>
        </div>
      )}
      {modal === 'resolution' && <ResolutionModal c={c} onClose={() => setModal(null)} onSave={(body) => act(() => api.post(`/api/crm/cases/${c.id}/resolution`, body), 'Resolution saved').then(() => setModal(null))} />}
      {modal === 'rc' && <RootCauseModal onClose={() => setModal(null)} onSave={(code) => act(() => api.post(`/api/crm/cases/${c.id}/root-cause`, { code }), 'Root cause saved').then(() => setModal(null))} />}
    </div>
  );
}

function ResolutionModal({ c, onClose, onSave }) {
  const f0 = c.finding || {};
  const [resolution, setResolution] = useState(c.resolution || '');
  const [f, setF] = useState({ issueId: f0.issueId || '', issueText: f0.issueText || '', serviceDone: f0.serviceDone || '', parts: f0.parts || '', customerPaid: f0.customerPaid || '', equipmentRight: f0.equipmentRight !== false, equipmentNeeded: f0.equipmentNeeded || '', customerConfirmed: f0.customerConfirmed || '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v != null));
  return (
    <Modal onClose={onClose}>
      <h3>Resolution and technician finding</h3>
      <div className="stack" style={{ '--g': '10px' }}>
        <label className="f">Resolution code
          <select className="input" value={resolution} onChange={(e) => setResolution(e.target.value)}>
            <option value="">Work it out from the finding</option>
            {RESOLUTION_CODES.map((r) => <option key={r.code} value={r.code}>{r.code} {r.label}</option>)}
          </select></label>
        <div className="row" style={{ '--g': '10px' }}>
          <label className="f" style={{ flex: 1 }}>Issue found (ID)<input className="input mono" placeholder="e.g. ELE-01" value={f.issueId} onChange={set('issueId')} /></label>
          <label className="f" style={{ flex: 2 }}>What was found<input className="input" value={f.issueText} onChange={set('issueText')} /></label>
        </div>
        <div className="row" style={{ '--g': '10px' }}>
          <label className="f" style={{ flex: 1 }}>Service done (SRV)<input className="input mono" placeholder="e.g. SRV-JMP" value={f.serviceDone} onChange={set('serviceDone')} /></label>
          <label className="f" style={{ flex: 1 }}>Parts used<input className="input" value={f.parts} onChange={set('parts')} /></label>
        </div>
        <label className="f">Customer paid (items and amount)<input className="input" value={f.customerPaid} onChange={set('customerPaid')} /></label>
        <label className="row sm" style={{ '--g': '6px' }}><input type="checkbox" checked={f.equipmentRight} onChange={set('equipmentRight')} /> The right equipment was sent</label>
        {!f.equipmentRight && <label className="f">Equipment that was needed<input className="input" value={f.equipmentNeeded} onChange={set('equipmentNeeded')} /></label>}
        <label className="f">Customer confirmed the fix<select className="input" value={f.customerConfirmed} onChange={set('customerConfirmed')}><option value="">—</option><option value="in_person">In person</option><option value="callback">On a call</option><option value="otp">By OTP</option><option value="no">Not confirmed</option></select></label>
        <div className="row" style={{ justifyContent: 'flex-end', '--g': '8px' }}><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave({ ...(resolution ? { resolution } : {}), ...(Object.keys(clean).length ? { finding: clean } : {}) })}>Save</button></div>
      </div>
    </Modal>
  );
}

function RootCauseModal({ onClose, onSave }) {
  const [code, setCode] = useState('');
  return (
    <Modal onClose={onClose}>
      <h3>Root cause of the diagnosis mismatch</h3>
      <div className="stack" style={{ '--g': '10px' }}>
        {ROOT_CAUSES.map((r) => <label key={r.code} className="row sm" style={{ '--g': '8px' }}><input type="radio" name="rc" checked={code === r.code} onChange={() => setCode(r.code)} /> <b className="mono">{r.code}</b> {r.label}</label>)}
        <div className="row" style={{ justifyContent: 'flex-end', '--g': '8px' }}><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!code} onClick={() => onSave(code)}>Save</button></div>
      </div>
    </Modal>
  );
}
