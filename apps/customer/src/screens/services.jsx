import { ISSUES, inr } from '@rsa/shared';
import { useApp, sel, vName, planOf } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, st, cx, Header, Meter, StatusBadge, fmtD, fmtDT, fmtT } from '../ui/kit.jsx';
import { startRequest, openPolicy, openVcrf, copy, POLICY_THUMB, VCRF_THUMB } from '../actions.jsx';

export function CaseCard({ c }) {
  const s = useApp();
  const v = sel.vehicleById(s, c.vehicleId);
  const live = c.state === 'active';
  const is = ISSUES[c.issue];
  return (
    <button className="card case-card tap" onClick={() => (live ? s.go('track') : s.go('case', { id: c.id }))} style={live ? { border: '1.5px solid var(--blue)' } : undefined}>
      <div className="row between" style={{ width: '100%' }}><span className="mono" style={{ fontWeight: 500 }}>{c.id}</span><span className="row" style={st('--g:6px')}>{c.paid && <span className="badge b-warn">Paid</span>}<StatusBadge c={c} /></span></div>
      <div className="row" style={st('--g:12px;width:100%')}>
        <span className="ico" style={st('width:44px;height:44px;border-radius:12px;background:var(--blue-50);color:var(--blue);display:grid;place-items:center')}><Ic n={is.ic} c="s" /></span>
        <div className="grow"><b style={{ fontSize: 16 }}>{is.t}</b><div className="xs muted">{is.service}</div></div>
      </div>
      <div className="stack xs muted" style={st('--g:4px;width:100%')}>
        <span className="row" style={st('--g:6px')}><Ic n="clock" c="xs" />{fmtDT(c.createdAt)}</span>
        {v && <span className="row" style={st('--g:6px')}><Ic n={v.kind} c="xs" />{vName(v)} · {v.reg}</span>}
        <span className="row" style={st('--g:6px;align-items:flex-start')}><Ic n="pin" c="xs" /><span style={st('overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1')}>{c.loc?.line1}</span></span>
      </div>
      <div className="row between" style={st('width:100%;border-top:1px solid var(--line);padding-top:10px')}><span className="link">{live ? 'TRACK SERVICE' : 'VIEW DETAILS'}</span><Ic n="right" c="s chev" /></div>
    </button>
  );
}

export function Services() {
  const s = useApp();
  const v = sel.vehicleById(s, s.vehicle) || s.vehicles[0];
  const p = planOf(s, v);
  let list = s.cases.slice();
  if (s.filter === 'active') list = list.filter((c) => c.state === 'active');
  if (s.filter === 'done') list = list.filter((c) => c.state === 'done');
  if (s.filter === 'cancelled') list = list.filter((c) => c.state === 'cancelled');
  if (s.fVehicle !== 'all') list = list.filter((c) => c.vehicleId === s.fVehicle);
  if (s.fType !== 'all') list = list.filter((c) => (s.fType === 'tow') === !!ISSUES[c.issue].tow);
  if (s.fDate !== 'all') {
    const cut = Date.now() - (s.fDate === '30' ? 30 : 90) * 864e5;
    list = list.filter((c) => new Date(c.createdAt).getTime() >= cut);
  }
  const nf = (s.fVehicle !== 'all') + (s.fType !== 'all') + (s.fDate !== 'all');
  const chip = (k, l) => <button className={cx('chip', s.filter === k && 'on')} onClick={() => s.set({ filter: k })}>{l}</button>;
  return (
    <>
      <Header title="My Services" noBack big right={<button className="pill-btn" style={st('background:var(--orange);color:var(--ink);margin-right:6px')} onClick={() => startRequest()}><Ic n="plus" c="xs" /> Request</button>} />
      {p && (
        <div className="pad" style={{ marginBottom: 14 }}>
          <button className="card p row tap" style={st('width:100%;text-align:left;--g:14px')} onClick={() => s.go('usage', { plan: p.id })}>
            <div className="big-num num" style={{ fontSize: 32 }}>{p.remaining}</div>
            <div className="grow"><b>services remaining</b><div className="xs muted">{vName(v)} · {p.used} of {p.included} used</div></div><Ic n="right" c="s chev" />
          </button>
        </div>
      )}
      <div className="filters">{chip('all', 'All')}{chip('active', 'Active')}{chip('done', 'Completed')}{chip('cancelled', 'Cancelled')}<button className="chip" onClick={filterSheet}><Ic n="filter" c="xs" /> Filter{nf ? ` (${nf})` : ''}</button></div>
      <div className="pad stack" style={st('--g:12px;margin-top:12px')}>
        {list.length ? list.map((c) => <CaseCard key={c.id} c={c} />) : (
          <div className="empty"><div className="eic"><Ic n="list" c="l" /></div><div className="h-m">{s.filter === 'active' ? 'No active requests' : 'No services found'}</div>
            <p className="sm muted" style={{ margin: 0 }}>{s.filter === 'active' ? 'When you request assistance, you can track it here.' : 'Try changing the filters.'}</p>
            {(nf || s.filter !== 'all') ? <button className="btn btn-ghost" style={{ marginTop: 6 }} onClick={() => s.set({ filter: 'all', fVehicle: 'all', fType: 'all', fDate: 'all' })}>Clear filters</button> : null}
          </div>
        )}
      </div>
      <div className="spacer" /><div style={{ height: 60 }} />
    </>
  );
}

function filterSheet() {
  useApp.getState().openSheet(<FilterSheet />);
}
function FilterSheet() {
  const s = useApp();
  const opt = (key, val, l) => <button key={String(val)} className={cx('chip', s[key] === val && 'on')} onClick={() => s.set({ [key]: val })}>{l}</button>;
  return (
    <div className="stack" style={st('--g:16px')}>
      <div className="h-m">Filter services</div>
      <div className="stack" style={st('--g:8px')}><b className="sm">Vehicle</b><div className="row" style={st('flex-wrap:wrap;--g:8px')}>{opt('fVehicle', 'all', 'All')}{s.vehicles.map((v) => opt('fVehicle', v.id, vName(v)))}</div></div>
      <div className="stack" style={st('--g:8px')}><b className="sm">Service type</b><div className="row" style={st('flex-wrap:wrap;--g:8px')}>{opt('fType', 'all', 'All')}{opt('fType', 'tow', 'Towing')}{opt('fType', 'spot', 'On-the-spot help')}</div></div>
      <div className="stack" style={st('--g:8px')}><b className="sm">Date</b><div className="row" style={st('flex-wrap:wrap;--g:8px')}>{opt('fDate', 'all', 'Any time')}{opt('fDate', '30', 'Last 30 days')}{opt('fDate', '90', 'Last 3 months')}</div></div>
      <button className="btn btn-primary" onClick={s.closeSheet}>Show results</button>
      <button className="btn btn-text" onClick={() => { s.set({ fVehicle: 'all', fType: 'all', fDate: 'all' }); s.closeSheet(); }}>Clear all</button>
    </div>
  );
}

export function caseStatusBar(s) {
  const c = s.cases.find((x) => x.id === s.params.id);
  return c && c.state === 'done' ? ['#0E7A55', '#fff'] : ['var(--bg)', 'var(--ink)'];
}

export function CaseSummary({ p: params }) {
  const s = useApp();
  const c = s.cases.find((x) => x.id === params.id);
  if (!c) return <><Header title="Service" /><div className="empty"><div className="h-m">Case not found</div></div></>;
  const v = sel.vehicleById(s, c.vehicleId);
  const pl = sel.planById(s, c.planId);
  const is = ISSUES[c.issue];
  const pt = c.partner;
  if (c.state === 'cancelled') {
    return (
      <>
        <Header title="Service details" />
        <div className="pad stack" style={st('--g:14px')}>
          <div className="card p stack" style={st('--g:10px')}>
            <div className="row between"><span className="mono">{c.id}</span><StatusBadge c={c} /></div>
            <div className="h-m">{is.t}</div>
            <dl className="kvs"><div className="kv"><dt>Requested</dt><dd>{fmtDT(c.createdAt)}</dd></div><div className="kv"><dt>Vehicle</dt><dd>{vName(v)}</dd></div>
              <div className="kv full"><dt>Location</dt><dd>{c.loc?.line1}</dd></div><div className="kv full"><dt>Reason</dt><dd>{c.cancelReason || 'Cancelled by you'}</dd></div></dl>
          </div>
          <div className="note ok"><Ic n="check" c="s" /><span>{c.paid && c.amount ? `This request was cancelled before a partner arrived. ${inr(c.amount)} is being refunded to ${c.method}.` : 'This request was cancelled before a partner arrived, so no service was used.'}</span></div>
          <button className="btn btn-sos" onClick={() => startRequest()}><Ic n="tow" c="s" /> REQUEST ASSISTANCE AGAIN</button>
        </div>
      </>
    );
  }
  const svcShort = { breakdown: 'Towing', accident: 'Towing', tyre: 'Tyre fix', battery: 'Jump start', fuel: 'Fuel delivery', key: 'Spare key', other: 'Phone support' }[c.issue];
  const fresh = params.fresh;
  const rate = async (n) => {
    try {
      s.upsertCase(await api.post(`/api/customer/cases/${c.id}/rate`, { rating: n }));
    } catch (e) {
      s.showToast(e.message, 'alert');
    }
  };
  const vst = c.vcrf.status;
  return (
    <>
      <div className="cs-hero">
        <div className="cs-nav"><button className="icon-btn" onClick={() => (fresh ? s.tab('home') : s.back())} aria-label="Back"><Ic n="left" /></button><span className="grow" /><button className="icon-btn" onClick={() => s.go('help')} aria-label="Help"><Ic n="help" /></button></div>
        <div className="cs-head">
          <span className="cs-check"><Ic n="check" /></span>
          <div className="grow"><div className="cs-title">{fresh ? 'Assistance completed' : 'Service completed'}</div><div className="cs-sub">{fmtD(c.completedAt)} · {c.tow ? 'vehicle dropped safely' : 'fixed on the spot'}</div></div>
        </div>
        <button className="cs-id" onClick={() => copy(c.id)}><span>Case ID</span><b className="mono">{c.id}</b><Ic n="copy" c="xs" /></button>
      </div>
      <div className="pad" style={st('margin-top:-30px;position:relative;z-index:2')}>
        <div className="cs-tiles">
          <div className="cs-tile"><span className="ti" style={st('background:var(--orange-50);color:var(--orange-ink)')}><Ic n={is.ic} c="s" /></span><small>Problem</small><b>{is.t}</b></div>
          <div className="cs-tile"><span className="ti"><Ic n={c.tow ? 'tow' : 'wrench'} c="s" /></span><small>Help given</small><b>{svcShort}</b></div>
          <div className="cs-tile"><span className="ti" style={st('background:#EDF0F5;color:var(--ink-2)')}><Ic n={v?.kind === 'car' ? 'car' : 'bike'} c="s" /></span><small>Vehicle</small><b>{vName(v)}</b></div>
        </div>
      </div>
      <section className="pd-sec">
        <div className="pd-h"><h2>Your journey</h2><span className="xs muted" style={{ fontWeight: 700 }}>{fmtD(c.createdAt)}</span></div>
        <div className="cs-route">
          <div className="cs-stop"><span className="cs-dot a"><Ic n="pin" c="xs" /></span><div className="grow" style={{ minWidth: 0 }}><small>{c.tow ? 'Picked up from' : 'Helped at'}</small><b>{c.loc?.line1}</b><span className="cs-more">{c.loc?.line2}</span></div><span className="cs-time">{fmtT(c.createdAt)}</span></div>
          {c.tow ? (
            <>
              <div className="cs-leg"><span className="cs-line" /><span className="cs-leg-t"><Ic n="tow" c="xs" /> Towed by {pt ? pt.org : 'our partner'}</span></div>
              <div className="cs-stop"><span className="cs-dot b"><Ic n="flag" c="xs" /></span><div className="grow" style={{ minWidth: 0 }}><small>Dropped at</small><b>{c.drop?.line1}</b><span className="cs-more">{c.drop?.line2}</span></div><span className="cs-time">{fmtT(c.completedAt)}</span></div>
            </>
          ) : (
            <>
              <div className="cs-leg"><span className="cs-line" /><span className="cs-leg-t"><Ic n="wrench" c="xs" /> {is.service}</span></div>
              <div className="cs-stop"><span className="cs-dot b"><Ic n="check" c="xs" /></span><div className="grow"><small>Completed</small><b>Ready to drive</b></div><span className="cs-time">{fmtT(c.completedAt)}</span></div>
            </>
          )}
        </div>
      </section>
      {pt && (
        <section className="pd-sec"><div className="pd-h"><h2>Your assistance partner</h2></div>
          <div className="cs-partner"><div className="avatar" style={st('width:52px;height:52px;font-size:17px')}>{pt.ini}</div><div className="grow" style={{ minWidth: 0 }}><b>{pt.name}</b><small>{pt.org}</small><span className="cs-rate"><Ic n="star" c="xs" /> {pt.rating} · {pt.veh}</span></div></div>
        </section>
      )}
      <section className="pd-sec">
        <div className="pd-h"><h2>{c.paid ? 'Payment' : 'Plan usage'}</h2></div>
        {c.paid ? (
          <button className="cs-usage" onClick={() => c.amount && receiptSheet(c)}><div className="cs-big"><b className="num">{c.amount ? inr(c.amount) : '₹0'}</b><span>{c.amount ? 'paid via ' + c.method : 'no upfront payment'}</span></div>{c.amount ? <span className="pill-btn">Receipt</span> : null}</button>
        ) : pl ? (
          <button className="cs-usage" onClick={() => s.go('usage', { plan: pl.id })}><div className="cs-big"><b className="num">{pl.remaining}</b><span>services left of {pl.included}</span></div><div className="grow" style={{ minWidth: 0 }}><Meter p={pl} /><small className="muted" style={st('display:block;margin-top:8px')}>This request used 1 service</small></div></button>
        ) : null}
      </section>
      <section className="pd-sec">
        <div className="pd-h"><h2>Documents</h2></div>
        <div className="cs-docs">
          <button className="cs-doc main" onClick={() => openVcrf(c)}>
            <span className="cs-docimg">{vst === 'ready' ? (c.vcrf.legacyPdf ? <img src={VCRF_THUMB} alt="" /> : <Ic n="docCheck" c="l" />) : <span className="spin" style={st('width:22px;height:22px;color:var(--orange)')} />}</span>
            <b>VCRF</b><small>{vst === 'ready' ? 'Vehicle condition report' : 'Preparing…'}</small>
          </button>
          <button className="cs-doc" onClick={openPolicy}><span className="cs-docimg"><img src={POLICY_THUMB} alt="" /></span><b>Policy</b><small>Plan certificate</small></button>
        </div>
      </section>
      <section className="pd-sec">
        <div className="cs-rating"><b>{c.rating ? 'Thanks for your feedback' : 'How was your assistance?'}</b>
          <div className="stars">{[1, 2, 3, 4, 5].map((n) => <button key={n} aria-label={`${n} stars`} className={(c.rating || 0) >= n ? 'on' : ''} onClick={() => rate(n)}><Ic n="star" c="l" /></button>)}</div>
        </div>
      </section>
      <section className="pd-sec">
        <button className="pd-help" onClick={() => s.go('help')}><span className="ico"><Ic n="help" /></span><div className="grow"><b>Something not right?</b><small>Report a problem with this service</small></div><Ic n="right" c="s" /></button>
      </section>
      {fresh && <div className="sec"><button className="btn btn-primary" onClick={() => s.tab('home')}>Back to Home</button></div>}
      <div className="spacer" />
    </>
  );
}

function receiptSheet(c) {
  const s = useApp.getState();
  s.openSheet(
    <div className="stack" style={st('--g:6px')}>
      <div className="h-m">Payment receipt</div><span className="mono xs muted">{c.id}</span>
      <div className="price-row" style={{ marginTop: 8 }}><span>{ISSUES[c.issue].service}</span><span className="num">{inr(c.amount)}</span></div>
      <div className="price-row xs muted"><span>Includes GST</span></div>
      <div className="price-row total"><span>Paid</span><span className="num">{inr(c.amount)}</span></div>
      <div className="price-row"><span>Paid with</span><span>{c.method}</span></div>
      <div className="price-row"><span>Transaction ID</span><span className="mono">{c.txn}</span></div>
      <button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={() => { s.closeSheet(); s.showToast(`Receipt emailed to ${s.user?.email || 'your email'}`, 'mail'); }}>Email receipt</button>
    </div>,
  );
}
