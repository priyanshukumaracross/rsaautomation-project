import { STAGES, ISSUES, inr } from '@rsa/shared';
import { useApp, sel, vName } from '../store.js';
import { Ic, st, Plate, VType, Header, Spin, helplineSheet, callSheet, fmtT } from '../ui/kit.jsx';
import { LiveMap } from '../ui/LiveMap.jsx';
import { startRequest, cancelSheet, changeLocSheet, changeDropSheet, msgPartner, shareTrip } from '../actions.jsx';

export function Track() {
  const s = useApp();
  // While a case is active show it; right after completion keep showing it until we move to the summary.
  const a = sel.active(s) || s.cases.find((c) => c.id === s.lastActiveId && c.state === 'done');
  if (!a) {
    return (
      <>
        <Header title="Track service" />
        <div className="empty"><div className="eic"><Ic n="nav" c="l" /></div><div className="h-m">No active request</div><p className="sm muted" style={{ margin: 0 }}>When you request assistance, you'll track it live here.</p><button className="btn btn-sos" style={{ marginTop: 8 }} onClick={() => startRequest()}>REQUEST ASSISTANCE</button></div>
      </>
    );
  }
  const v = sel.vehicleById(s, a.vehicleId);
  const is = ISSUES[a.issue];
  const pt = a.partner;
  const stg = STAGES[a.stage];
  const done = a.stage === 6;
  const icn = done ? 'check' : a.stage === 0 ? 'search' : a.stage === 3 ? 'pin' : a.stage === 5 ? 'flag' : a.stage === 2 || a.stage === 4 ? 'nav' : 'user';
  let etaBlock = null;
  if (a.stage === 0) etaBlock = <div className="row" style={st('--g:10px')}><div className="btn" style={st('width:auto;min-height:0;color:var(--blue)')}><Spin /></div><span className="sm"><b>Finding a partner near you</b><br /><span className="muted">Usually takes under 5 minutes</span></span></div>;
  if (a.stage === 1) etaBlock = <div className="eta-big"><span className="sm muted">Expected in</span><b className="num">~{a.eta || 15}</b><span className="sm">min</span></div>;
  if (a.stage === 2) etaBlock = <div className="eta-big"><span className="sm muted">Arriving in approximately</span><b className="num">{a.eta ?? '—'}</b><span className="sm">min</span></div>;
  if (a.stage === 4) etaBlock = <div className="eta-big"><span className="sm muted">Reaching drop in</span><b className="num">{a.eta ?? '—'}</b><span className="sm">min</span></div>;
  const etaChip = (a.stage === 2 || a.stage === 4) && a.eta != null ? (
    <div className="eta-chip" style={{ zIndex: 800 }}><div><div className="xs muted">{a.stage === 2 ? 'Arriving in' : 'Drop in'}</div><b className="num">{a.eta} min</b></div></div>
  ) : null;
  const drop = a.tow ? a.dropLabel : '';
  const updated = a.partnerLoc?.at || a.updatedAt;
  return (
    <>
      <div style={{ position: 'relative' }}>
        <div className="trk-map"><LiveMap height={300} me={a.loc} partner={a.partnerLoc} drop={a.drop} stage={a.stage} tow={a.tow} etaChip={etaChip} partnerRoute={a.partnerRoute} dropRoute={a.dropRoute} /></div>
        <div style={st('position:absolute;top:8px;left:12px;right:12px;display:flex;gap:8px;align-items:center;z-index:900')}>
          <button className="icon-btn" style={st('background:var(--surface);box-shadow:var(--sh-2)')} onClick={s.back} aria-label="Back"><Ic n="left" /></button>
          <div style={st('background:var(--surface);box-shadow:var(--sh-2);border-radius:12px;padding:6px 12px;flex:1;min-width:0')}><div style={{ font: '600 14px var(--f-display)' }}>Roadside Assistance</div><div className="mono xs muted">Case {a.id}</div></div>
          <button className="icon-btn" style={st('background:var(--surface);box-shadow:var(--sh-2)')} onClick={() => helplineSheet()} aria-label="Call helpline"><Ic n="phone" /></button>
        </div>
      </div>
      <div className="sheet-panel stack" style={st('--g:16px')}>
        <div className="grab" />
        <div className="status-head fade-in" aria-live="polite" key={a.stage}>
          <div className={`status-ic ${done ? 'done' : a.stage === 3 ? 'alert' : ''}`}><Ic n={icn} /></div>
          <div className="grow">
            <div className="eyebrow" style={{ color: 'var(--blue-ink)' }}>Step {a.stage + 1} of 7</div>
            <div className="h-m" style={{ marginTop: 4 }}>{stg.msg}</div>
            {stg.more && <div className="sm muted" style={{ marginTop: 4 }}>{stg.more}</div>}
            {a.stage === 4 && <div className="sm" style={{ marginTop: 6 }}><b>Destination:</b> {drop}</div>}
          </div>
        </div>
        {etaBlock}
        {a.reassigned && a.stage <= 1 && <div className="note info"><Ic n="refresh" c="s" /><span>Your earlier partner couldn't make it. {a.stage === 0 ? "We're assigning a new partner now" : 'A new partner has been assigned'} — you don't need to do anything.</span></div>}
        {a.delayed && a.stage === 0 && <div className="note warn"><Ic n="clock" c="s" /><span><b>This is taking longer than usual.</b> We're widening the search for a partner. <span className="link xs" onClick={() => helplineSheet()}>Call us</span></span></div>}
        {pt && a.stage >= 1 && a.stage < 6 && (
          <div className="vendor">
            <div className="avatar">{pt.ini}</div>
            <div className="grow">
              <div style={{ whiteSpace: 'nowrap' }}><b>{pt.name}</b> <span className="xs muted">★ {pt.rating}</span></div>
              <div className="xs muted">{pt.org}</div>
              <div className="xs" style={st('margin-top:3px;font-weight:700')}>{pt.veh}</div>
              {pt.plate && <div className="mono xs" style={{ whiteSpace: 'nowrap' }}>{pt.plate}</div>}
            </div>
            <div className="row" style={st('--g:8px')}>
              <button className="round-act alt" aria-label="Message partner" onClick={msgPartner}><Ic n="msg" c="s" /></button>
              <button className="round-act" aria-label="Call partner" onClick={() => callSheet(pt.name, pt.phone, `${pt.org} · your number stays private`)}><Ic n="phone" c="s" /></button>
            </div>
          </div>
        )}
        {a.stage === 3 && <div className="note info"><Ic n="docCheck" c="s" /><span>{a.tow ? "Before loading, your partner will record any existing damage, check parts and take photos. You'll sign the VCRF on their device." : "Your partner will check the vehicle and start the fix. You'll sign the VCRF when it's done."} Remove valuables from the vehicle.</span></div>}
        {done && <button className="btn btn-primary" onClick={() => s.go('case', { id: a.id, fresh: true }, { replace: true })}>View summary</button>}
        <div className="card p" style={{ boxShadow: 'none' }}>
          <div className="row between" style={{ marginBottom: 14 }}><span className="h-s">Progress</span><span className="xs muted">Updated {fmtT(updated)}</span></div>
          <ol className="tl">
            {STAGES.map((x, i) => {
              const skip = a.skip.includes(i);
              const cls = skip ? 'skip' : i < a.stage || done ? 'done' : i === a.stage ? 'cur' : 'pend';
              return (
                <li key={x.k} className={cls}>
                  <span className="dot">{cls === 'done' ? <Ic n="check" c="xs" /> : cls === 'cur' ? <i /> : null}</span>
                  <span className="lbl">{x.t}{skip ? <span className="sub">Not needed — fixed on the spot</span> : i === 4 && a.tow && i >= a.stage ? <span className="sub">To {drop}</span> : null}</span>
                  <span className="tm">{fmtT(a.times[i])}</span>
                </li>
              );
            })}
          </ol>
        </div>
        <div className="card" style={st('padding:4px 16px;box-shadow:none')}>
          <div className="loc-line" style={{ padding: '12px 0' }}><span className="pin" style={st('background:var(--blue-50);color:var(--blue)')}><Ic n="pin" c="xs" /></span>
            <div className="row grow between" style={st('--g:8px')}><div className="grow"><div className="xs muted">{a.tow ? 'Pickup' : 'Your location'}</div><b style={{ fontSize: 15 }}>{a.loc.line1}</b>{a.landmark && <div className="xs muted">{a.landmark}</div>}</div>{a.stage <= 2 && <button className="link xs" onClick={() => changeLocSheet(a)}>Change</button>}</div></div>
          {a.tow && (
            <div className="loc-line" style={st('padding:12px 0;border-top:1px solid var(--line)')}><span className="pin" style={st('background:var(--ink);color:#fff')}><Ic n="flag" c="xs" /></span>
              <div className="row grow between" style={st('--g:8px')}><div className="grow"><div className="xs muted">Drop</div><b style={{ fontSize: 15 }}>{drop}</b></div>{a.stage <= 4 && !done && <button className="link xs" onClick={() => changeDropSheet(a)}>Change</button>}</div></div>
          )}
          {a.paid && <div className="row" style={st('padding:12px 0;border-top:1px solid var(--line);--g:12px')}><span style={{ color: 'var(--ink-3)' }}><Ic n="check" c="s" /></span><div className="grow"><b style={{ fontSize: 15 }}>Paid service</b><div className="xs muted">{a.amount ? `${inr(a.amount)} paid via ${a.method}` : 'Price confirmed on call'}</div></div></div>}
          {v && <div className="row" style={st('padding:12px 0;border-top:1px solid var(--line);--g:12px')}><VType v={v} /><div className="grow stack" style={st('--g:4px;min-width:0')}><b style={{ fontSize: 15 }}>{vName(v)}</b><div className="xs muted">{is.t} · {is.service}</div><div><Plate reg={v.reg} /></div></div></div>}
        </div>
        {!done && <div className="row" style={st('--g:10px')}><button className="btn btn-ghost" onClick={() => shareTrip(a)}><Ic n="share" c="s" /> Share live status</button></div>}
        {!done && a.stage < 3 && <button className="btn btn-text" style={{ color: 'var(--bad)' }} onClick={() => cancelSheet(a)}>Cancel request</button>}
        {!done && a.stage >= 3 && <p className="xs muted" style={st('text-align:center;margin:0')}>Need to change something? <span className="link xs" onClick={() => helplineSheet()}>Call us</span></p>}
      </div>
    </>
  );
}
