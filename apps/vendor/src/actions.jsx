import { REJECT_REASONS, RELEASE_REASONS, FLOW, nextCaseStatus, initials, normPlate, suggestVT, etaMinutes } from '@rsa/shared';
import { useV, myCase, ACTIVE } from './store.js';
import { api } from './lib/api.js';
import { SND } from './lib/sound.js';
import { win, dispatchTotal } from './lib/sla.js';
import { useState } from 'react';
import { Ic, st, Plate, V, cx } from './ui/kit.jsx';

const toastErr = (e) => V().showToast(e.message, e.code === 'network' ? 'wifiOff' : 'alert');

async function run(fn, after) {
  try {
    const c = await fn();
    if (c) V().upsertCase(c);
    after?.(c);
    return c;
  } catch (e) {
    if (e.code === 'stale' || e.code === 'expired') {
      SND.bad();
      await V().loadAll().catch(() => {});
    }
    toastErr(e);
    return null;
  }
}

/* ---------------- offer ---------------- */
/** Accept = one more tap to give your ETA. Across Assist tells the customer, and calls you if the time passes. */
export function accept(id) {
  const c = V().cases.find((x) => x.id === id);
  const est = Math.max(5, Math.ceil(etaMinutes(Number(c?.distKm) || 5) / 5) * 5);
  const opts = [est, est + 5, est + 10, est + 15, est + 20, est + 30];
  V().openSheet(
    <><div className="grab" /><div className="stack" style={st('--g:12px')}>
      <h2 className="h-l">How soon can you reach?</h2>
      <p className="sm muted" style={{ margin: 0 }}>{c?.distKm != null ? `${c.distKm} km away. ` : ''}Pick a time you can keep. If it passes, Across Assist will call you for an update.</p>
      <div className="eta-grid">
        {opts.map((m) => <button key={m} className={cx('btn', m === est ? 'btn-accept' : 'btn-ghost')} onClick={() => acceptWithEta(id, m)}><span>{m} min</span></button>)}
      </div>
      <button className="btn btn-ghost" onClick={() => V().closeSheet()}>Go back</button>
    </div></>,
  );
}

const acceptWithEta = (id, etaMin) => run(() => api.post(`/api/vendor/cases/${id}/accept`, { etaMin }), (c) => {
  V().closeSheet();
  SND.done();
  V().showToast(`Case accepted · ETA ${etaMin} min. Dispatch a vehicle within ${win(dispatchTotal(c))}.`);
});

export function rejectSheet(id) {
  let reason = REJECT_REASONS[0];
  V().openSheet(
    <><div className="grab" /><div className="stack" style={st('--g:12px')}>
      <h2 className="h-l">Reject this case?</h2>
      <p className="sm muted" style={{ margin: 0 }}>The bot will reassign it to the next nearest partner straight away. Tell us why so we can route better.</p>
      <div>{REJECT_REASONS.map((r, i) => <label key={r} className="radio"><input type="radio" name="rr" defaultChecked={i === 0} onChange={() => (reason = r)} />{r}</label>)}</div>
      <button className="btn btn-danger" onClick={() => run(() => api.post(`/api/vendor/cases/${id}/reject`, { reason }), () => { V().closeSheet(); V().showToast('Case rejected. Across Assist will reassign it.', 'info'); V().go('home'); })}>Reject case</button>
      <button className="btn btn-ghost" onClick={() => V().closeSheet()}>Go back</button>
    </div></>,
  );
}

/* ---------------- dispatch ---------------- */
export function dspErrors(f = {}) {
  const e = [];
  if (!f.vtype) e.push(['vtype', 'Choose the vehicle type you are sending']);
  const pl = String(f.plate || '').replace(/[^A-Za-z0-9]/g, '');
  if (pl.length < 6 || pl.length > 10 || !/[A-Za-z]/.test(pl) || !/\d/.test(pl)) e.push(['plate', 'Enter the vehicle registration number, e.g. HR 55 AB 2291']);
  if (!/^[A-Za-z]+( [A-Za-z]+)*$/.test(String(f.name || '').trim()) || String(f.name || '').trim().length < 3) e.push(['name', "Enter the driver's full name (letters only)"]);
  if (!/^[6-9]\d{9}$/.test(String(f.phone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''))) e.push(['phone', 'Enter a valid 10-digit mobile number']);
  return e;
}
export const cleanName = (v) => String(v || '').replace(/[^A-Za-z ]/g, '').replace(/ {2,}/g, ' ').replace(/^ /, '').slice(0, 50);
export const cleanPlate = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/ {2,}/g, ' ').slice(0, 13);
export const cleanMob = (v) => {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length > 10 && /^(91|0)/.test(d)) d = d.replace(/^(91|0)/, '');
  return d.slice(0, 10);
};
const fmtMob = (m) => {
  const d = String(m || '').replace(/\D/g, '');
  return d.length === 10 ? d.slice(0, 5) + ' ' + d.slice(5) : d;
};

export function dispatchSheet(id) {
  const s = V();
  const c = myCase(s, id);
  const f = { plate: '', name: '', phone: '', vtype: c ? suggestVT(c, s.vendor?.caps || []) : '', ...(s.ui.dsp[id] || {}) };
  const e = dspErrors(f);
  if (e.length) {
    s.setUi({ dspTried: { ...s.ui.dspTried, [id]: 1 } });
    setTimeout(() => {
      const el = document.getElementById('dsp_' + e[0][0]);
      if (el) {
        el.scrollIntoView({ block: 'center' });
        el.focus({ preventScroll: true });
      }
    }, 30);
    return;
  }
  s.openSheet(
    <><div className="grab" /><div className="stack" style={st('--g:14px')}>
      <h2 className="h-l">Dispatch now?</h2>
      <div className="sec-card" style={{ background: 'var(--surface-2)' }}>
        <div className="row"><span className="svc-ic"><Ic n="tow" /></span><div className="grow"><small className="xs muted">{f.vtype}</small><div><Plate reg={normPlate(f.plate)} /></div></div></div>
        <div className="row"><span className="avatar" style={st('width:44px;height:44px;font-size:14px')}>{initials(f.name)}</span><div className="grow"><b className="h-s">{f.name.trim()}</b><div className="mono sm muted">+91 {fmtMob(f.phone)}</div></div></div>
      </div>
      <div className="note info"><Ic n="pin" c="s" /><span>Live GPS tracking starts as soon as you dispatch. Across Assist and the customer will see the vehicle on the map.</span></div>
      <button className="btn btn-dispatch" onClick={(ev) => { ev.currentTarget.disabled = true; run(() => api.post(`/api/vendor/cases/${id}/dispatch`, f), () => { V().closeSheet(); SND.done(); V().showToast('Vehicle dispatched. Live tracking has started.'); }).finally(() => V().closeSheet()); }}>Confirm dispatch</button>
      <button className="btn btn-ghost" onClick={() => V().closeSheet()}>Edit details</button>
    </div></>,
  );
}

export function releaseSheet(id) {
  let reason = RELEASE_REASONS[0];
  V().openSheet(
    <><div className="grab" /><div className="stack" style={st('--g:12px')}>
      <h2 className="h-l">Release this case?</h2>
      <p className="sm muted" style={{ margin: 0 }}>Releasing after accepting affects your acceptance score. The case goes back to the bot for reassignment immediately.</p>
      <div>{RELEASE_REASONS.map((r, i) => <label key={r} className="radio"><input type="radio" name="rl" defaultChecked={i === 0} onChange={() => (reason = r)} />{r}</label>)}</div>
      <button className="btn btn-danger" onClick={() => run(() => api.post(`/api/vendor/cases/${id}/release`, { reason }), () => { V().closeSheet(); V().showToast('Case released for reassignment.', 'info'); V().go('home'); })}>Release case</button>
      <button className="btn btn-ghost" onClick={() => V().closeSheet()}>Go back</button>
    </div></>,
  );
}

/* ---------------- technician finding (playbook: mandatory before closure) ---------------- */
const CONFIRMED_BY = [['in_person', 'Customer confirmed in person'], ['callback', 'Confirmed on a call'], ['otp', 'Confirmed by OTP'], ['no', 'Customer not satisfied / not confirmed']];

function FindingSheet({ c, onSubmit }) {
  const p = c.playbook || {};
  const services = [p.service, p.alternative, 'Towing', 'Other'].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i);
  const [f, setF] = useState({ matched: 'yes', issueText: '', serviceDone: p.service || services[0], parts: '', customerPaid: '', equipmentRight: true, equipmentNeeded: '', customerConfirmed: 'in_person' });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const ok = f.serviceDone && (f.matched === 'yes' || f.issueText.trim().length >= 3) && (f.equipmentRight || f.equipmentNeeded.trim().length >= 3);
  return (
    <><div className="grab" /><div className="stack" style={st('--g:12px')}>
      <h2 className="h-l">What did you find?</h2>
      <p className="sm muted" style={{ margin: 0 }}>Required before closing. It checks the bot's diagnosis{p.outcome ? ` (“${p.outcome}”)` : ''}.</p>
      <div><b className="sm">Was the problem what we told you?</b>
        <label className="radio"><input type="radio" name="fm" checked={f.matched === 'yes'} onChange={() => set('matched', 'yes')} />Yes, as diagnosed</label>
        <label className="radio"><input type="radio" name="fm" checked={f.matched === 'no'} onChange={() => set('matched', 'no')} />No, something else</label></div>
      {f.matched === 'no' && <textarea className="input" rows={2} placeholder="What was actually wrong?" value={f.issueText} onChange={(e) => set('issueText', e.target.value)} />}
      <div><b className="sm">Service done</b>{services.map((x) => <label key={x} className="radio"><input type="radio" name="fs" checked={f.serviceDone === x} onChange={() => set('serviceDone', x)} />{x}</label>)}</div>
      <input className="input" placeholder="Parts used (if any)" value={f.parts} onChange={(e) => set('parts', e.target.value)} />
      <input className="input" placeholder="Customer paid (items and ₹, if any)" value={f.customerPaid} onChange={(e) => set('customerPaid', e.target.value)} />
      <div><b className="sm">Was the right equipment sent?</b>
        <label className="radio"><input type="radio" name="fe" checked={f.equipmentRight} onChange={() => set('equipmentRight', true)} />Yes</label>
        <label className="radio"><input type="radio" name="fe" checked={!f.equipmentRight} onChange={() => set('equipmentRight', false)} />No</label></div>
      {!f.equipmentRight && <input className="input" placeholder="What was needed? (e.g. flatbed, winch)" value={f.equipmentNeeded} onChange={(e) => set('equipmentNeeded', e.target.value)} />}
      <div><b className="sm">Customer confirmation</b>{CONFIRMED_BY.map(([k, t]) => <label key={k} className="radio"><input type="radio" name="fc" checked={f.customerConfirmed === k} onChange={() => set('customerConfirmed', k)} />{t}</label>)}</div>
      <button className="btn btn-primary" disabled={!ok} onClick={() => onSubmit({
        ...(f.matched === 'no' ? { issueText: f.issueText.trim() } : p.issues?.[0] ? { issueId: p.issues[0] } : {}),
        serviceDone: f.serviceDone, ...(f.parts.trim() ? { parts: f.parts.trim() } : {}), ...(f.customerPaid.trim() ? { customerPaid: f.customerPaid.trim() } : {}),
        equipmentRight: f.equipmentRight, ...(!f.equipmentRight ? { equipmentNeeded: f.equipmentNeeded.trim() } : {}), customerConfirmed: f.customerConfirmed,
      })}>Save and complete the case</button>
      <button className="btn btn-ghost" onClick={() => V().closeSheet()}>Go back</button>
    </div></>
  );
}

function findingSheet(c) {
  V().openSheet(<FindingSheet c={c} onSubmit={(finding) => { V().closeSheet(); advanceStatus(c.id, false, finding); }} />);
}

/* ---------------- status journey ---------------- */
export async function advanceStatus(id, force = false, finding = null) {
  const c = myCase(V(), id);
  if (!c) return;
  const n = nextCaseStatus(c.status, c.tow);
  const step = FLOW.find((f) => f.k === n);
  if (n === 'completed' && c.findingRequired && !finding) return findingSheet(c);
  try {
    const res = await api.post(`/api/vendor/cases/${id}/advance`, { force, ...(finding ? { finding } : {}) });
    V().upsertCase(res);
    if (res.status === 'completed') {
      SND.done();
      V().setUi({ justDone: id });
      if (!(res.vcrfStatus === 'ready')) setTimeout(() => V().showToast('Case completed. The VCRF is still pending — you can fill it from the case.', 'docCheck'), 1300);
    } else V().showToast(`${step?.t} · customer notified`);
    if (res.status === 'reached') setTimeout(() => V().showToast('VCRF is now unlocked. Fill it any time from here on.', 'docCheck'), 1300);
  } catch (e) {
    if (e.code === 'geofence') {
      V().openSheet(
        <><div className="grab" /><div className="stack" style={st('--g:14px')}>
          <div className="svc-ic o" style={st('width:52px;height:52px')}><Ic n="pin" /></div>
          <h2 className="h-l">{e.message}</h2>
          <p className="sm muted" style={{ margin: 0 }}>GPS shows the vehicle hasn't reached the {e.details?.status === 'reached' ? 'incident' : 'drop'} location yet. Mark it reached only if the driver is actually there — the update is flagged to Across Assist for review.</p>
          <button className="btn btn-primary" onClick={() => V().closeSheet()}>Keep driving</button>
          <button className="btn btn-ghost" onClick={() => { V().closeSheet(); advanceStatus(id, true, finding); }}>Mark reached anyway</button>
        </div></>,
      );
      return;
    }
    if (e.code === 'finding_required') return findingSheet(c);
    toastErr(e);
    if (e.code === 'stale') V().loadAll().catch(() => {});
  }
}

/* ---------------- availability & session ---------------- */
export async function toggleOnline() {
  const s = V();
  const next = !s.online;
  if (!next && s.cases.some((c) => c.status === 'offered')) return s.showToast('Respond to the pending case before going offline.', 'info');
  try {
    await api.post('/api/vendor/online', { online: next });
    s.set({ online: next });
    s.showToast(next ? "You're online. New cases will come to you." : "You're offline. Active cases continue as normal.", next ? 'check' : 'ban');
  } catch (e) {
    toastErr(e);
  }
}

export function logout(force) {
  const s = V();
  const live = s.cases.filter((c) => ACTIVE.includes(c.status));
  if (live.length && !force) {
    s.openSheet(
      <><div className="grab" /><div className="stack" style={st('--g:14px')}>
        <div className="svc-ic o" style={st('width:52px;height:52px')}><Ic n="alert" /></div>
        <h2 className="h-l">You have {live.length} active case{live.length > 1 ? 's' : ''}</h2>
        <p className="sm muted" style={{ margin: 0 }}>Timers keep running on the server after you log out. Cases you don't accept or dispatch in time will be reassigned.</p>
        <button className="btn btn-primary" onClick={() => V().closeSheet()}>Stay logged in</button>
        <button className="btn btn-danger" onClick={() => { V().closeSheet(); logout(true); }}>Log out anyway</button>
      </div></>,
    );
    return;
  }
  s.logout();
  try {
    history.replaceState({ v: 1 }, '');
  } catch {}
}

export function forgotPw() {
  V().openSheet(<ForgotSheet />);
}
function ForgotSheet() {
  return (
    <><div className="grab" />
      <form className="stack" style={st('--g:14px')} onSubmit={async (e) => {
        e.preventDefault();
        const id = e.currentTarget.elements.fpId.value.trim();
        const errEl = document.getElementById('fpErr');
        try {
          const r = await api.post('/api/auth/vendor/forgot', { id });
          V().closeSheet();
          V().showToast(`Reset link sent by SMS to the registered mobile ending ${r.sentTo}.`, 'send');
        } catch {
          errEl.hidden = false;
        }
      }}>
        <h2 className="h-l">Reset your password</h2>
        <p className="sm muted" style={{ margin: 0 }}>We'll send a reset link by SMS to the mobile number registered with your Vendor ID.</p>
        <div className="field"><label htmlFor="fpId">Vendor ID</label><input className="input" id="fpId" name="fpId" placeholder="e.g. VND-1042" /></div>
        <div className="err" id="fpErr" hidden><Ic n="alert" c="xs" />We couldn't find that Vendor ID.</div>
        <button className="btn btn-primary">Send reset link</button>
        <p className="xs muted" style={st('margin:0;text-align:center')}>Can't access your registered mobile? Call partner support on 0120-4501405.</p>
      </form>
    </>
  );
}
