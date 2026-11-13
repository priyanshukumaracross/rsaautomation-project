import { useEffect, useState, useCallback } from 'react';
import { ISSUES, PRICES, priceFor, inr, PLAN_PRODUCT, HELP } from '@rsa/shared';
import { useApp, sel, vName, planOf, usable, renewable, maskMobile } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, st, cx, Plate, VType, HelpBtn, Header, Spin, helplineSheet, fmtD } from '../ui/kit.jsx';
import { LiveMap } from '../ui/LiveMap.jsx';
import { pickVehicle, pickIssue, editStep, submitRequest, getPosition, lastKnownFix } from '../actions.jsx';

function FlowHdr({ step, title, sub }) {
  const s = useApp();
  const close = () => {
    s.set({ req: null });
    s.back();
  };
  return (
    <>
      <div className="flow-hdr">
        <div className="row between">
          <button className="icon-btn" onClick={step === 1 ? close : s.back} aria-label={step === 1 ? 'Close' : 'Back'}><Ic n={step === 1 ? 'x' : 'left'} /></button>
          <span className="xs muted" style={{ fontWeight: 700 }}>Step {step} of 4</span><HelpBtn />
        </div>
        <div className="steps" aria-hidden="true">{[1, 2, 3, 4].map((i) => <span key={i} className={i <= step ? 'on' : ''} />)}</div>
      </div>
      <div className="pad" style={{ margin: '14px 0 18px' }}><h1 className="h-l">{title}</h1>{sub && <p className="muted sm" style={{ margin: '6px 0 0' }}>{sub}</p>}</div>
    </>
  );
}

function useReqGuard() {
  const s = useApp();
  useEffect(() => {
    if (!s.req) s.tab('home');
  }, [s.req]); // eslint-disable-line react-hooks/exhaustive-deps
  return s.req;
}

export function ReqVehicle() {
  const s = useApp();
  const req = useReqGuard();
  if (!req) return null;
  return (
    <>
      <FlowHdr step={1} title="Which vehicle needs assistance?" />
      <div className="pad stack" style={st('--g:12px')}>
        {s.vehicles.map((v) => {
          const p = planOf(s, v);
          const ok = usable(s, v);
          return (
            <button key={v.id} className={cx('opt', req.vehicle === v.id && 'on')} onClick={() => pickVehicle(v.id)} style={ok ? undefined : { borderStyle: 'dashed' }}>
              <VType v={v} />
              <div className="grow"><b style={{ font: '600 17px var(--f-display)' }}>{vName(v)}</b><div style={{ margin: '6px 0' }}><Plate reg={v.reg} /></div>
                {ok ? <span className="xs" style={st('color:var(--ok);font-weight:700')}>Covered · {p.remaining} {p.remaining === 1 ? 'service' : 'services'} left</span>
                  : p?.status === 'expired' ? <span className="xs" style={st('color:var(--warn);font-weight:700')}>Plan expired · paid service available</span>
                    : <span className="xs" style={st('color:var(--warn);font-weight:700')}>{p ? 'No services left' : 'No plan'} · paid service available</span>}
              </div><Ic n="right" c="s chev" />
            </button>
          );
        })}
      </div>
    </>
  );
}

export function ReqIssue() {
  const s = useApp();
  const req = useReqGuard();
  if (!req) return null;
  const v = sel.vehicleById(s, req.vehicle);
  const p = planOf(s, v);
  const paid = req.paid;
  const keys = ['breakdown', 'accident', 'tyre', 'battery', 'fuel', 'key'];
  const pr = (k) => (paid ? (priceFor(k, v.kind) ? <span className="pr">{k === 'breakdown' || k === 'accident' ? 'from ' : ''}{inr(priceFor(k, v.kind))}</span> : <span className="pr free">Free call</span>) : null);
  return (
    <>
      <FlowHdr step={2} title="What happened?" sub={`${vName(v)} · ${v.reg}`} />
      {paid && (
        <div className="pad" style={{ margin: '-6px 0 14px' }}><div className="note warn"><Ic n="info" c="s" /><span><b>Paid service.</b> {!p ? 'This vehicle has no active plan.' : p.status === 'expired' ? `Your plan expired on ${fmtD(p.end)}.` : `All ${p.included} plan services are used.`} Prices include GST.{renewable(s, p) && <> <span className="link xs" onClick={() => s.go('renew', { plan: p.id, then: 'request' })}>Renew for {PLAN_PRODUCT.price.total} instead</span></>}</span></div></div>
      )}
      <div className="pad">
        <div className="issue-grid">
          {keys.map((k) => { const i = ISSUES[k]; return <button key={k} className={cx('issue', req.issue === k && 'on')} onClick={() => pickIssue(k)}><span className="ico"><Ic n={i.ic} /></span><b>{i.t}</b><small>{i.sub}</small>{pr(k)}</button>; })}
          <button className={cx('issue wide', req.issue === 'other' && 'on')} onClick={() => pickIssue('other')}><span className="ico"><Ic n="help" /></span><div className="grow"><b>{ISSUES.other.t}</b><br /><small>{ISSUES.other.sub}</small></div>{pr('other')}</button>
        </div>
        <div className="note grey" style={{ marginTop: 14 }}><Ic n="info" c="s" /><span>If anyone is hurt, call <b>112</b> first. Then request assistance for your vehicle.</span></div>
      </div>
      <div className="spacer" />
    </>
  );
}

export function ReqLocation() {
  const s = useApp();
  const req = useReqGuard();
  const [status, setStatus] = useState(req?.loc ? 'ok' : 'locating'); // locating | ok | denied | gps
  const [drops, setDrops] = useState(null);

  const locate = useCallback(async () => {
    setStatus('locating');
    try {
      const fix = await getPosition();
      useApp.getState().setReq({ manual: false, loc: { line1: 'Locating address…', line2: '', lat: fix.lat, lng: fix.lng, acc: `Accurate to ${Math.round(fix.accuracy)} m` } });
      setStatus('ok');
      const g = await api.get(`/api/geo/reverse?lat=${fix.lat}&lng=${fix.lng}`).catch(() => null);
      if (g) useApp.getState().setReq({ loc: { ...useApp.getState().req.loc, line1: g.line1, line2: g.line2, city: g.city, state: g.state } });
    } catch (e) {
      setStatus(e.code === 'denied' ? 'denied' : 'gps');
    }
  }, []);

  useEffect(() => {
    if (req && !req.loc && !req.manual) locate();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Drop suggestions follow the pickup point.
  useEffect(() => {
    if (!req?.loc?.lat || !ISSUES[req.issue]?.tow) return;
    api.get(`/api/customer/drop-options?lat=${req.loc.lat}&lng=${req.loc.lng}&vehicleId=${req.vehicle}`).then((d) => {
      setDrops(d);
      if (d.workshop) useApp.getState().setReq({ workshop: d.workshop });
    }).catch(() => setDrops({}));
  }, [req?.loc?.lat, req?.loc?.lng, req?.issue]); // eslint-disable-line react-hooks/exhaustive-deps

  const onMove = useCallback(async (ll) => {
    const cur = useApp.getState().req;
    useApp.getState().setReq({ loc: { ...cur.loc, lat: ll.lat, lng: ll.lng, acc: 'Pin adjusted on map' } });
    const g = await api.get(`/api/geo/reverse?lat=${ll.lat}&lng=${ll.lng}`).catch(() => null);
    if (g) useApp.getState().setReq({ loc: { ...useApp.getState().req.loc, line1: g.line1, line2: g.line2, city: g.city, state: g.state } });
  }, []);

  if (!req) return null;
  const r = req;
  const is = ISSUES[r.issue];
  if (!is) return null;

  async function saveManual(e) {
    e.preventDefault();
    const f = e.currentTarget.elements;
    const a = f.mAddr.value.trim();
    if (!a) return;
    const line2 = `${f.mCity.value.trim()}, ${f.mPin.value.trim()}`;
    s.setReq({ manual: false, manualAddr: a, landmark: f.mLand.value.trim(), loc: { line1: a, line2, acc: 'Entered manually' } });
    setStatus('ok');
    const g = await api.get(`/api/geo/search?q=${encodeURIComponent(`${a}, ${line2}`)}`).catch(() => null);
    if (g) useApp.getState().setReq({ loc: { ...useApp.getState().req.loc, lat: g.lat, lng: g.lng, city: g.city, state: g.state } });
  }

  let locUI;
  if (r.manual || status === 'denied') {
    locUI = (
      <>
        {status === 'denied' && !r.manual && (
          <>
            <div className="card p stack" style={st('--g:12px')}>
              <div className="row" style={st('--g:12px')}><span className="ico" style={st('width:44px;height:44px;border-radius:12px;background:var(--orange-50);color:var(--orange-ink);display:grid;place-items:center')}><Ic n="locate" c="s" /></span><div className="grow"><b>Location access is off</b><div className="xs muted">Allow it in your browser settings so your partner can find you exactly.</div></div></div>
              <button className="btn btn-primary" onClick={locate}>Try location again</button>
            </div>
            <div className="row xs muted" style={st('justify-content:center;margin:4px 0')}>or enter your location</div>
          </>
        )}
        <form className="card p stack" style={st('--g:12px')} onSubmit={saveManual}>
          <label className="field"><label htmlFor="mAddr">Address or road</label><textarea className="input" id="mAddr" name="mAddr" placeholder="e.g. Golf Course Road, Sector 42" required defaultValue={r.manualAddr || ''} /></label>
          <label className="field"><label htmlFor="mLand">Nearby landmark</label><input className="input" id="mLand" name="mLand" placeholder="e.g. Opposite Sector 42 metro pillar 112" defaultValue={r.landmark || ''} /></label>
          <div className="row" style={st('--g:10px')}>
            <label className="field grow"><label htmlFor="mCity">City</label><input className="input" id="mCity" name="mCity" defaultValue={s.user?.city || ''} /></label>
            <label className="field" style={{ width: 120 }}><label htmlFor="mPin">PIN code</label><input className="input" id="mPin" name="mPin" inputMode="numeric" maxLength={6} defaultValue={s.user?.pin || ''} /></label>
          </div>
          <button className="btn btn-primary">Use this address</button>
          {status !== 'denied' && <button type="button" className="btn btn-text" onClick={() => { s.setReq({ manual: false }); locate(); }}><Ic n="locate" c="s" /> Use my current location instead</button>}
        </form>
      </>
    );
  } else if (status === 'gps') {
    const last = lastKnownFix();
    locUI = (
      <div className="card p stack" style={st('--g:12px')}>
        <div className="row" style={st('--g:12px')}><span className="ico" style={st('width:44px;height:44px;border-radius:12px;background:var(--warn-50);color:var(--warn);display:grid;place-items:center')}><Ic n="locate" c="s" /></span><div className="grow"><b>We can't get a GPS signal</b><div className="xs muted">This happens in basements, tunnels or dense areas.</div></div></div>
        {last && (
          <button className="opt" onClick={async () => {
            s.setReq({ loc: { line1: 'Last known location', line2: '', lat: last.lat, lng: last.lng, acc: `Last known · ${Math.max(1, Math.round((Date.now() - last.at) / 60000))} min ago` } });
            setStatus('ok');
            const g = await api.get(`/api/geo/reverse?lat=${last.lat}&lng=${last.lng}`).catch(() => null);
            if (g) useApp.getState().setReq({ loc: { ...useApp.getState().req.loc, line1: g.line1, line2: g.line2 } });
          }}><span className="ico"><Ic n="clock" /></span><div className="grow"><b>Use last known location</b><div className="xs muted">{Math.max(1, Math.round((Date.now() - last.at) / 60000))} min ago</div></div></button>
        )}
        <div className="row" style={st('--g:10px')}><button className="btn btn-ghost" onClick={locate}><Ic n="refresh" c="s" /> Try again</button><button className="btn btn-ghost" onClick={() => s.setReq({ manual: true })}>Enter manually</button></div>
      </div>
    );
  } else if (status === 'locating' || !r.loc) {
    locUI = (
      <div className="card p row" style={st('--g:12px')}><Spin style={{ color: 'var(--blue)' }} /><div><b>Finding your location…</b><div className="xs muted">Allow location access when your phone asks.</div></div></div>
    );
  } else {
    locUI = (
      <div className="card" style={{ overflow: 'hidden' }}>
        {r.loc.lat != null ? <LiveMap height={190} me={r.loc} draggable onMove={onMove} /> : <div className="map" style={{ height: 120 }}><div className="map-fallback"><Ic n="pin" c="l" /><span className="xs">Map preview unavailable for typed addresses</span></div></div>}
        <div style={{ padding: 16 }} className="stack">
          <div className="loc-line"><span className="pin" style={st('background:var(--blue);color:#fff')}><Ic n="pin" c="xs" /></span>
            <div className="grow"><b>{r.loc.line1}</b><div className="xs muted">{r.loc.line2}</div><div className="xs" style={st('color:var(--ok);font-weight:700;margin-top:2px')}>{r.loc.acc}{r.loc.lat != null && r.loc.acc !== 'Entered manually' ? ' · drag the pin to adjust' : ''}</div></div>
            <button className="link xs" onClick={() => s.setReq({ manual: true, manualAddr: r.loc.line1 })}>Edit</button>
          </div>
          <label className="field"><label htmlFor="land">Landmark <span className="muted" style={{ fontWeight: 400 }}>(helps your partner find you)</span></label>
            <input className="input" id="land" placeholder="e.g. Near Sector 42 metro, pillar 112" value={r.landmark || ''} onChange={(e) => s.setReq({ landmark: e.target.value })} /></label>
        </div>
      </div>
    );
  }

  const DROPS = [
    { k: 'workshop', t: drops?.workshop?.t || 'Nearest authorised workshop', d: drops?.workshop?.d || 'Finding the nearest workshop…', ic: 'wrench' },
    ...(drops?.home ? [{ k: 'home', t: 'Home', d: drops.home.d, ic: 'home' }] : []),
    { k: 'custom', t: 'Somewhere else', d: r.customDrop || 'Enter an address', ic: 'edit' },
  ];
  const pickDrop = (k) => {
    if (k === 'custom') {
      s.openSheet(
        <form className="stack" style={st('--g:12px')} onSubmit={(e) => { e.preventDefault(); const v = e.currentTarget.elements.cd.value.trim(); if (!v) return; useApp.getState().setReq({ customDrop: v, drop: 'custom' }); useApp.getState().closeSheet(); }}>
          <div className="h-m">Drop location</div>
          <label className="field"><label htmlFor="cd">Address</label><textarea className="input" id="cd" name="cd" required placeholder="Workshop or address" defaultValue={r.customDrop || ''} /></label>
          <button className="btn btn-primary">Use this drop location</button>
        </form>,
      );
      return;
    }
    s.setReq({ drop: k });
  };
  const dropUI = is.tow && r.loc && !r.manual && status === 'ok' && (
    <div className="sec" style={st('padding-left:0;padding-right:0')}>
      <div className="sec-title"><span className="h-s">Where should we take your vehicle?</span></div>
      <div className="stack" style={st('--g:10px')}>
        {DROPS.map((d) => (
          <button key={d.k} className={cx('opt', r.drop === d.k && 'on')} style={st('min-height:64px;padding:12px 14px')} onClick={() => pickDrop(d.k)}>
            <span className="ico" style={st('width:40px;height:40px')}><Ic n={d.ic} c="s" /></span>
            <div className="grow" style={{ minWidth: 0 }}><b style={{ fontSize: 15 }}>{d.t}</b><div className="xs muted" style={st('overflow:hidden;text-overflow:ellipsis;white-space:nowrap')}>{d.d}</div></div>
          </button>
        ))}
      </div>
    </div>
  );
  const can = status === 'ok' && !!r.loc && !r.manual && r.loc.line1 !== 'Locating address…' && (!is.tow || (r.drop && (r.drop !== 'custom' || r.customDrop)));
  return (
    <>
      <FlowHdr step={3} title="Where do you need assistance?" sub={is.tow ? 'Confirm your location and where the vehicle should go.' : 'Confirm where you are so your partner can reach you.'} />
      <div className="pad">{locUI}{dropUI}</div>
      <div className="spacer" />
      {r.loc && !r.manual && status === 'ok' && <div className="sticky-cta"><button className="btn btn-primary" disabled={!can} onClick={() => s.go('reqConfirm')}>Continue</button></div>}
    </>
  );
}

export function ReqConfirm() {
  const s = useApp();
  const req = useReqGuard();
  if (!req || !req.loc) return null;
  const r = req;
  const v = sel.vehicleById(s, r.vehicle);
  const is = ISSUES[r.issue];
  const p = planOf(s, v);
  const drop = is.tow ? (r.drop === 'custom' ? r.customDrop : r.drop === 'home' ? s.user?.address : r.workshop ? `${r.workshop.line1}, ${r.workshop.line2}` : 'Nearest authorised workshop') : '';
  const amt = r.paid ? priceFor(r.issue, v.kind) : 0;
  const Row = ({ lbl, children, step }) => (
    <div className="row" style={st('--g:12px;align-items:flex-start;padding:14px 0;border-top:1px solid var(--line)')}>
      <div className="grow"><div className="xs muted">{lbl}</div><b style={{ fontSize: 16 }}>{children}</b></div>
      {step && <button className="link xs" onClick={() => editStep(step)}>Edit</button>}
    </div>
  );
  return (
    <>
      <FlowHdr step={4} title="Request roadside assistance?" />
      <div className="pad stack" style={st('--g:14px')}>
        <div className="card" style={{ padding: '4px 18px' }}>
          <Row lbl="Vehicle" step={s.vehicles.length > 1 ? 'vehicle' : null}>{vName(v)} · <span className="mono" style={{ fontWeight: 500 }}>{v.reg}</span></Row>
          <Row lbl="Issue" step="issue">{is.t}<div className="xs muted" style={{ fontWeight: 400 }}>{is.service}</div></Row>
          <Row lbl={is.tow ? 'Pickup location' : 'Your location'} step="location">{r.loc.line1}{r.landmark && <div className="xs muted" style={{ fontWeight: 400 }}>Landmark: {r.landmark}</div>}</Row>
          {is.tow && <Row lbl="Drop location" step="location">{drop}</Row>}
          <Row lbl="We'll call you on">{maskMobile(s.user?.mobile)}</Row>
        </div>
        {r.paid ? (
          <>
            <div className="card p stack" style={st('--g:4px')}>
              <div className="row between" style={{ marginBottom: 6 }}><span className="eyebrow">Paid service</span><span className="badge b-warn">{r.txn ? 'Paid' : 'Pay now'}</span></div>
              {amt ? (
                <>
                  <div className="price-row"><span>{is.service}</span><span className="num">{inr(amt)}</span></div>
                  <div className="price-row xs muted" style={{ paddingTop: 0 }}><span>Includes GST</span></div>
                  <div className="price-row total"><span>{r.txn ? 'Paid' : 'To pay now'}</span><span className="num">{inr(amt)}</span></div>
                </>
              ) : <div className="price-row total" style={st('border:0;margin:0;padding-top:4px')}><span>To pay now</span><span className="num" style={{ color: 'var(--ok)' }}>₹0</span></div>}
              <p className="xs muted" style={{ margin: '6px 0 0' }}>{PRICES[r.issue].note}</p>
            </div>
            {renewable(s, p) && !r.txn && (
              <button className="choice" onClick={() => s.go('renew', { plan: p.id, then: 'request' })}><span className="ico" style={st('background:var(--orange-50);color:var(--orange-ink)')}><Ic n="refresh" /></span><div className="grow"><b>Renew for {PLAN_PRODUCT.price.total} instead</b><div className="xs muted">Get {p.included} RSA services for a year, plus medical assistance and accident cover. Use it for this request.</div></div><Ic n="right" c="s chev" /></button>
            )}
          </>
        ) : (
          <div className="note ok"><Ic n="shield" c="s" /><span>Covered by your plan. This uses <b>1 of your {p?.remaining} remaining services</b> once completed.</span></div>
        )}
        {r.issue === 'fuel' && !r.paid && <div className="note warn"><Ic n="info" c="s" /><span>Fuel delivery is on a paid basis — you pay for the fuel (up to 5 litres).</span></div>}
        {!s.online && <div className="note bad"><Ic n="wifiOff" c="s" /><span>You're offline. Your request can't be sent. Call us and we'll create it for you.</span></div>}
      </div>
      <div className="spacer" />
      <div className="sticky-cta">
        <button className="btn btn-sos" disabled={s.submitting} onClick={submitRequest}>
          {s.submitting ? <><Spin /> Sending your request…</> : amt && !r.txn ? `PAY ${inr(amt)} & REQUEST` : <><Ic n="tow" c="s" /> REQUEST ASSISTANCE</>}
        </button>
        <button className="btn btn-text" onClick={() => editStep('issue')}>Edit details</button>
      </div>
    </>
  );
}

export function ReqError({ p }) {
  const s = useApp();
  return (
    <>
      <Header title="" />
      <div className="empty" style={{ flex: 1, justifyContent: 'center' }}>
        <div className="eic r"><Ic n={p.offline ? 'wifiOff' : 'alert'} c="l" /></div>
        <div className="h-l">{p.offline ? 'No internet connection' : "We couldn't send your request"}</div>
        <p className="muted" style={st('margin:0;max-width:30ch')}>{p.offline ? "Your request wasn't sent. Call us and we'll create it right away." : p.message || 'Nothing was created and no service was used. Your details are saved — try again or call us.'}</p>
        <div className="stack" style={st('width:100%;--g:10px;margin-top:12px')}>
          {!p.offline && <button className="btn btn-primary" onClick={() => { s.back(); setTimeout(submitRequest, 80); }}><Ic n="refresh" c="s" /> Try again</button>}
          <button className="btn btn-sos" onClick={() => helplineSheet("Tell us your vehicle number and location and we'll create the request for you.")}><Ic n="phone" c="s" /> CALL {HELP.lines[0]}</button>
          {p.offline && <p className="xs muted" style={{ margin: '6px 0 0' }}>Your plan includes SMS / WhatsApp service. You can also send your location by SMS from your phone.</p>}
        </div>
      </div>
    </>
  );
}

export function Created({ p }) {
  const s = useApp();
  useEffect(() => {
    const t = setTimeout(() => {
      if (useApp.getState().screen === 'created') useApp.getState().go('track', {}, { replace: true });
    }, 3200);
    return () => clearTimeout(t);
  }, []);
  return (
    <>
      <div style={st('flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;gap:16px')}>
        <div className="success-burst"><Ic n="check" c="l" /></div>
        <h1 className="h-xl">Assistance requested</h1>
        <div className="card" style={st('padding:12px 18px;display:flex;gap:12px;align-items:center')}>
          <div style={{ textAlign: 'left' }}><div className="xs muted">Case ID</div><div className="mono" style={{ fontSize: 18 }}>{p.id}</div></div>
          <button className="icon-btn" aria-label="Copy case ID" onClick={() => navigator.clipboard?.writeText(p.id).then(() => s.showToast('Case ID copied'))}><Ic n="copy" c="s" /></button>
        </div>
        <p className="muted" style={st('margin:0;max-width:28ch')}>We're finding the right assistance partner for you. We'll update you at every step.</p>
        <div className="note info" style={{ textAlign: 'left' }}><Ic n="msg" c="s" /><span>We've also sent your case ID by SMS to {maskMobile(s.user?.mobile)}.</span></div>
      </div>
      <div className="sticky-cta"><button className="btn btn-primary" onClick={() => s.go('track', {}, { replace: true })}>Track your request</button><span className="xs muted" style={{ textAlign: 'center' }}>Opening tracking automatically…</span></div>
    </>
  );
}
