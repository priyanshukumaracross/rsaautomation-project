import { SERVICES, CANCEL, CAPS, SLA, nextCaseStatus, suggestVT, roadKm, etaMinutes } from '@rsa/shared';
import { acceptTotal, acceptTimerOn, dispatchTotal, acceptWarn, dispatchWarn, win, awaitingMovement } from '../lib/sla.js';
import { useV, myCase, INPROG } from '../store.js';
import { Ic, st, cx, Plate, Swipe, cd, fT, fDur, gmapsUrl, mapsQ, useNow } from '../ui/kit.jsx';
import { VMap } from '../ui/VMap.jsx';
import { useCall, callAboutOffer } from '../ui/IncomingCall.jsx';
import { accept, rejectSheet, dispatchSheet, releaseSheet, advanceStatus, dspErrors, cleanName, cleanPlate, cleanMob } from '../actions.jsx';

/* ---------------- VCRF state helpers ---------------- */
export const vUnlocked = (c) => !!c.times.reached && c.status !== 'cancelled';
export const vDone = (c) => c.vcrfStatus === 'ready' || !!(c.vcrf?.pickup?.done && (!c.tow || c.vcrf?.drop?.done));
export const vPending = (c) => c.status === 'completed' && vUnlocked(c) && !vDone(c);

/* ---------------- building blocks ---------------- */
/** What the customer told the AI assistant when reporting the problem. */
function IntakeCard({ k }) {
  return (
    <div className="sec-card"><h3><Ic n="msg" c="xs" /> Customer's report (AI assistant)</h3>
      {k.emergency && <div className="alarm-band" style={{ margin: '0 0 10px' }} role="alert"><Ic n="alert" /><span>Customer may be in danger — reach them first.</span></div>}
      {k.summary && <div className="desc"><small>Summary</small>{k.summary}</div>}
      {k.answers?.length > 0 && <dl className="ro">{k.answers.map((x, i) => <div key={i} className="full"><dt>{x.q}</dt><dd>{x.a}</dd></div>)}</dl>}
    </div>
  );
}

/** Playbook diagnosis: what the customer described, how sure it is, what to bring and the precautions. */
export function PlaybookCard({ p }) {
  return (
    <div className="sec-card"><h3><Ic n="docCheck" c="xs" /> Diagnosis (Across Assist playbook)</h3>
      {p.safety?.length > 0 && <div className="alarm-band" style={{ margin: '0 0 10px' }} role="alert"><Ic n="alert" /><span>{p.safety.join(' · ')}</span></div>}
      <dl className="ro">
        {p.outcome && <div className="full"><dt>Likely problem</dt><dd>{p.outcome}</dd></div>}
        {p.confidence && <div className="full"><dt>How sure</dt><dd>{p.confidence}{/probable|unknown|assessment/i.test(p.confidence) ? ' — confirm on site' : ''}</dd></div>}
        {p.service && <div className="full"><dt>Service</dt><dd>{p.service}{p.alternative ? ` (if that fails: ${p.alternative})` : ''}</dd></div>}
        {p.equipment && <div className="full"><dt>Bring</dt><dd>{p.equipment}</dd></div>}
        {p.precautions && <div className="full"><dt>Precautions</dt><dd>{p.precautions}</dd></div>}
        {p.pays && <div className="full"><dt>Customer pays</dt><dd>{p.pays}</dd></div>}
      </dl>
    </div>
  );
}

export function CustBlock({ c }) {
  const full = c.customer.full;
  const ini = c.customer.name.split(' ').map((x) => x[0]).join('').slice(0, 2);
  return (
    <div className="person"><span className="avatar">{ini}</span>
      <div className="grow"><b>{c.customer.name}</b><small className="mono">+91 {c.customer.mobile}</small>{!full && c.status === 'offered' && <small>Full number shown after you accept</small>}</div>
      {full && <a className="call-btn" href={`tel:+91${c.customer.mobile.replace(/\s/g, '')}`} aria-label={`Call ${c.customer.name}`}><Ic n="phone" c="s" /></a>}
    </div>
  );
}
export function VehBlock({ c }) {
  const v = c.vehicle;
  return (
    <div className="row" style={{ alignItems: 'flex-start' }}><span className="vtype">{v.kind === 'car' ? '4W' : '2W'}</span>
      <div className="grow"><b className="h-s">{v.make} {v.model}</b><div className="sm muted">{v.type}{v.color ? ' · ' + v.color : ''}{v.fuel ? ' · ' + v.fuel : ''}</div><div style={{ marginTop: 8 }}><Plate reg={v.reg} /></div></div>
    </div>
  );
}
export function LocBlock({ loc, label, cls }) {
  if (!loc) return null;
  return (
    <div className="cs-stop"><span className={`cs-dot ${cls}`}><Ic n={cls === 'b' ? 'flag' : 'pin'} c="xs" /></span>
      <div className="grow addr"><small style={st('font-size:12.5px;color:var(--ink-3);font-weight:700')}>{label}</small><b>{loc.l1}</b><span>{loc.l2}</span>{loc.lm && <em>Landmark: {loc.lm}</em>}</div>
    </div>
  );
}

const VFLOW = [
  ['assigned', 'Case assigned to you'], ['accepted', 'Case accepted'], ['dispatched', 'Vehicle dispatched'], ['enroute', 'On the way to incident'],
  ['reached', 'Reached incident location'], ['todrop', 'On the way to drop location', true], ['atdrop', 'Reached drop location', true], ['completed', 'Case completed'],
];
const ORDER = ['offered', 'accepted', 'dispatched', 'enroute', 'reached', 'todrop', 'atdrop', 'completed'];

export function Timeline({ c }) {
  const i = ORDER.indexOf(c.status);
  const rows = VFLOW.filter(([k]) => c.status !== 'cancelled' || c.times[k]).map(([k, t, tow], j) => {
    const skip = tow && !c.tow;
    const ts = c.times[k];
    const cls = skip ? 'skip' : ts ? 'done' : c.status !== 'cancelled' && j === i + 1 ? 'cur' : 'pend';
    return <li key={k} className={cls}><span className="dot">{cls === 'done' ? <Ic n="check" c="xs" /> : cls === 'cur' ? <i /> : null}</span><span className="lbl">{t}{skip && <span className="sub">Not applicable — on-spot service</span>}</span><span className="tm">{ts ? fT(ts) : ''}</span></li>;
  });
  if (c.status === 'cancelled') rows.push(<li key="x" className="done"><span className="dot" style={st('background:var(--bad);border-color:var(--bad);color:#fff')}><Ic n="x" c="xs" /></span><span className="lbl" style={{ color: 'var(--bad)' }}>{CANCEL[c.cancel]?.t}</span><span className="tm">{fT(c.times.cancelled)}</span></li>);
  return <ol className="tl">{rows}</ol>;
}

export function VcrfCards({ c }) {
  const go = useV((s) => s.go);
  const P = c.vcrf?.pickup || {};
  const D = c.vcrf?.drop || {};
  if (!vUnlocked(c)) return <div className="vcrf-card locked" aria-disabled="true"><span className="vi"><Ic n="lock" c="s" /></span><div className="grow"><b>Vehicle Condition Report (VCRF)</b><small>Unlocks when you mark “Reached incident location”. It won't hold up your status updates.</small></div></div>;
  if (vDone(c)) return <button className="vcrf-card done" onClick={() => go('report', { id: c.id })}><span className="vi"><Ic n="check" c="s" /></span><div className="grow"><b>VCRF generated</b><small>Shared with the customer · tap to view</small></div><Ic n="right" c="s" /></button>;
  const Row = ({ done, phase, title, sub }) => (done
    ? <div className="vcrf-row done"><span className="vi"><Ic n="check" c="xs" /></span><div className="grow"><b>{title}</b><small>Saved</small></div></div>
    : <button className="vcrf-row" onClick={() => go('vcrf', { id: c.id, phase, step: 0 })}><span className="vi"><Ic n="docCheck" c="xs" /></span><div className="grow"><b>{title}</b><small>{sub}</small></div><span className="badge b-warn" data-nodot>Pending</span></button>);
  return (
    <div className="vcrf-box"><div className="row between"><b className="h-s">Vehicle Condition Report</b><span className="xs muted">Fill any time</span></div>
      {c.tow ? (
        <>
          <Row done={P.done} phase="pickup" title="Pickup section" sub="Details, parts at pickup, incident & loading photos, pickup signatures" />
          <Row done={D.done} phase="drop" title="Drop section & sign-off" sub="Parts at drop, drop photos, drop signatures, terms & sign-off" />
        </>
      ) : <Row done={P.done} phase="pickup" title="VCRF" sub="Details, parts, photos, signatures, terms & sign-off" />}
    </div>
  );
}

/* ---------------- JOB ---------------- */
export function Job({ p }) {
  const s = useV();
  useNow(500);
  const c = myCase(s, p.id);
  if (!c) return <div className="empty"><b>Case not found</b><button className="btn btn-primary" onClick={() => s.go('home')}>Home</button></div>;
  if (c.status === 'offered') return <JobOffer c={c} />;
  if (c.status === 'accepted') return <JobDispatch c={c} />;
  if (INPROG.includes(c.status)) return <JobTrip c={c} />;
  if (c.status === 'completed') return <JobDone c={c} />;
  return <JobCancelled c={c} />;
}

/* ---------------- Answer an offer by voice (rings as an in-app call; this button re-opens it) ---------------- */
function VoiceOffer({ c }) {
  const { available, active } = useCall();
  if (!available || active) return null;
  return (
    <div className="sec-card voice-offer">
      <button className="btn btn-voice" onClick={() => callAboutOffer(c.id)}><Ic n="phone" c="s" /> Answer by voice</button>
      <small className="xs muted">Talk to our assistant — say yes or no and your ETA, hands-free.</small>
    </div>
  );
}

function JobOffer({ c }) {
  const go = useV((s) => s.go);
  const svc = SERVICES[c.svc];
  const timed = acceptTimerOn();
  const rem = c.acceptDeadline - Date.now();
  const hot = timed && rem <= acceptWarn(c);
  const frac = timed ? Math.min(1, Math.max(0, rem) / acceptTotal(c)) : 1;
  return (
    <div className={cx('offer', hot && 'hot')}>
      <div className="top"><button className="icon-btn" aria-label="Back to home (timer keeps running)" onClick={() => go('home')}><Ic n="down" /></button><div className="grow" style={{ textAlign: 'center' }}><div className="eyebrow" style={{ color: '#FFB879' }}>New case assigned</div><div className="mono xs" style={st('color:#A9B3C4;margin-top:4px')}>{c.id}</div></div><span style={{ width: 44 }} /></div>
      {hot && <div className="alarm-band" role="alert"><Ic n="alert" /><span>{`Only ${Math.max(1, Math.ceil(rem / 1000))} seconds remaining! Please accept or reject this case immediately.`}</span></div>}
      <div className="ring-wrap"><div className={cx('cring', hot && 'hot')} role="timer" aria-label="Time left to accept">
        <svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="88" fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="12" /><circle cx="100" cy="100" r="88" fill="none" stroke={hot ? '#FF5A5F' : 'var(--orange)'} strokeWidth="12" strokeLinecap="round" strokeDasharray="553" strokeDashoffset={553 * (1 - frac)} /></svg>
        <div className="c">{timed ? <><b>{cd(rem)}</b><span>to accept</span></> : <><b>New</b><span>respond now</span></>}</div></div></div>
      <div className="svc">{svc.t}</div>
      <div className="meta"><span className="ochip"><Ic n="route" c="xs" /> {`${c.distKm} km · ~${etaMinutes(c.distKm)} min away`}</span>{c.tow && <span className="ochip"><Ic n="flag" c="xs" /> Drop +{c.dropKm} km</span>}{(c.channel === 'whatsapp' || c.channel === 'chat') && <span className="ochip"><Ic n="msg" c="xs" /> {c.channel === 'chat' ? 'Booked via AI chat' : 'Booked on WhatsApp'}</span>}</div>
      <div className="offer-body">
        <div className="sec-card"><h3><Ic n="pin" c="xs" /> Incident location</h3>
          <div className="mini-map"><VMap c={c} mode="mini" /><span className="map-tag" style={{ zIndex: 500 }}>Live map · OpenStreetMap</span></div>
          <LocBlock loc={c.incident} label="Vehicle location" cls="a" />
          {c.tow && c.drop && <><div className="divider" /><LocBlock loc={c.drop} label="Drop location" cls="b" /></>}
          <a className="nav-link ghost" href={gmapsUrl(c.incident)} target="_blank" rel="noopener noreferrer"><Ic n="nav" c="xs" /> Open in Google Maps</a></div>
        <div className="sec-card"><h3><Ic n="wrench" c="xs" /> Case details</h3>
          <dl className="ro"><div><dt>Case ID</dt><dd className="mono" style={{ fontSize: 13 }}>{c.id}</dd></div><div><dt>Service</dt><dd>{svc.short}</dd></div>
            <div><dt>Case created</dt><dd>{fT(c.createdAt)}</dd></div><div><dt>Assigned to you</dt><dd>{fT(c.assignedAt)}</dd></div>
            <div className="full"><dt>Plan benefit</dt><dd>{svc.benefit} · {c.paid ? 'paid by customer' : 'covered'}</dd></div>
            <div><dt>Payout</dt><dd>₹{c.payout}</dd></div></dl>
          <div className="desc"><small>Breakdown / incident description</small>{c.desc}</div>
          {c.remarks && <div className="desc rem"><small>Customer remarks</small>{c.remarks}</div>}
          {c.towing && <div className="desc"><small>Tow vehicle to send</small><b>{c.towing.labels.filter((x) => !/hydra/i.test(x)).join(' or ')}</b>{c.towing.fleet.includes('UL') ? '' : ' — no under-lift'}. {c.towing.reason}.{c.towing.fleet[0] === 'Hydra' ? ' Recovery (Hydra / crane) needed first.' : ''}{c.towing.toEvDealer ? ` Electric: to the ${c.towing.toEvDealer} unless the customer chose another drop.` : ''}{c.towing.notes.length ? <div className="xs muted" style={{ marginTop: 4 }}>{c.towing.notes.join(' ')}</div> : null}</div>}
          {c.waUpdates && <div className="desc"><small>Chat updates</small>The customer gets your status updates (accepted, on the way, reached, completed) in their chat automatically.</div>}</div>
        {c.playbook && <PlaybookCard p={c.playbook} />}
        {c.intake && <IntakeCard k={c.intake} />}
        <div className="sec-card"><h3><Ic n="user" c="xs" /> Customer</h3><CustBlock c={c} /></div>
        <div className="sec-card"><h3><Ic n="car" c="xs" /> Vehicle</h3><VehBlock c={c} /></div>
        <VoiceOffer c={c} />
        <div className="offer-cta"><button className="btn btn-reject" onClick={() => rejectSheet(c.id)}>Reject</button>
          <button className="btn btn-accept" onClick={() => accept(c.id)}><i className="fill" style={{ width: `${(1 - frac) * 100}%` }} /><span>Accept case</span></button></div>
      </div>
    </div>
  );
}

function JobDispatch({ c }) {
  const s = useV();
  const svc = SERVICES[c.svc];
  const caps = s.vendor?.caps || [];
  const rem = c.dispatchDeadline - Date.now();
  const total = dispatchTotal(c);
  const hot = rem <= dispatchWarn(c);
  const f = s.ui.dsp[c.id] || { plate: '', name: '', phone: '', vtype: suggestVT(c, caps) };
  const setF = (patch) => s.setUi({ dsp: { ...s.ui.dsp, [c.id]: { ...f, ...patch } } });
  const errs = s.ui.dspTried[c.id] ? Object.fromEntries(dspErrors(f)) : {};
  const fleetLoc = s.vendor?.fleetLoc?.[f.vtype];
  const Fld = (k, label, ph, extra) => (
    <div className="field"><label htmlFor={`dsp_${k}`}>{label} *</label>
      <input className={cx('input', errs[k] && 'bad')} id={`dsp_${k}`} value={f[k]} placeholder={ph} maxLength={k === 'name' ? 50 : 13} onChange={(e) => setF({ [k]: k === 'name' ? cleanName(e.target.value) : cleanPlate(e.target.value) })} aria-invalid={!!errs[k]} {...extra} />
      {errs[k] && <div className="err"><Ic n="alert" c="xs" />{errs[k]}</div>}</div>
  );
  return (
    <>
      <div className={cx('dsp-head', hot && 'hot')}>
        <div className="row" style={{ padding: '6px 10px 8px' }}><button className="icon-btn" aria-label="Back to home (timer keeps running)" onClick={() => s.go('home')}><Ic n="left" /></button><div className="grow"><div className="h-s">Case accepted</div><div className="mono xs" style={{ color: '#A9B3C4' }}>{c.id}</div></div><span className="badge" style={st('background:rgba(59,227,154,.16);color:#7CF0B5')}>Accepted {fT(c.times.accepted)}</span></div>
        <div className="dsp-clock"><div><div className="lbl">Dispatch vehicle within</div><b role="timer">{cd(rem)}</b></div><Ic n="tow" c="l" /></div>
        <div className="dsp-bar"><i style={{ width: `${Math.min(1, Math.max(0, rem) / total) * 100}%` }} /></div>
        <div className="dsp-sla"><Ic n="info" c="xs" /><span>{`Strict SLA: if no vehicle is dispatched in ${win(total)}, the case is automatically reassigned to another partner.`}</span></div>
      </div>
      <div className="dsp-float stack" style={st('--g:12px')}>
        {hot && <div className="alarm-band" style={{ margin: 0 }} role="alert"><Ic n="alert" /><span>{`URGENT: Only ${Math.max(1, Math.ceil(rem / 1000))} seconds remaining to dispatch the vehicle. Failure to dispatch within the stipulated time will result in the case being reassigned to another service partner.`}</span></div>}
        <div className="sec-card"><h3><Ic n="wrench" c="xs" /> Service requirement</h3>
          <div className="row"><span className="svc-ic"><Ic n={svc.ic} /></span><div className="grow"><b className="h-s">{svc.t}</b><div className="sm muted">{c.distKm} km to incident{c.tow ? ` · ${c.dropKm} km to drop` : ''}</div></div></div>
          <div className="desc"><small>Incident description</small>{c.desc}</div>{c.remarks && <div className="desc rem"><small>Customer remarks</small>{c.remarks}</div>}
          {c.towing && <div className="desc"><small>Tow vehicle to send</small><b>{c.towing.labels.filter((x) => !/hydra/i.test(x)).join(' or ')}</b>{c.towing.fleet.includes('UL') ? '' : ' — no under-lift'}. {c.towing.reason}.{c.towing.fleet[0] === 'Hydra' ? ' Recovery (Hydra / crane) needed first.' : ''}{c.towing.toEvDealer ? ` Electric: to the ${c.towing.toEvDealer} unless the customer chose another drop.` : ''}{c.towing.notes.length ? <div className="xs muted" style={{ marginTop: 4 }}>{c.towing.notes.join(' ')}</div> : null}</div>}</div>
        {c.playbook && <PlaybookCard p={c.playbook} />}
        {c.intake && <IntakeCard k={c.intake} />}
        <div className="sec-card"><h3><Ic n="tow" c="xs" /> Vehicle & driver details</h3>
          <p className="sm muted" style={{ margin: 0 }}>Shared with Across Assist and the customer when you dispatch.</p>
          <div className="field"><label id="vtl">Vehicle type *</label>
            <div className="vt-chips" role="radiogroup" aria-labelledby="vtl" id="dsp_vtype" tabIndex={-1}>{caps.map((k) => <button key={k} type="button" role="radio" aria-checked={f.vtype === k} className={cx('fchip', f.vtype === k && 'on')} onClick={() => setF({ vtype: k })}>{k}</button>)}</div>
            {errs.vtype ? <div className="err"><Ic n="alert" c="xs" />{errs.vtype}</div> : <span className="xs muted">{(CAPS.find((x) => x[0] === f.vtype) || [])[1]}{f.vtype === suggestVT(c, caps) ? ' · suggested for this case' : ''}</span>}
            {fleetLoc && <a className="fleet-loc" href={mapsQ(fleetLoc)} target="_blank" rel="noopener noreferrer"><Ic n="pin" c="xs" /><span><em>Dispatching from</em>{fleetLoc}</span></a>}</div>
          {Fld('plate', 'Vehicle number', 'e.g. HR 55 AB 2291', { autoCapitalize: 'characters', autoComplete: 'off', style: st('text-transform:uppercase;font-family:var(--f-mono);letter-spacing:.06em') })}
          {Fld('name', 'Driver name', 'Full name', { autoComplete: 'off' })}
          <div className="field"><label htmlFor="dsp_phone">Driver mobile *</label>
            <div className={cx('input-pre', errs.phone && 'bad')}><span className="pre">+91</span><input id="dsp_phone" type="tel" inputMode="numeric" maxLength={10} autoComplete="off" placeholder="10-digit number" value={f.phone} onChange={(e) => setF({ phone: cleanMob(e.target.value) })} aria-invalid={!!errs.phone} /></div>
            {errs.phone && <div className="err"><Ic n="alert" c="xs" />{errs.phone}</div>}</div>
        </div>
        <div className="sec-card"><h3><Ic n="user" c="xs" /> Customer</h3><CustBlock c={c} /></div>
        <div className="sec-card"><h3><Ic n="car" c="xs" /> Customer vehicle</h3><VehBlock c={c} /></div>
        <div className="sec-card"><h3><Ic n="pin" c="xs" /> Incident location</h3><LocBlock loc={c.incident} label="Vehicle location" cls="a" />{c.tow && c.drop && <><div className="divider" /><LocBlock loc={c.drop} label="Drop location" cls="b" /></>}<a className="nav-link ghost" href={gmapsUrl(c.incident)} target="_blank" rel="noopener noreferrer"><Ic n="nav" c="xs" /> Open in Google Maps</a></div>
        <button className="btn-text btn" onClick={() => releaseSheet(c.id)} style={{ color: 'var(--bad)' }}>Can't dispatch? Release this case</button>
      </div>
      <div className="sticky-cta"><button className="btn btn-dispatch" onClick={() => dispatchSheet(c.id)}><Ic n="send" c="s" /> DISPATCH VEHICLE</button></div>
    </>
  );
}

const TRIP_HEAD = {
  dispatched: ['Vehicle dispatched', 'Start the trip when the vehicle leaves your yard.', 'tow'],
  enroute: ['On the way to incident', 'Customer can see you on the map.', 'nav'],
  reached: ['At the incident location', 'Inspect the vehicle and fill the VCRF.', 'pin'],
  todrop: ['On the way to drop location', 'Customer is tracking the tow.', 'tow'],
  atdrop: ['At the drop location', 'Verify the vehicle and complete the VCRF drop section.', 'flag'],
};

function JobTrip({ c }) {
  const s = useV();
  const svc = SERVICES[c.svc];
  const h = TRIP_HEAD[c.status];
  const n = nextCaseStatus(c.status, c.tow);
  const nLabel = { enroute: 'On the way to incident', reached: 'Reached incident location', todrop: 'On the way to drop location', atdrop: 'Reached drop location', completed: 'Complete case' }[n];
  const flowKeys = ['accepted', 'dispatched', 'enroute', 'reached', 'todrop', 'atdrop', 'completed'];
  const idx = flowKeys.indexOf(c.status);
  const toDrop = c.tow && ['todrop', 'atdrop'].includes(c.status);
  const target = toDrop ? c.drop : c.incident;
  const moving = c.status === 'enroute' || c.status === 'todrop';
  // Street distance + traffic-adjusted ETA come from the server's route; straight-line only as a fallback.
  const km = c.liveKm ?? (c.partnerLoc && target ? roadKm(c.partnerLoc, target) : c.distKm);
  const etaMin = c.liveEta ?? etaMinutes(km);
  const arrived = moving && km != null && km <= SLA.GEOFENCE_KM * 1.3;
  const onRoad = moving || c.status === 'dispatched';
  const eta = onRoad ? (arrived ? 'Arrived' : `${etaMin ?? '—'} min`) : '—';
  const dist = onRoad ? `${Number(km ?? 0).toFixed(1)} km` : '0 km';
  const stall = awaitingMovement(c);
  const stallLeft = stall ? c.stallDeadline - Date.now() : 0;
  return (
    <div className="trip">
      <div className="trip-map">
        <VMap c={c} mode="trip" />
        <div className="tm-top" style={{ zIndex: 900 }}><button className="tm-back" aria-label="Back to home" onClick={() => s.go('home')}><Ic n="left" /></button><span className="live-pill"><i />LIVE · Location shared{s.ui.gpsMode === 'sim' ? ' (sim)' : ''}</span></div>
        <div className="eta-box" style={{ zIndex: 900 }}><div><small>{c.status === 'todrop' ? 'Drop in' : 'ETA'}</small><b>{eta}</b></div><div><small>Distance</small><b>{dist}</b></div></div>
        <a className="gmaps" style={{ zIndex: 900 }} href={gmapsUrl(target)} target="_blank" rel="noopener noreferrer"><Ic n="nav" c="s" /> Navigate</a>
      </div>
      <div className="trip-sheet"><div className="grab" />
        <div className="row" style={{ alignItems: 'flex-start' }}><span className="status-ic"><Ic n={h[2]} /></span><div className="grow"><div className="h-m">{h[0]}</div><div className="sm muted">{h[1]}</div></div><span className="mono xs muted" style={{ paddingTop: 4 }}>{c.id.slice(-6)}</span></div>
        <div className="stepper" style={st('grid-template-columns:repeat(7,1fr)')} aria-label="Status progress">
          {flowKeys.map((k, j) => { const skip = ['todrop', 'atdrop'].includes(k) && !c.tow; return <span key={k} className={skip ? 'sk' : j <= idx ? 'd' : j === idx + 1 ? 'c' : ''} />; })}
        </div>
        {stall && c.stallWarnedAt && <div className="alarm-band" style={{ margin: 0 }} role="alert"><Ic n="alert" /><span>{`Vehicle not moving! Start driving now — this case will be reassigned in ${String(Math.floor(Math.max(0, stallLeft) / 60000)).padStart(2, '0')}:${String(Math.ceil(Math.max(0, stallLeft) / 1000) % 60).padStart(2, '0')}.`}</span></div>}
        {stall && !c.stallWarnedAt && <div className="note warn"><Ic n="tow" c="s" /><span>{`Waiting for the vehicle to start moving. If it doesn't move within ${String(Math.floor(Math.max(0, stallLeft) / 60000)).padStart(2, '0')}:${String(Math.ceil(Math.max(0, stallLeft) / 1000) % 60).padStart(2, '0')}, the case is reassigned.`}</span></div>}
        {arrived && <div className="note ok"><Ic n="pin" c="s" /><span>You've arrived. Swipe below to update the status.</span></div>}
        <div className="dest">{toDrop ? <LocBlock loc={c.drop} label="Heading to drop" cls="b" /> : <LocBlock loc={c.incident} label={c.status === 'reached' ? 'You are at' : 'Heading to incident'} cls="a" />}</div>
        <VcrfCards c={c} />
        {c.playbook && c.status === 'reached' && <PlaybookCard p={c.playbook} />}
        <div className="sec-card" style={{ padding: '12px 14px' }}><CustBlock c={c} /></div>
        {c.assign && <div className="sec-card" style={{ padding: '12px 14px' }}><div className="row"><span className="avatar" style={st('width:44px;height:44px;font-size:14px;background:var(--orange-50);color:var(--orange-ink)')}>{c.assign.driver.ini}</span><div className="grow"><b className="h-s">{c.assign.driver.name}</b><div className="sm muted">{c.assign.vehicle.vtype} · <span className="mono">{c.assign.vehicle.plate}</span></div></div><a className="call-btn alt" href={`tel:+91${c.assign.driver.phone.replace(/\s/g, '')}`} aria-label="Call driver"><Ic n="phone" c="s" /></a></div></div>}
        <details className="sec-card"><summary className="row between" style={st('cursor:pointer;list-style:none')}><b className="h-s">Case details & timeline</b><Ic n="down" c="s" /></summary>
          <div className="stack" style={st('--g:14px;margin-top:12px')}>
            <div className="row"><span className="svc-ic"><Ic n={svc.ic} /></span><div className="grow"><b>{svc.t}</b><div className="sm muted">{c.vehicle.make} {c.vehicle.model} · {c.vehicle.reg}</div></div></div>
            <div className="desc"><small>Incident description</small>{c.desc}</div><Timeline c={c} /></div></details>
        {n && <div className="swipe-wrap"><Swipe key={c.status} label={nLabel} green={n === 'completed'} onConfirm={() => advanceStatus(c.id)} /><div className="swipe-note">Swipe right to update · customer is notified</div></div>}
      </div>
    </div>
  );
}

function JobDone({ c }) {
  const s = useV();
  const t = c.times;
  return (
    <>
      <div className="done-hero"><div className="row" style={{ margin: '0 -10px', padding: '6px 0' }}><button className="icon-btn" aria-label="Back" onClick={() => { s.setUi({ justDone: null }); s.go('home'); }}><Ic n="left" /></button></div>
        <div className="success-burst" style={st('width:64px;height:64px;box-shadow:0 0 0 8px rgba(255,255,255,.15)')}><Ic n="check" c="l" /></div>
        <h1>Case completed</h1><p>{SERVICES[c.svc].t} for {c.customer.name} · <span className="mono">{c.id}</span></p></div>
      <div className="done-tiles">
        <div className="cs-tile"><small>To accept</small><b>{fDur(t.accepted - c.assignedAt)}</b></div>
        <div className="cs-tile"><small>To dispatch</small><b>{fDur(t.dispatched - t.accepted)}</b></div>
        <div className="cs-tile"><small>Total time</small><b>{fDur(t.completed - c.assignedAt)}</b></div></div>
      <div className="sec stack" style={st('--g:12px')}>
        <div className="note ok"><Ic n="shield" c="s" /><span>Status updates and GPS trail have been synced to Across Assist{vDone(c) ? ' and the VCRF has been shared with the customer' : ''}.</span></div>
        <VcrfCards c={c} />
        <div className="sec-card"><h3>Timeline</h3><Timeline c={c} /></div>
        <button className="btn btn-primary" onClick={() => { s.setUi({ justDone: null }); s.go('home'); }}>Back to home</button></div>
      <div className="spacer" />
    </>
  );
}

function JobCancelled({ c }) {
  const s = useV();
  const r = CANCEL[c.cancel] || { t: 'Cancelled', kind: 'grey' };
  const red = r.kind === 'bad';
  const body = {
    accept_timeout: `You did not accept or reject the case within ${win(acceptTotal(c))}, so the bot reassigned it to another partner. You can no longer accept this assignment.`,
    dispatch_timeout: `No vehicle was dispatched within ${win(dispatchTotal(c))} of accepting, so the case has been reassigned to another partner. You can no longer dispatch against this assignment.`,
    no_movement: 'The vehicle did not start moving after dispatch, so the case has been reassigned to another partner. Only dispatch when the vehicle is ready to leave.',
    rejected: `You rejected this case${c.rejectReason ? ` (${c.rejectReason})` : ''}. It was reassigned to another partner.`,
    released: `You released this case (${c.releaseReason || 'no reason'}). It was reassigned.`,
    customer: 'The customer cancelled the request.',
    revoked: 'Across Assist reassigned this case to another partner.',
  }[c.cancel];
  return (
    <>
      <div className={cx('done-hero', red ? 'red' : 'bad')}><div className="row" style={{ margin: '0 -10px', padding: '6px 0' }}><button className="icon-btn" aria-label="Back" onClick={() => s.go('home')}><Ic n="left" /></button></div>
        <div style={st('width:64px;height:64px;border-radius:50%;background:rgba(255,255,255,.16);display:grid;place-items:center')}><Ic n={red ? 'hourglass' : 'ban'} c="l" /></div>
        <h1>{red ? 'Case reassigned' : 'Case closed'}</h1><p>{r.t}</p></div>
      <div className="sec stack" style={st('--g:12px;margin-top:-34px;position:relative;z-index:2')}>
        <div className="expired-card"><span className={`badge ${red ? 'b-bad' : 'b-grey'}`}>{red ? 'Assignment expired' : 'Not active'}</span><p style={st('margin:0;font-size:15px')}>{body}</p>{red && <p className="xs muted" style={{ margin: 0 }}>Timeouts lower your SLA compliance score. Keep the app open and sound on while you're online.</p>}</div>
        <div className="sec-card"><h3>Case</h3><div className="row"><span className="svc-ic g"><Ic n={SERVICES[c.svc].ic} /></span><div className="grow"><b className="h-s">{SERVICES[c.svc].t}</b><div className="sm muted">{c.vehicle.make} {c.vehicle.model} · {c.vehicle.reg}</div></div></div><div className="mono xs muted">{c.id}</div></div>
        <div className="sec-card"><h3>Timeline</h3><Timeline c={c} /></div>
        <button className="btn btn-primary" onClick={() => s.go('home')}>Back to home</button></div>
      <div className="spacer" />
    </>
  );
}
