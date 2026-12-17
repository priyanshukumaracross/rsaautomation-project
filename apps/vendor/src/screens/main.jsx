import { useEffect, useState } from 'react';
import { SERVICES, CANCEL, CAPS, HELP, SLA, nextCaseStatus, FLOW } from '@rsa/shared';
import { useV, ACTIVE, INPROG, urg } from '../store.js';
import { api } from '../lib/api.js';
import { SND } from '../lib/sound.js';
import { Ic, st, cx, Plate, Spin, StatusBadge, LangSwitch, openCase, cd, fT, fDT, fDur, startOfDay, DAY, mapsQ, useNow, logo } from '../ui/kit.jsx';
import { toggleOnline, logout, forgotPw } from '../actions.jsx';
import { acceptTotal, acceptTimerOn, dispatchTotal, acceptWarn, dispatchWarn, win, slaCfg, awaitingMovement } from '../lib/sla.js';
import { vDone, vPending, VcrfCards, Timeline, LocBlock, CustBlock, VehBlock } from './job.jsx';

/* ================= LOGIN ================= */
export function Login() {
  const s = useV();
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const saved = s.session || (() => { try { return JSON.parse(localStorage.getItem('aa_vendor_session') || 'null'); } catch { return null; } })();
  async function submit(e) {
    e.preventDefault();
    SND.unlock();
    const f = e.currentTarget.elements;
    const id = f.lgId.value.trim();
    const password = f.lgPw.value;
    const remember = f.lgRem.checked;
    const errs = {};
    if (!id) errs.id = 'Enter your Vendor ID or registered mobile number.';
    if (!password) errs.pw = 'Enter your password.';
    setErr(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const r = await api.post('/api/auth/vendor/login', { id, password, remember });
      const session = { vid: r.vendorId, at: Date.now(), until: Date.now() + 12 * 3600e3, rem: remember };
      useV.getState().setToken(r.token, remember ? session : null);
      useV.getState().set({ session });
      const v = await useV.getState().loadAll();
      if (!v.online) await api.post('/api/vendor/online', { online: true }).then(() => useV.getState().set({ online: true })).catch(() => {});
      useV.getState().go('home');
      useV.getState().showToast(`Welcome, ${v.org.split(' ')[0]} team`, 'user');
      openPendingOffer();
    } catch (e2) {
      setErr({ form: e2.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login">
      <div className="login-top">
        <div className="row between"><div className="logo-chip" style={{ padding: '6px 8px' }}><img className="logo" src={logo} alt="Across Assist — Trust | Care | Protect" style={{ height: 44 }} /></div><LangSwitch cls="dark" /></div>
        <div className="eyebrow">Partner app</div>
        <h1>Log in to receive roadside cases</h1>
        <p>For registered Across Assist service partners only.</p>
      </div>
      <form className="login-card" onSubmit={submit} noValidate>
        {err.form && <div className="note bad" role="alert"><Ic n="alert" c="s" /><span>{err.form}</span></div>}
        <div className="field"><label htmlFor="lgId">Vendor ID or registered mobile</label>
          <input className={cx('input', err.id && 'bad')} id="lgId" name="lgId" autoComplete="username" placeholder="e.g. VND-1042" defaultValue={saved?.vid || ''} aria-invalid={!!err.id} />
          {err.id && <div className="err"><Ic n="alert" c="xs" />{err.id}</div>}</div>
        <div className="field"><label htmlFor="lgPw">Password</label>
          <div className="pw"><input className={cx('input', err.pw && 'bad')} id="lgPw" name="lgPw" type={show ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter password" aria-invalid={!!err.pw} />
            <button type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}><Ic n={show ? 'eyeOff' : 'eye'} c="s" /></button></div>
          {err.pw && <div className="err"><Ic n="alert" c="xs" />{err.pw}</div>}</div>
        <div className="row between">
          <label className="check" style={{ alignItems: 'center' }}><input type="checkbox" id="lgRem" name="lgRem" defaultChecked /> Remember me</label>
          <button type="button" className="link" onClick={forgotPw}>Forgot password?</button>
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? <Spin /> : 'Log in'}</button>
      </form>
      {import.meta.env.DEV && <div className="sim-note"><Ic n="lock" c="xs" /><span>Dev logins: VND-1042 / Balaji@123 · VND-2087 / Quick@123 · VND-1107 / Highway@123</span></div>}
    </div>
  );
}

/** A case offered while the partner was away opens straight away (timer is already running on the server). */
export function openPendingOffer() {
  const st = useV.getState();
  const offer = st.cases.filter((c) => c.status === 'offered').sort((a, b) => a.acceptDeadline - b.acceptDeadline)[0];
  if (offer) {
    SND.newCase();
    st.go('job', { id: offer.id });
  }
}

/* ================= HOME ================= */
function metrics(cases, start) {
  const cs = cases.filter((c) => c.assignedAt >= start);
  const resolved = cs.filter((c) => c.times.accepted || c.cancel === 'rejected' || c.cancel === 'accept_timeout');
  const acc = cs.filter((c) => c.times.accepted);
  const dsp = cs.filter((c) => c.times.dispatched && c.times.accepted);
  const slaBase = cs.filter((c) => c.status !== 'offered' && c.status !== 'accepted' && c.cancel !== 'rejected' && c.cancel !== 'customer');
  const slaOk = slaBase.filter((c) => c.times.accepted && c.times.accepted - c.assignedAt <= acceptTotal(c) && c.times.dispatched && c.times.dispatched - c.times.accepted <= dispatchTotal(c));
  return {
    recv: cs.length,
    awaiting: cases.filter((c) => c.status === 'offered').length,
    accepted: cases.filter((c) => c.status === 'accepted').length,
    dispatched: dsp.length,
    inprog: cases.filter((c) => INPROG.includes(c.status)).length,
    completed: cs.filter((c) => c.status === 'completed').length,
    cancelled: cs.filter((c) => c.status === 'cancelled').length,
    accRate: resolved.length ? Math.round((acc.length / resolved.length) * 100) : null,
    avgDsp: dsp.length ? dsp.reduce((x, c) => x + (c.times.dispatched - c.times.accepted), 0) / dsp.length : null,
    sla: slaBase.length ? Math.round((slaOk.length / slaBase.length) * 100) : null,
  };
}

export function Home() {
  const s = useV();
  useNow(1000);
  const Vd = s.vendor;
  if (!Vd) return null;
  const unread = s.notifs.filter((x) => !x.read).length;
  const act = s.cases.filter((c) => ACTIVE.includes(c.status)).sort((a, b) => urg(a) - urg(b)).concat(s.cases.filter(vPending));
  const period = s.ui.period;
  const pStart = period === 'today' ? startOfDay(Date.now()) : Date.now() - (period === '7d' ? 7 : 30) * DAY;
  const today = metrics(s.cases, startOfDay(Date.now()));
  const m = metrics(s.cases, pStart);
  const kp = (cls, icn, val, lbl, filter, attn) => (
    <button key={lbl} className={cx('kpi', cls, attn && 'attn')} onClick={() => { s.setUi({ cf: filter, seg: ['completed', 'cancelled'].includes(filter) ? filter : 'active', cperiod: ['completed', 'cancelled', 'received', 'dispatched'].includes(filter) ? period : 'all' }); s.go('cases'); }}>
      <span className="ki"><Ic n={icn} c="s" /></span><span><b className="num">{val}</b><small>{lbl}</small></span>
    </button>
  );
  return (
    <>
      <div className="vhero">
        <div className="home-top" style={{ padding: '4px 12px 0 16px' }}>
          <div className="logo-chip"><img className="logo" src={logo} alt="Across Assist" style={{ height: 36 }} /></div>
          <div className="row" style={st('--g:2px')}><LangSwitch cls="hero" short />
            <button className="icon-btn" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} onClick={() => s.go('alerts')}><Ic n="bell" />{unread ? <span className="dot" /> : null}</button>
            <button className="icon-btn" aria-label="Profile and settings" onClick={() => s.go('profile')}><Ic n="user" /></button></div>
        </div>
        <div className="pad" style={{ marginTop: 14 }}><div className="row" style={st('--g:8px')}><span className="vid">{Vd.id}</span><span className="xs" style={{ color: '#D3E2FB' }}>{Vd.zone}</span></div>
          <h1 className="h-l" style={st('color:#fff;margin-top:6px')}>{Vd.org}</h1></div>
      </div>
      <div className={cx('avail', !s.online && 'off')}>
        <div className="grow"><div className="st"><i />{s.online ? "You're online" : "You're offline"}</div><small>{s.online ? 'Receiving new cases from Across Assist' : "You won't be assigned new cases"}</small></div>
        <button className={cx('sw', s.online && 'on')} role="switch" aria-checked={s.online} aria-label="Available for new cases" onClick={toggleOnline} />
      </div>
      <div className="sec"><div className="sec-title"><h2 className="h-m">Needs your action</h2>{act.length ? <span className="badge b-warn" data-nodot>{act.length} active</span> : null}</div>
        <div className="stack" style={st('--g:10px')}>
          {act.length ? act.map((c) => <ActCard key={c.assignmentId} c={c} />) : (
            <div className={cx('idle', !s.online && 'off')}><div className="radar-dot"><Ic n={s.online ? 'bell' : 'ban'} c="l" /></div><b className="h-s">{s.online ? 'Waiting for new cases' : "You're offline"}</b><span className="sm muted">{s.online ? `Keep the app open. You'll hear a chime${acceptTimerOn() ? ` and get ${win(slaCfg().acceptMs)} to accept` : ''} when a case is assigned.` : 'Go online to start receiving roadside cases.'}</span></div>
          )}
        </div></div>
      <div className="sec"><div className="sec-title"><h2 className="h-m">Today's performance</h2></div>
        <div className="perf">
          <div className="pf"><span>Completed today</span><b className="num">{today.completed}</b><em>{today.recv} cases received</em></div>
          <div className="pf"><span>Acceptance rate</span><b className="num">{today.accRate ?? '—'}<small>{today.accRate != null ? '%' : ''}</small></b><div className="bar"><i className={(today.accRate ?? 0) >= 90 ? 'ok' : 'w'} style={{ width: `${today.accRate ?? 0}%` }} /></div></div>
          <div className="pf"><span>Avg dispatch time</span><b className="num">{today.avgDsp != null ? fDur(today.avgDsp).replace(/ \d+( से|s)$/, '') : '—'}</b><em>{`Target: under ${win(slaCfg().dispatchMs)}`}</em></div>
          <div className="pf"><span>SLA compliance</span><b className="num">{today.sla ?? '—'}<small>{today.sla != null ? '%' : ''}</small></b><div className="bar"><i className={(today.sla ?? 0) >= 90 ? 'ok' : 'w'} style={{ width: `${today.sla ?? 0}%` }} /></div></div>
        </div></div>
      <div className="sec"><div className="sec-title"><h2 className="h-m">Case overview</h2></div>
        <div className="seg" role="tablist" aria-label="Period">{[['today', 'Today'], ['7d', '7 days'], ['30d', '30 days']].map(([k, l]) => <button key={k} role="tab" aria-selected={period === k} className={period === k ? 'on' : ''} onClick={() => s.setUi({ period: k })}>{l}</button>)}</div>
        <div className="kpis">
          {kp('k-blue', 'inbox', m.recv, 'New cases received', 'received')}
          {kp('k-or', 'hourglass', m.awaiting, 'Awaiting acceptance', 'offered', m.awaiting)}
          {kp('k-pur', 'check', m.accepted, 'Accepted · awaiting dispatch', 'accepted', m.accepted)}
          {kp('k-blue', 'tow', m.dispatched, 'Vehicles dispatched', 'dispatched')}
          {kp('k-ink', 'route', m.inprog, 'Cases in progress', 'inprog')}
          {kp('k-ok', 'docCheck', m.completed, 'Cases completed', 'completed')}
          {kp('k-bad wide', 'ban', m.cancelled, 'Cases cancelled or reassigned', 'cancelled')}
        </div>
        <p className="xs muted" style={{ margin: '10px 2px 0' }}>Awaiting, accepted and in-progress show live counts. Others cover the selected period.</p></div>
      <div className="spacer" /><div style={{ height: 12 }} />
    </>
  );
}

function ActCard({ c }) {
  const s = useV();
  const svc = SERVICES[c.svc];
  const go = () => s.go('job', { id: c.id });
  if (c.status === 'completed') {
    return <button className="act-card ofr" onClick={go}><div className="row between"><span className="badge b-warn">VCRF pending</span><span className="idl mono xs muted">{c.id.slice(-6)}</span></div>
      <div className="row"><span className="svc-ic o"><Ic n="docCheck" /></span><div className="grow"><b className="h-s">Complete the VCRF</b><div className="sm muted">{svc.short} · {c.vehicle.reg} · completed {fT(c.times.completed)}</div></div><Ic n="right" c="s" /></div></button>;
  }
  if (c.status === 'offered') {
    const rem = c.acceptDeadline - Date.now();
    const timed = acceptTimerOn();
    const hot = timed && rem <= acceptWarn(c);
    return <button className={cx('act-card ofr', hot && 'hot')} onClick={go}><div className="row between"><span className="badge b-warn b-live">New case · respond now</span>{timed && <span className={cx('cd-chip', hot && 'hot')}>{cd(rem)}</span>}</div>
      <div className="row"><span className="svc-ic o"><Ic n={svc.ic} /></span><div className="grow"><b className="h-s">{svc.t}</b><div className="sm muted">{c.vehicle.make} {c.vehicle.model} · {c.distKm} km away</div></div></div>
      <div className="row between"><span className="xs muted">{c.incident.l1}</span><span className="pill-btn" style={st('background:var(--go);color:#fff')}>Review & accept</span></div></button>;
  }
  if (c.status === 'accepted') {
    const rem = c.dispatchDeadline - Date.now();
    const hot = rem <= dispatchWarn(c);
    return <button className={cx('act-card dsp', hot && 'hot')} onClick={go}><div className="row between"><span className="badge b-blue">Accepted · dispatch a vehicle</span><span className={cx('cd-chip', hot && 'hot')}>{cd(rem)}</span></div>
      <div className="row"><span className="svc-ic"><Ic n={svc.ic} /></span><div className="grow"><b className="h-s">{svc.t}</b><div className="sm muted">{c.vehicle.reg} · {c.customer.name}</div></div></div>
      <div className="row between"><span className="xs muted">Case is reassigned if not dispatched in time</span><span className="pill-btn" style={st('background:var(--orange);color:var(--ink)')}>Dispatch</span></div></button>;
  }
  const n = nextCaseStatus(c.status, c.tow);
  if (awaitingMovement(c) && c.stallWarnedAt) {
    return <button className="act-card dsp hot" onClick={go}><div className="row between"><span className="badge b-bad b-live">Vehicle not moving</span><span className="cd-chip hot">{cd(c.stallDeadline - Date.now())}</span></div>
      <div className="row"><span className="svc-ic"><Ic n="tow" /></span><div className="grow"><b className="h-s">{c.assign?.driver.name} · {c.assign?.vehicle.plate}</b><div className="sm muted">Start driving now or the case will be reassigned</div></div><Ic n="right" c="s" /></div></button>;
  }
  return <button className="act-card" onClick={go}><div className="row between"><span className="badge b-blue b-live">{FLOW.find((f) => f.k === c.status)?.t}</span><span className="idl mono xs muted">{c.id.slice(-6)}</span></div>
    <div className="row"><span className="svc-ic"><Ic n={svc.ic} /></span><div className="grow"><b className="h-s">{c.assign?.driver.name} · {c.assign?.vehicle.plate}</b><div className="sm muted">{svc.short} for {c.customer.name}</div></div><Ic n="right" c="s" /></div>
    {n && <span className="xs muted">Next: {FLOW.find((f) => f.k === n)?.t}{c.times.reached && !vDone(c) ? ' · VCRF pending' : ''}</span>}</button>;
}

/* ================= CASES ================= */
export function Cases() {
  const s = useV();
  useNow(1000);
  const { seg = 'active', q = '', cperiod: per = 'all', cf } = s.ui;
  const ql = q.toLowerCase();
  const start = per === 'today' ? startOfDay(Date.now()) : per === '7d' ? Date.now() - 7 * DAY : per === '30d' ? Date.now() - 30 * DAY : 0;
  const all = s.cases;
  const inSeg = (c) => (seg === 'all' ? true : seg === 'active' ? ACTIVE.includes(c.status) : seg === 'completed' ? c.status === 'completed' : c.status === 'cancelled');
  const cfOk = (c) => !cf || cf === 'received' || (cf === 'offered' && c.status === 'offered') || (cf === 'accepted' && c.status === 'accepted') || (cf === 'inprog' && INPROG.includes(c.status)) || (cf === 'dispatched' && c.times.dispatched) || ['completed', 'cancelled'].includes(cf);
  const match = (c) => !ql || [c.id, c.vehicle.reg, c.customer.name, `${c.vehicle.make} ${c.vehicle.model}`].some((x) => String(x).toLowerCase().includes(ql));
  const base = all.filter((c) => c.assignedAt >= start || (seg === 'active' && ACTIVE.includes(c.status)));
  const counts = { all: base.length, active: all.filter((c) => ACTIVE.includes(c.status)).length, completed: base.filter((c) => c.status === 'completed').length, cancelled: base.filter((c) => c.status === 'cancelled').length };
  const list = cf === 'dispatched' || cf === 'received' ? base.filter((c) => cfOk(c) && match(c)) : base.filter((c) => inSeg(c) && cfOk(c) && match(c));
  const cfName = { received: 'All received', offered: 'Awaiting acceptance', accepted: 'Awaiting dispatch', inprog: 'In progress', dispatched: 'Vehicles dispatched' }[cf];
  return (
    <>
      <div className="hdr"><div className="t" style={{ paddingLeft: 8 }}><h1 className="h-l">My cases</h1><div className="xs muted">Only cases assigned to {s.vendor?.id}</div></div></div>
      <div className="pad stack" style={st('--g:12px')}>
        <label className="search"><Ic n="search" c="s" /><input type="search" placeholder="Search case ID, number plate, customer" value={q} onChange={(e) => s.setUi({ q: e.target.value })} aria-label="Search cases" /></label>
        {cf && !['completed', 'cancelled'].includes(cf) ? null : (
          <div className="seg four" role="tablist" aria-label="Case status">{[['active', 'Active'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['all', 'All assigned']].map(([k, l]) => <button key={k} role="tab" aria-selected={seg === k} className={seg === k ? 'on' : ''} onClick={() => s.setUi({ seg: k, cf: null })}>{l}<span>{counts[k]}</span></button>)}</div>
        )}
      </div>
      <div className="filters" style={{ marginTop: 2 }}>
        {cfName && <button className="fchip tag" onClick={() => s.setUi({ cf: null })}>{cfName} <Ic n="x" c="xs" /></button>}
        {[['all', 'All time'], ['today', 'Today'], ['7d', '7 days'], ['30d', '30 days']].map(([k, l]) => <button key={k} className={cx('fchip', per === k && 'on')} onClick={() => s.setUi({ cperiod: k })}>{l}</button>)}
      </div>
      <div className="pad stack" style={st('--g:10px;margin-top:12px')}>
        {list.length ? list.map((c) => <CaseCard key={c.assignmentId} c={c} />) : (
          <div className="empty"><div className="eic"><Ic n={seg === 'cancelled' ? 'ban' : 'inbox'} c="l" /></div><b className="h-s">{q ? 'No matching cases' : seg === 'active' ? 'No active cases' : 'Nothing here yet'}</b><span className="sm muted">{q ? 'Try a different case ID or number plate.' : seg === 'active' ? 'New assignments will appear here and on Home.' : 'Try a longer period.'}</span></div>
        )}
      </div>
      <div style={{ height: 96 }} />
    </>
  );
}

function CaseCard({ c }) {
  const svc = SERVICES[c.svc];
  const t = c.times.completed || c.times.cancelled || c.assignedAt;
  const timer = c.status === 'offered' ? (acceptTimerOn() ? <span className="cd-chip">{cd(c.acceptDeadline - Date.now())}</span> : null) : c.status === 'accepted' ? <span className="cd-chip">{cd(c.dispatchDeadline - Date.now())}</span> : null;
  return (
    <button className="ccard" onClick={() => openCase(c.id)}>
      <div className="row between"><span className="idl">{c.id}</span>{timer || <StatusBadge c={c} />}</div>
      <div className="row"><span className={cx('svc-ic', c.status === 'cancelled' ? 'g' : c.status === 'offered' && 'o')}><Ic n={svc.ic} c="s" /></span><div className="grow"><b className="h-s">{svc.t}</b><div className="sm muted">{c.customer.name} · {c.vehicle.make} {c.vehicle.model}</div></div></div>
      <div className="row between"><Plate reg={c.vehicle.reg} /><span className="xs muted">{fDT(t)}</span></div>
      <div className="ln"><Ic n="pin" c="xs" /><span>{c.incident.l1}</span></div>
      {timer && <StatusBadge c={c} />}
      {c.status === 'cancelled' && <div className={cx('reason', CANCEL[c.cancel]?.kind === 'grey' && 'grey')}><Ic n={CANCEL[c.cancel]?.kind === 'bad' ? 'hourglass' : 'info'} c="xs" /><span>{CANCEL[c.cancel]?.t}{c.rejectReason ? ` · ${c.rejectReason}` : ''}</span></div>}
      {c.status === 'completed' && <div className="row xs muted" style={st('--g:14px')}><span>Accepted in {fDur(c.times.accepted - c.assignedAt)}</span><span>Dispatched in {fDur(c.times.dispatched - c.times.accepted)}</span>{vDone(c) ? <span className="ok-t">VCRF ✓</span> : <span className="warn-t">VCRF pending</span>}</div>}
    </button>
  );
}

export function CaseDetail({ p }) {
  const s = useV();
  const c = s.cases.find((x) => x.id === p.id);
  if (!c) return null;
  const svc = SERVICES[c.svc];
  return (
    <>
      <div className="hdr white"><button className="icon-btn" aria-label="Back" onClick={() => s.go('cases')}><Ic n="left" /></button><div className="t"><div className="h-s">{svc.t}</div><div className="mono xs muted">{c.id}</div></div><StatusBadge c={c} /></div>
      <div className="sec stack" style={st('--g:12px')}>
        {c.status === 'cancelled' && <div className={cx('reason', CANCEL[c.cancel]?.kind === 'grey' && 'grey')} style={st('font-size:14px;padding:12px')}><Ic n="info" c="s" /><span>{CANCEL[c.cancel]?.t}{c.rejectReason ? ` · ${c.rejectReason}` : ''}</span></div>}
        {c.status === 'completed' && <div className="done-tiles" style={{ margin: 0 }}><div className="cs-tile"><small>Accepted in</small><b>{fDur(c.times.accepted - c.assignedAt)}</b></div><div className="cs-tile"><small>Dispatched in</small><b>{fDur(c.times.dispatched - c.times.accepted)}</b></div><div className="cs-tile"><small>Total time</small><b>{fDur(c.times.completed - c.assignedAt)}</b></div></div>}
        {c.status === 'completed' && <VcrfCards c={c} />}
        <div className="sec-card"><h3>Route</h3><LocBlock loc={c.incident} label="Incident location" cls="a" />{c.tow && c.drop && <><div className="divider" /><LocBlock loc={c.drop} label="Drop location" cls="b" /></>}</div>
        <div className="sec-card"><h3>Customer</h3><CustBlock c={c} /></div>
        <div className="sec-card"><h3>Vehicle</h3><VehBlock c={c} /></div>
        {c.assign && <div className="sec-card"><h3>Dispatched</h3><div className="row"><span className="avatar" style={st('width:44px;height:44px;font-size:14px')}>{c.assign.driver.ini}</span><div className="grow"><b className="h-s">{c.assign.driver.name}</b><div className="sm muted">{c.assign.vehicle.vtype} · <span className="mono">{c.assign.vehicle.plate}</span> · +91 {c.assign.driver.phone}</div></div></div></div>}
        <div className="sec-card"><h3>Incident</h3><div className="desc"><small>Description</small>{c.desc}</div>{c.remarks && <div className="desc rem"><small>Customer remarks</small>{c.remarks}</div>}<dl className="ro"><div><dt>Case created</dt><dd>{fDT(c.createdAt)}</dd></div><div><dt>Assigned</dt><dd>{fDT(c.assignedAt)}</dd></div></dl></div>
        <div className="sec-card"><h3>Status timeline</h3><Timeline c={c} /></div>
        {c.flags?.length > 0 && <div className="note warn"><Ic n="flag" c="s" /><span>{c.flags.map((f, i) => <span key={i}>{f}<br /></span>)}</span></div>}
      </div>
      <div style={{ height: 96 }} />
    </>
  );
}

/* ================= ALERTS ================= */
export function Alerts() {
  const s = useV();
  const ns = s.notifs;
  useEffect(() => {
    const t = setTimeout(() => {
      api.post('/api/vendor/notifications/read').catch(() => {});
      useV.getState().set({ notifs: useV.getState().notifs.map((n) => ({ ...n, read: true })) });
    }, 1500);
    return () => clearTimeout(t);
  }, []);
  const iconFor = { new: ['bell', 'var(--orange-50)', 'var(--orange-ink)'], warn: ['alert', 'var(--bad-50)', 'var(--bad)'], bad: ['hourglass', 'var(--bad-50)', 'var(--bad)'], ok: ['check', 'var(--ok-50)', 'var(--ok)'], info: ['info', 'var(--blue-50)', 'var(--blue)'] };
  return (
    <>
      <div className="hdr"><div className="t" style={{ paddingLeft: 8 }}><h1 className="h-l">Alerts</h1></div>{ns.length > 0 && <button className="link" style={{ padding: '0 10px' }} onClick={() => { api.post('/api/vendor/notifications/read').catch(() => {}); s.set({ notifs: ns.map((n) => ({ ...n, read: true })) }); }}>Mark all read</button>}</div>
      <div className="pad">
        {ns.length ? <div className="list">{ns.map((n) => { const [i, bg, fg] = iconFor[n.kind] || iconFor.info; return (
          <button key={n.id} className={cx('nt', !n.read && 'unread')} onClick={() => n.caseId && openCase(n.caseId)}>
            <span className="ni" style={{ background: bg, color: fg }}><Ic n={i} c="s" /></span>
            <div className="grow"><b>{n.title}</b><p>{n.body}</p><time>{fDT(n.t)}</time></div>{!n.read && <span className="ud" />}
          </button>); })}</div>
          : <div className="empty"><div className="eic"><Ic n="bell" c="l" /></div><b className="h-s">No alerts yet</b><span className="sm muted">New cases, SLA warnings and reassignments will show here.</span></div>}
      </div>
      <div style={{ height: 96 }} />
    </>
  );
}

/* ================= PROFILE ================= */
export function Profile() {
  const s = useV();
  const [, force] = useState(0);
  const Vd = s.vendor;
  if (!Vd) return null;
  let perm = 'Not supported in this browser';
  try {
    if (window.Notification) perm = { granted: 'Allowed', denied: 'Blocked in browser settings', default: 'Not enabled yet' }[Notification.permission];
  } catch {}
  const askPerm = () => {
    try {
      if (!window.Notification) return s.showToast('This browser does not support system notifications.', 'info');
      Notification.requestPermission().then((p) => { s.showToast(p === 'granted' ? 'System notifications enabled.' : 'Notifications were not allowed. In-app alerts and sounds still work.', 'info'); force((x) => x + 1); });
    } catch {
      s.showToast('Notifications are blocked in this view. In-app alerts still work.', 'info');
    }
  };
  const setGps = (mode) => {
    try { localStorage.setItem('aa_vendor_gps', mode); } catch {}
    s.setUi({ gpsMode: mode });
    s.showToast(mode === 'sim' ? 'Simulated GPS on — the vehicle will drive itself to each destination.' : 'Using this device’s GPS.', 'pin');
  };
  return (
    <>
      <div className="prof-hero"><div className="row" style={{ margin: '0 -10px', padding: '6px 0' }}><button className="icon-btn" aria-label="Back" onClick={() => s.go('home')}><Ic n="left" /></button><div className="grow h-s">Profile & settings</div></div>
        <div className="row" style={st('--g:14px;margin-top:6px')}><span className="org-av">{Vd.ini}</span><div className="grow"><div className="h-m" style={{ color: '#fff' }}>{Vd.org}</div><div className="sm" style={{ color: '#C4CCDA' }}>{Vd.owner} · Partner since {Vd.since}</div>
          <div className="row" style={st('--g:8px;margin-top:6px')}><span className="vid">{Vd.id}</span><span className="cs-rate" style={st('color:#fff;margin:0')}><Ic n="star" c="xs" /> {Vd.rating}</span></div></div></div></div>
      <div className="sec stack" style={st('--g:14px;margin-top:-40px;position:relative;z-index:2')}>
        <div className="card p"><dl className="ro"><div><dt>Vendor ID</dt><dd className="mono">{Vd.id}</dd></div><div><dt>Vendor Type</dt><dd>{Vd.vtype}</dd></div>
          <div className="full"><dt>Vendor Name</dt><dd>{Vd.org.toUpperCase()}</dd></div>
          <div><dt>City</dt><dd>{Vd.cityName}</dd></div><div><dt>State</dt><dd>{Vd.state}</dd></div>
          <div className="full"><dt>Geo Location</dt><dd>{Vd.geo}</dd></div>
          <div><dt>Registered mobile</dt><dd className="mono">+91 {String(Vd.mobile).replace(/(\d{5})(\d{5})/, '$1 $2')}</dd></div><div><dt>GSTIN</dt><dd className="mono" style={{ fontSize: 13 }}>{Vd.gst}</dd></div></dl></div>
        <div><h2 className="eyebrow" style={{ margin: '6px 4px 10px' }}>Services, vehicle types & fleet location</h2><div className="list">
          {CAPS.map(([k, d]) => { const on = Vd.caps.includes(k); const loc = on && Vd.fleetLoc?.[k]; return (
            <div key={k} className="cap-row"><div className="cap-top"><span className="ico" style={on ? undefined : st('background:#EDF0F5;color:var(--ink-3)')}><Ic n={k === 'RSR' ? 'wrench' : 'tow'} c="s" /></span><div className="grow"><b style={on ? undefined : { color: 'var(--ink-3)' }}>{k}</b><small>{d}</small></div>{on ? <span className="badge b-ok">Available</span> : <span className="badge b-grey">Not offered</span>}</div>
              {loc && <a className="fleet-loc" href={mapsQ(loc)} target="_blank" rel="noopener noreferrer"><Ic n="pin" c="xs" /><span className="grow"><em>Fleet location</em>{loc}</span><Ic n="right" c="xs" /></a>}</div>); })}
        </div><p className="xs muted" style={{ margin: '8px 4px 0' }}>From the Across Assist vendor master. Contact your partner manager to update.</p></div>
        <div><h2 className="eyebrow" style={{ margin: '6px 4px 10px' }}>Language</h2><div className="list"><div className="set-row" style={{ alignItems: 'center' }}><span className="ico"><Ic n="msg" c="s" /></span><div className="grow"><b>App language</b><small>भाषा चुनें</small></div><LangSwitch /></div></div></div>
        <div><h2 className="eyebrow" style={{ margin: '6px 4px 10px' }}>Live location</h2><div className="list">
          <button className="set-row" onClick={() => setGps('device')}><span className="ico"><Ic n="pin" c="s" /></span><div className="grow"><b>Use this phone's GPS</b><small>Recommended on the road</small></div>{s.ui.gpsMode !== 'sim' && <Ic n="check" c="s" />}</button>
          <button className="set-row" onClick={() => setGps('sim')}><span className="ico"><Ic n="route" c="s" /></span><div className="grow"><b>Simulate the drive (testing)</b><small>Moves the vehicle towards each destination automatically</small></div>{s.ui.gpsMode === 'sim' && <Ic n="check" c="s" />}</button>
          {s.ui.gpsMode === 'sim' && <div className="set-row" style={{ alignItems: 'center' }}><span className="ico"><Ic n="bolt" c="s" /></span><div className="grow"><b>Simulation speed</b></div><div className="lang-sw">{[1, 5, 20].map((x) => <button key={x} className={s.ui.simSpeed === x ? 'on' : ''} onClick={() => s.setUi({ simSpeed: x })}>{x}×</button>)}</div></div>}
        </div></div>
        <div><h2 className="eyebrow" style={{ margin: '6px 4px 10px' }}>Alerts & sounds</h2><div className="list">
          <div className="set-row"><span className="ico"><Ic n={SND.on ? 'sound' : 'mute'} c="s" /></span><div className="grow"><b>Sound alerts</b><small>New case chime, 30-second and 1-minute SLA alarms</small></div><button className={cx('sw light', SND.on && 'on')} role="switch" aria-checked={SND.on} aria-label="Sound alerts" onClick={() => { SND.setOn(!SND.on); SND.unlock(); force((x) => x + 1); }} /></div>
          <button className="set-row" onClick={() => { SND.unlock(); SND.newCase(); }}><span className="ico"><Ic n="bell" c="s" /></span><div className="grow"><b>Play new-case chime</b></div><Ic n="right" c="s" /></button>
          <button className="set-row" onClick={() => { SND.unlock(); SND.alarmAccept(); }}><span className="ico" style={st('background:var(--bad-50);color:var(--bad)')}><Ic n="alert" c="s" /></span><div className="grow"><b>Play 30-second acceptance alarm</b></div><Ic n="right" c="s" /></button>
          <button className="set-row" onClick={() => { SND.unlock(); SND.alarmDispatch(); }}><span className="ico" style={st('background:var(--bad-50);color:var(--bad)')}><Ic n="tow" c="s" /></span><div className="grow"><b>Play 1-minute dispatch alarm</b></div><Ic n="right" c="s" /></button>
          <button className="set-row" onClick={askPerm}><span className="ico"><Ic n="msg" c="s" /></span><div className="grow"><b>System notifications</b><small>{perm}</small></div><Ic n="right" c="s" /></button>
        </div><p className="xs muted" style={{ margin: '8px 4px 0' }}>Keep the app open while you're online so alarms can sound. Installed on your home screen, it keeps running in the background on most Android phones.</p></div>
        <div><h2 className="eyebrow" style={{ margin: '6px 4px 10px' }}>Session</h2><div className="list">
          {s.session && <div className="set-row"><span className="ico"><Ic n="shield" c="s" /></span><div className="grow"><b>Signed in on this device</b><small>Since {fDT(s.session.at)} · valid until {fT(s.session.until)} · {s.session.rem ? 'remembered' : 'not remembered'}</small></div></div>}
          <div className="set-row"><span className="ico"><Ic n="lock" c="s" /></span><div className="grow"><b>Access scope</b><small>You see only cases assigned to {Vd.id}</small></div></div>
          <a className="set-row" href={`tel:${HELP.partnerSupport.replace(/-/g, '')}`} style={st('text-decoration:none;color:inherit')}><span className="ico"><Ic n="headset" c="s" /></span><div className="grow"><b>Partner support</b><small className="mono">{HELP.partnerSupport}</small></div><Ic n="right" c="s" /></a>
          <button className="set-row" onClick={() => logout()} style={{ color: 'var(--bad)' }}><span className="ico" style={st('background:var(--bad-50);color:var(--bad)')}><Ic n="logout" c="s" /></span><div className="grow"><b>Log out</b></div></button>
        </div></div>
      </div>
      <div style={{ height: 96 }} />
    </>
  );
}
