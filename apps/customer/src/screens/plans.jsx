import { useState } from 'react';
import { PLAN_PRODUCT, RSA_BENEFITS, MED_BENEFITS, ACC_BENEFITS, ISSUES } from '@rsa/shared';
import { useApp, sel, vName, renewable, maskMobile } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, st, cx, Plate, VType, Header, HelpBtn, Meter, UsageCard, DocCard, helplineSheet, paySheet, fmtD, logo } from '../ui/kit.jsx';
import { openPolicy, benefitSheet, POLICY_THUMB } from '../actions.jsx';

const kindOf = (p, isPast) => (isPast ? 'past' : p.status === 'active' ? 'active' : 'expired');

export function Plans() {
  const s = useApp();
  if (!s.vehicles.length) {
    return (
      <>
        <Header title="My Plans" noBack big />
        <div className="empty"><div className="eic o"><Ic n="shield" c="l" /></div><div className="h-m">No plans yet</div><p className="sm muted" style={{ margin: 0 }}>Plans linked to your mobile number will show here.</p><button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => helplineSheet()}>Talk to us</button></div>
      </>
    );
  }
  const cur = s.plans.filter((p) => p.current);
  const past = s.plans.filter((p) => !p.current);
  return (
    <>
      <Header title="My Plans" noBack big right={<HelpBtn />} />
      <div className="pad stack" style={st('--g:18px')}>{cur.map((p) => <PlanCard key={p.id} p={p} />)}</div>
      {past.length > 0 && <div className="sec"><div className="sec-title"><span className="h-s">Past plans</span></div><div className="stack" style={st('--g:14px')}>{past.map((p) => <PlanCard key={p.id} p={p} isPast />)}</div></div>}
      <div className="spacer" /><div style={{ height: 30 }} />
    </>
  );
}

function PlanCard({ p, isPast }) {
  const s = useApp();
  const v = sel.vehicleById(s, p.vehicleId);
  const kind = kindOf(p, isPast);
  const ren = renewable(s, p);
  const r = kind === 'active' ? p.remaining : 0;
  return (
    <article className="wallet">
      <div className={`mcard ${kind}`} onClick={() => s.go('plan', { id: p.id })} role="button" tabIndex={0} aria-label={`Open plan for ${vName(v)}`}>
        <div className="mc-row"><span className="mc-logo"><img src={logo} alt="Across Assist" /></span><span className={`mc-status ${kind}`}><i />{kind === 'past' ? 'Past plan' : kind === 'active' ? 'Active' : 'Expired'}</span></div>
        <div className="mc-name">{PLAN_PRODUCT.short}</div>
        <div className="mc-sub">+ Complimentary Accident Cover</div>
        <div className="mc-plate">{v?.reg}</div>
        <div className="mc-foot">
          <div><span>Vehicle</span><b>{vName(v)}</b></div>
          <div><span>Valid from</span><b>{fmtD(p.start)}</b></div>
          <div><span>Valid till</span><b className={kind === 'expired' ? 'warn' : ''}>{fmtD(p.end)}</b></div>
        </div>
      </div>
      <div className="mc-below">
        <div className="mc-svc">
          <div className={cx('mc-num', !r && 'zero')}><b className="num">{r}</b><span>of {p.included}</span></div>
          <div className="grow" style={{ minWidth: 0 }}><b className="mc-svc-t">{kind === 'active' ? 'Services left' : kind === 'expired' ? 'Plan has expired' : 'Plan replaced'}</b>{kind === 'active' ? <Meter p={p} /> : <small className="muted">{p.used} used during this plan</small>}</div>
        </div>
        {ren && <div className="mc-renew"><Ic n="refresh" c="s" /><span>Renew to restore <b>{p.included} services</b> and your accident cover.</span></div>}
        <div className="plan-actions">
          {ren ? (
            <>
              <button className="btn btn-sos" style={st('min-height:50px;font-size:15px')} onClick={() => s.go('renew', { plan: p.id })}>RENEW · {PLAN_PRODUCT.price.total}</button>
              <button className="btn btn-ghost" style={st('min-height:50px;font-size:15px')} onClick={() => s.go('plan', { id: p.id })}>Details</button>
            </>
          ) : (
            <>
              <button className="btn btn-ghost" style={st('min-height:48px;font-size:15px')} onClick={openPolicy}><Ic n="doc" c="s" /> Policy</button>
              <button className="btn btn-primary" style={st('min-height:48px;font-size:15px')} onClick={() => s.go('plan', { id: p.id })}>Details <Ic n="right" c="s" /></button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

function Ring({ pl, r }) {
  const n = pl.included, pr = pl.inProgress, C = 2 * Math.PI * 48, gap = 7, seg = C / n - gap;
  const col = (i) => (i < r ? 'var(--blue)' : i < r + pr ? 'var(--orange)' : '#D9E0EA');
  return (
    <div className="ring">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        {Array.from({ length: n }, (_, i) => <circle key={i} cx="60" cy="60" r="48" fill="none" stroke={col(i)} strokeWidth="11" strokeLinecap="round" strokeDasharray={`${seg - 4} ${C}`} transform={`rotate(${-90 + (i * 360) / n + ((gap / 2 + 2) / C) * 360} 60 60)`} />)}
      </svg>
      <div className="ring-c"><b className="num" style={{ color: r ? 'var(--ink)' : 'var(--bad)' }}>{r}</b><span>of {n} services<br />left</span></div>
    </div>
  );
}

export function Plan({ p: params }) {
  const s = useApp();
  const pl = sel.planById(s, params.id);
  if (!pl) return <><Header title="Plan details" /><div className="empty"><div className="h-m">Plan not found</div></div></>;
  const v = sel.vehicleById(s, pl.vehicleId);
  const ren = renewable(s, pl);
  const kind = pl.status === 'active' ? 'active' : 'expired';
  const r = pl.status === 'active' ? pl.remaining : 0;
  const tab = s.planTab;
  const groups = { rsa: { l: 'Roadside', items: RSA_BENEFITS }, med: { l: 'Medical', items: MED_BENEFITS }, acc: { l: 'Accident', items: ACC_BENEFITS } };
  const good = [
    ['fuel', 'Fuel delivery is on a paid basis', 'We deliver up to 5 litres; you pay for the fuel.'],
    ['info', '"Assistance only" benefits', 'Hotel, taxi, legal and ambulance assistance are arranged by us; the service itself is not included.'],
    ['umbrella', 'Accidental death cover', 'Pays 100% of the ₹15,00,000 sum insured for ages 18 to 70, if death occurs within 12 months of the accident. The policy ends for that person once paid.'],
    ['shield', 'Permanent total disability', 'Pays 100% of the cumulative sum insured if the injury permanently prevents any employment, within 12 months of the accident.'],
  ];
  return (
    <>
      <Header title="Plan details" right={<HelpBtn />} />
      <div className="pad pd2-top">
        <div className="row between"><span className={`badge ${!pl.current ? 'b-grey' : pl.status === 'active' ? 'b-ok' : 'b-bad'}`}>{!pl.current ? 'Past plan' : pl.status === 'active' ? 'Active plan' : 'Plan expired'}</span><span className="xs muted" style={{ fontWeight: 700 }}>{PLAN_PRODUCT.term} plan · {PLAN_PRODUCT.price.total}</span></div>
        <h1 className="pd2-title">{PLAN_PRODUCT.short}</h1>
        <p className="pd2-sub">+ Complimentary Accident Cover</p>
        <div className="pd2-veh"><VType v={v} /><div className="grow" style={{ minWidth: 0 }}><b>{vName(v)}</b><small>{v?.type} · {v?.fuel}</small></div><div><Plate reg={v?.reg} /></div></div>
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <button className="pd2-cover" onClick={() => s.go('usage', { plan: pl.id })}>
          <Ring pl={pl} r={r} />
          <div className="pd2-legend">
            <div className="pd2-lr"><i style={{ background: 'var(--blue)' }} /><span>Available</span><b className="num">{r}</b></div>
            <div className="pd2-lr"><i style={{ background: '#C9D2DF' }} /><span>Used</span><b className="num">{pl.used}</b></div>
            {pl.inProgress > 0 && <div className="pd2-lr"><i style={{ background: 'var(--orange)' }} /><span>In progress</span><b className="num">1</b></div>}
            <span className="link xs" style={{ marginTop: 4 }}>Service history ›</span>
          </div>
        </button>
      </div>
      <div className="pad" style={{ marginTop: 12 }}>
        <div className="pd2-dates">
          <div><span className="pd2-dot" /><small>Start date</small><b>{fmtD(pl.start)}</b></div>
          <div className="pd2-line" aria-hidden="true" />
          <div style={st('text-align:right;align-items:flex-end')}><span className={`pd2-dot end ${kind}`} /><small>End date</small><b style={kind === 'expired' ? { color: 'var(--bad)' } : undefined}>{fmtD(pl.end)}</b></div>
        </div>
      </div>
      {ren && (
        <div className="pad" style={{ marginTop: 16 }}><div className="pd-renew">
          <div className="row" style={st('--g:12px;align-items:flex-start')}><span className="ico"><Ic n="refresh" /></span><div className="grow"><b>Your plan has expired</b><p>Renew for {PLAN_PRODUCT.price.total} to get {pl.included} services for another year, plus medical assistance and accident cover.</p></div></div>
          <button className="btn btn-sos" onClick={() => s.go('renew', { plan: pl.id })}>RENEW PLAN · {PLAN_PRODUCT.price.total}</button>
        </div></div>
      )}
      {pl.status === 'active' && r === 0 && <div className="pad" style={{ marginTop: 16 }}><div className="note warn"><Ic n="info" c="s" /><span>All RSA services are used. You can still get help as a paid service.</span></div></div>}
      <section className="pd-sec">
        <div className="pd-h"><h2>What's included</h2><a className="link xs" onClick={() => s.go('benefits', { id: pl.id })}>See all 18</a></div>
        <div className="seg" role="tablist">
          {Object.entries(groups).map(([k, g]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => s.set({ planTab: k })}>{g.l}<span>{g.items.length}</span></button>)}
        </div>
        <div className="pd-bens">
          {groups[tab].items.map((b) => {
            const Tag = b.k ? 'button' : 'div';
            return <Tag key={b.t} className={`pd-ben ${tab}`} {...(b.k ? { onClick: () => benefitSheet(b.k) } : {})}><span className="ico"><Ic n={b.ic} c="s" /></span><b>{b.t}</b><small>{b.d}</small></Tag>;
          })}
        </div>
      </section>
      <section className="pd-sec">
        <div className="pd-h"><h2>Documents</h2></div>
        <button className="pd-doc" onClick={openPolicy}><span className="doc-thumb"><img src={POLICY_THUMB} alt="" /></span><div className="grow"><b>Policy certificate</b><small>Tax invoice and coverage · 2 pages</small></div><span className="pill-btn">View</span></button>
      </section>
      <section className="pd-sec">
        <div className="pd-h"><h2>Good to know</h2></div>
        <div className="pd-good">
          {good.map(([i, t, d]) => <details key={t} className="pd-gi"><summary><span className="gi"><Ic n={i} c="s" /></span><b className="grow">{t}</b><Ic n="down" c="s" /></summary><p>{d}</p></details>)}
          <a className="pd-gi link-row" href="https://www.acrossassist.com" target="_blank" rel="noopener noreferrer"><span className="gi"><Ic n="doc" c="s" /></span><b className="grow">Exclusions and full terms</b><Ic n="right" c="s" /></a>
        </div>
      </section>
      <section className="pd-sec">
        <div className="pd-h"><h2>Plan and payment</h2></div>
        <div className="pd-pay">
          <div className="pd-row"><span>Plan</span><b>{PLAN_PRODUCT.title}</b></div>
          <div className="pd-row"><span>Covers</span><b>{PLAN_PRODUCT.sub}</b></div>
          <div className="pd-row"><span>Certificate no.</span><b className="mono">{pl.certificateNo}</b></div>
          <div className="pd-row"><span>Service provider</span><b>{PLAN_PRODUCT.provider}</b></div>
          <div className="pd-row"><span>Accident cover insurer</span><b>{PLAN_PRODUCT.insurer}</b></div>
          <div className="pd-price"><div><span>Plan amount</span><b className="num">{PLAN_PRODUCT.price.plan}</b></div><div><span>{PLAN_PRODUCT.price.taxLabel}</span><b className="num">{PLAN_PRODUCT.price.tax}</b></div><div className="tot"><span>Total paid</span><b className="num">{PLAN_PRODUCT.price.total}</b></div></div>
        </div>
      </section>
      <section className="pd-sec">
        <button className="pd-help" onClick={() => helplineSheet()}><span className="ico"><Ic n="headset" /></span><div className="grow"><b>Questions about your plan?</b><small>Call <span className="mono">0120-4501405</span></small></div><Ic n="right" c="s" /></button>
      </section>
      <div className="spacer" />
    </>
  );
}

export function Benefits() {
  return (
    <>
      <Header title="What your plan includes" sub={PLAN_PRODUCT.short} />
      <div className="pad"><div className="note info"><Ic n="info" c="s" /><span>Everything listed here is taken from your policy certificate.</span></div></div>
      <div className="sec"><div className="sec-title"><span className="h-s">Roadside assistance</span><span className="xs muted">{RSA_BENEFITS.length} benefits</span></div>
        <div className="ben-grid">{RSA_BENEFITS.map((b) => <button key={b.k} className="ben tap" onClick={() => benefitSheet(b.k)}><span className="ico"><Ic n={b.ic} c="s" /></span><b>{b.t}</b><small>{b.d}</small></button>)}</div></div>
      <div className="sec"><div className="sec-title"><span className="h-s">Medical & travel assistance</span></div>
        <div className="list">{MED_BENEFITS.map((b) => <div key={b.t} className="li" style={{ cursor: 'default' }}><span className="ico"><Ic n={b.ic} c="s" /></span><div className="grow"><b style={{ fontSize: 15 }}>{b.t}</b><div className="xs muted">{b.d}</div></div></div>)}</div></div>
      <div className="sec"><div className="sec-title"><span className="h-s">Complimentary accident cover</span></div>
        <div className="list">{ACC_BENEFITS.map((b) => <div key={b.t} className="li" style={{ cursor: 'default' }}><span className="ico" style={st('background:var(--orange-50);color:var(--orange-ink)')}><Ic n={b.ic} c="s" /></span><div className="grow"><b style={{ fontSize: 15 }}>{b.t}</b><div className="xs muted">{b.d}</div></div></div>)}</div></div>
      <div className="spacer" />
    </>
  );
}

export function Usage({ p: params }) {
  const s = useApp();
  const pl = sel.planById(s, params.plan) || s.plans[0];
  if (!pl) return <Header title="Service usage" />;
  const v = sel.vehicleById(s, pl.vehicleId);
  const list = s.cases.filter((c) => c.planId === pl.id && c.state === 'done').slice().reverse();
  const live = s.cases.find((c) => c.planId === pl.id && c.state === 'active');
  const rows = [];
  for (let i = 0; i < pl.included; i++) {
    const c = list[i];
    const num = (bg, fg, extra = '') => <span className="ico" style={st(`background:${bg};color:${fg};font:700 15px var(--f-display);${extra}`)}>{i + 1}</span>;
    if (c) rows.push(<button key={i} className="li" onClick={() => s.go('case', { id: c.id })}>{num('var(--blue)', '#fff')}<div className="grow"><b style={{ fontSize: 15 }}>{ISSUES[c.issue].benefit.split(' (')[0].split(' –')[0]}</b><div className="xs muted">Completed · {fmtD(c.completedAt)} · <span className="mono">{c.id}</span></div></div><Ic n="right" c="s chev" /></button>);
    else if (i < pl.used) rows.push(<div key={i} className="li" style={{ cursor: 'default' }}>{num('var(--blue)', '#fff')}<div className="grow"><b style={{ fontSize: 15 }}>Service used</b><div className="xs muted">Completed</div></div></div>);
    else if (live && i === pl.used) rows.push(<button key={i} className="li" onClick={() => s.go('track')}>{num('var(--orange)', 'var(--ink)')}<div className="grow"><b style={{ fontSize: 15 }}>{ISSUES[live.issue].t}</b><div className="xs muted">In progress · <span className="mono">{live.id}</span></div></div><Ic n="right" c="s chev" /></button>);
    else rows.push(<div key={i} className="li" style={{ cursor: 'default' }}>{num('var(--surface-2)', 'var(--ink-3)', 'border:1.5px dashed var(--line-2)')}<div className="grow"><b style={st('font-size:15px;color:var(--ink-3)')}>Available</b></div></div>);
  }
  return (
    <>
      <Header title="Service usage" sub={`${vName(v)} · ${v?.reg}`} />
      {s.plans.filter((x) => x.current).length > 1 && (
        <div className="filters" style={{ marginBottom: 12 }}>
          {s.plans.filter((x) => x.current).map((x) => <button key={x.id} className={cx('chip', x.id === pl.id && 'on')} onClick={() => s.go('usage', { plan: x.id }, { replace: true })}>{vName(sel.vehicleById(s, x.vehicleId))}</button>)}
        </div>
      )}
      <div className="pad"><UsageCard p={pl} /></div>
      <div className="pad" style={{ marginTop: 12 }}>
        <div className="card p" style={st('display:grid;grid-template-columns:repeat(3,1fr);text-align:center')}>
          <div><div className="h-l num">{pl.included}</div><div className="xs muted">Included</div></div>
          <div style={st('border-left:1px solid var(--line);border-right:1px solid var(--line)')}><div className="h-l num">{pl.used}</div><div className="xs muted">Used</div></div>
          <div><div className="h-l num" style={{ color: 'var(--ok)' }}>{pl.remaining}</div><div className="xs muted">Remaining</div></div>
        </div>
      </div>
      <div className="sec"><div className="sec-title"><span className="h-s">Services this plan year</span></div><div className="list">{rows}</div></div>
      <div className="sec"><div className="note grey"><Ic n="info" c="s" /><span>A service is counted once the assistance is completed. Requests cancelled before your partner arrives are not counted.</span></div></div>
      <div className="spacer" />
    </>
  );
}

const addYear = () => {
  const s = new Date();
  const e = new Date(s);
  e.setFullYear(e.getFullYear() + 1);
  e.setDate(e.getDate() - 1);
  return { start: s, end: e };
};

export function Renew({ p: params }) {
  const s = useApp();
  const [agree, setAgree] = useState(false);
  const pl = sel.planById(s, params.plan);
  if (!pl) return <Header title="Renew plan" />;
  const v = sel.vehicleById(s, pl.vehicleId);
  const pr = PLAN_PRODUCT.price;
  const R = addYear();
  const u = s.user || {};

  function pay() {
    if (!s.online) return s.showToast("You're offline. Connect to renew your plan.", 'wifiOff');
    paySheet({
      amount: Math.round(pr.totalPaise / 100),
      label: `Plan renewal · ${vName(v)}`,
      charge: (method) => api.post('/api/customer/payments', { purpose: 'renewal', method }),
      onPaid: async (res) => {
        try {
          const np = await api.post(`/api/customer/plans/${pl.id}/renew`, { txn: res.txn });
          await useApp.getState().loadMe();
          const st2 = useApp.getState();
          if (st2.req && st2.req.vehicle === v.id) st2.setReq({ paid: false, txn: null });
          st2.set({ stack: [], vehicle: v.id });
          st2.go('renewed', { plan: np.id, then: params.then, txn: res.txn, method: res.method }, { replace: true });
        } catch (e) {
          useApp.getState().showToast(e.message, 'alert');
        }
      },
    });
  }

  return (
    <>
      <Header title="Renew plan" right={<HelpBtn />} />
      <div className="pad stack" style={st('--g:14px')}>
        {params.then === 'request' && <div className="note info"><Ic n="info" c="s" /><span>Your request details are saved. After renewing, you'll go straight back to request assistance.</span></div>}
        <div className="card p stack" style={st('--g:12px')}>
          <div className="row between"><span className="badge b-bad">Ended {fmtD(pl.end)}</span><span className="xs muted">{PLAN_PRODUCT.term} plan</span></div>
          <div className="h-m">{PLAN_PRODUCT.short}</div><div className="xs muted" style={{ marginTop: -6 }}>+ Complimentary Accident Cover</div>
          <div className="row" style={st('--g:10px;flex-wrap:wrap')}><VType v={v} /><b className="grow">{vName(v)}</b><Plate reg={v?.reg} /></div>
        </div>
        <div className="card p stack" style={st('--g:12px')}>
          <span className="eyebrow">Your renewed plan</span>
          <dl className="kvs"><div className="kv"><dt>Starts</dt><dd>{fmtD(R.start)}</dd></div><div className="kv"><dt>Ends</dt><dd>{fmtD(R.end)}</dd></div>
            <div className="kv"><dt>RSA services</dt><dd>{pl.included} services</dd></div><div className="kv"><dt>Validity</dt><dd>1 year</dd></div></dl>
          <div className="divider" />
          <div className="row" style={st('flex-wrap:wrap;--g:8px')}>{RSA_BENEFITS.slice(0, 5).map((b) => <span key={b.k} className="badge b-blue" data-nodot="1" style={{ paddingLeft: 8 }}><Ic n={b.ic} c="xs" />{b.t}</span>)}</div>
          <span className="link xs" onClick={() => s.go('benefits', { id: pl.id })}>See all benefits ›</span>
        </div>
        <div className="card p stack" style={st('--g:10px')}>
          <div className="row between"><span className="eyebrow">Check your details</span><span className="link xs" onClick={() => helplineSheet('To change vehicle or personal details before renewing, call us.')}>Need a change?</span></div>
          <dl className="kvs"><div className="kv"><dt>Name</dt><dd>{u.first} {u.last}</dd></div><div className="kv"><dt>Mobile</dt><dd>{maskMobile(u.mobile)}</dd></div>
            <div className="kv full"><dt>Email (certificate is sent here)</dt><dd>{u.email || '—'}</dd></div><div className="kv full"><dt>Vehicle</dt><dd>{vName(v)} · {v?.reg}</dd></div></dl>
        </div>
        <div className="card p">
          <span className="eyebrow">Price</span>
          <div className="price-row" style={{ marginTop: 8 }}><span>Plan amount</span><span className="num">{pr.plan}</span></div>
          <div className="price-row"><span>Tax {pr.taxLabel}</span><span className="num">{pr.tax}</span></div>
          <div className="price-row total"><span>Total</span><span className="num">{pr.total}</span></div>
        </div>
        <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /><span>I confirm these details are correct and agree to the plan <span className="link xs" onClick={(e) => { e.preventDefault(); s.go('legal', { k: 'terms' }); }}>terms & conditions</span>.</span></label>
      </div>
      <div className="spacer" />
      <div className="sticky-cta"><button className="btn btn-sos" disabled={!agree} onClick={pay}>PAY {pr.total} & RENEW</button></div>
    </>
  );
}

export function Renewed({ p: params }) {
  const s = useApp();
  const pl = sel.planById(s, params.plan);
  if (!pl) return null;
  const v = sel.vehicleById(s, pl.vehicleId);
  const cont = () => {
    const st2 = useApp.getState();
    const r = st2.req;
    st2.set({ stack: [] });
    if (r && r.vehicle === v.id) st2.go(r.issue && r.loc ? 'reqConfirm' : r.issue ? 'reqLocation' : 'reqIssue', {}, { replace: true });
    else {
      st2.set({ req: { vehicle: v.id, paid: false, issue: null, loc: null, drop: null, landmark: '' } });
      st2.go('reqIssue', {}, { replace: true });
    }
  };
  return (
    <>
      <div className="pad stack" style={st('--g:16px;padding-top:28px')}>
        <div className="stack" style={st('align-items:center;text-align:center;--g:12px')}><div className="success-burst"><Ic n="check" c="l" /></div><h1 className="h-xl">Plan renewed</h1><p className="muted" style={st('margin:0;max-width:30ch')}>{vName(v)} is covered again until {fmtD(pl.end)}. You have {pl.included} RSA services available.</p></div>
        <UsageCard p={pl} />
        <div className="card p stack" style={st('--g:4px')}><span className="eyebrow">Payment receipt</span>
          <div className="price-row" style={{ marginTop: 6 }}><span>Amount paid</span><b className="num">{PLAN_PRODUCT.price.total}</b></div>
          <div className="price-row"><span>Paid with</span><span>{params.method}</span></div>
          <div className="price-row"><span>Transaction ID</span><span className="mono">{params.txn}</span></div></div>
        <DocCard thumb={POLICY_THUMB} title="New policy certificate" sub={`Certificate ${pl.certificateNo} · also emailed to you`} onClick={openPolicy} />
        <div className="stack" style={st('--g:8px')}>
          {params.then === 'request' ? <button className="btn btn-sos" onClick={cont}><Ic n="tow" c="s" /> CONTINUE YOUR REQUEST</button> : <button className="btn btn-primary" onClick={() => s.tab('home')}>Back to Home</button>}
          <button className="btn btn-text" onClick={() => s.go('plan', { id: pl.id })}>View plan details</button>
        </div>
      </div>
      <div className="spacer" />
    </>
  );
}
