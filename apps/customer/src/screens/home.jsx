import { STAGES, ISSUES, HELP, PLAN_PRODUCT } from '@rsa/shared';
import { useApp, sel, vName, planOf, usable, greet, maskMobile } from '../store.js';
import { Ic, st, cx, Plate, VType, HelpBtn, UsageCard, helplineSheet, callSheet, fmtD, fmtT, logo, Header } from '../ui/kit.jsx';
import { LiveMap } from '../ui/LiveMap.jsx';
import { startRequest, startPaid, openPolicy } from '../actions.jsx';
import { CaseCard } from './services.jsx';

const RoadArt = () => (
  <svg className="road" viewBox="0 0 190 150" aria-hidden="true">
    <path d="M40 150 L120 0 H150 L110 150Z" fill="#1A2436" /><path d="M76 150 L129 0" stroke="#FF8B26" strokeWidth="3" strokeDasharray="10 12" />
    <circle cx="160" cy="34" r="22" fill="none" stroke="#2B3850" strokeWidth="2" /><circle cx="160" cy="34" r="36" fill="none" stroke="#1F2A3E" strokeWidth="2" />
  </svg>
);

export function homeStatusBar(s) {
  const a = sel.active(s);
  return !s.vehicles.length || a ? ['var(--bg)', 'var(--ink)'] : ['var(--blue)', '#fff'];
}

export function Home() {
  const s = useApp();
  const { go, tab, set, unread, user } = s;
  const a = sel.active(s);
  const topBar = (
    <div className="home-top">
      <div className="logo-chip"><img className="logo" src={logo} alt="Across Assist" /></div>
      <div className="row" style={st('--g:2px')}>
        <HelpBtn />
        <button className="icon-btn" onClick={() => go('notifs')} aria-label="Notifications"><Ic n="bell" />{unread ? <span className="dot" /> : null}</button>
      </div>
    </div>
  );
  if (!s.vehicles.length) return <HomeNoPlan top={topBar} />;
  const first = user?.first || 'there';
  if (a) {
    return (
      <>
        {topBar}
        <div className="pad" style={{ marginTop: 14 }}><div className="h-l">{greet()}, {first}</div></div>
        <HomeActive a={a} />
      </>
    );
  }
  const v = sel.vehicleById(s, s.vehicle) || s.vehicles[0];
  const p = planOf(s, v);
  const stt = p?.status;
  const r = p?.remaining ?? 0;
  const ok = usable(s, v);
  const vSwitch = s.vehicles.length > 1 && (
    <div className="veh-switch" role="tablist" aria-label="Your vehicles" style={{ marginTop: 14 }}>
      {s.vehicles.map((x) => <button key={x.id} className={cx('chip', x.id === v.id && 'on')} role="tab" aria-selected={x.id === v.id} onClick={() => set({ vehicle: x.id })}>{vName(x)}</button>)}
    </div>
  );
  let sos;
  if (!p || stt !== 'active') {
    sos = (
      <div className="sos-card stack" style={st('--g:6px')}><RoadArt />
        <span className="eyebrow">{p ? `Plan expired ${fmtD(p.end)}` : 'No active plan'}</span>
        <div className="h-l" style={st('color:#fff;max-width:16ch')}>Need help? You can still get it.</div>
        <p>Pay for just this service{p ? `, or renew your plan for ${PLAN_PRODUCT.price.total} and get ${p.included} services for a year` : ''}.</p>
        <button className="btn btn-sos" onClick={() => startPaid(v.id)}><Ic n="tow" c="s" /> GET PAID ASSISTANCE</button>
        {p && p.current && <button className="btn" style={st('background:#1E2A40;color:#fff;margin-top:6px')} onClick={() => go('renew', { plan: p.id })}><Ic n="refresh" c="s" /> Renew plan · {PLAN_PRODUCT.price.total}</button>}
      </div>
    );
  } else if (r === 0) {
    sos = (
      <div className="sos-card stack" style={st('--g:6px')}><RoadArt />
        <span className="eyebrow">All {p.included} services used</span>
        <div className="h-l" style={st('color:#fff;max-width:16ch')}>Need help? You can still get it.</div>
        <p>Your plan's services are used up. Pay for just this service — your other plan benefits stay active.</p>
        <button className="btn btn-sos" onClick={() => startPaid(v.id)}><Ic n="tow" c="s" /> GET PAID ASSISTANCE</button>
        <button className="btn btn-text" style={{ color: '#fff' }} onClick={() => go('usage', { plan: p.id })}>See service usage</button>
      </div>
    );
  } else {
    sos = (
      <div className="sos-card"><RoadArt />
        <span className="eyebrow">Need road assistance?</span>
        <div className="h-xl" style={{ marginTop: 8 }}>Get help now</div>
        <p>Tell us what happened and we'll send an assistance partner to you.</p>
        <button className="btn btn-sos" onClick={() => startRequest()}><Ic n="tow" c="s" /> REQUEST ASSISTANCE</button>
        <div className="call-alt">or call <b>{HELP.lines[0]}</b></div>
      </div>
    );
  }
  const recent = s.cases.find((c) => c.vehicleId === v.id && c.state === 'done');
  const QI = { breakdown: 'Breakdown', tyre: 'Flat tyre', battery: 'Battery', fuel: 'Fuel', key: 'Lost key', accident: 'Accident' };
  return (
    <>
      <div className="hero">
        {topBar}
        <div className="pad" style={{ marginTop: 14 }}>
          <div className="h-l" style={{ color: '#fff' }}>{greet()}, {first}</div>
          <div className="sub">{ok ? "You're covered. Help is one tap away." : 'We can still help you today.'}</div>
        </div>
        {vSwitch}
      </div>
      <div className="hero-card">
        <div className="card p stack tap" style={st('--g:12px;box-shadow:none')} onClick={() => go('vehicle', { id: v.id })}>
          <div className="row between"><div><div className="h-m">{vName(v)}</div><div className="xs muted">{v.type} · {v.fuel}</div></div><VType v={v} /></div>
          <div className="row between" style={st('flex-wrap:wrap;--g:8px')}><Plate reg={v.reg} />{stt === 'active' ? <span className="badge b-ok">RSA plan active</span> : <span className="badge b-bad">{p ? 'Plan expired' : 'No plan'}</span>}</div>
          {p && (
            <div className="validity">
              <div><span>Start date</span><b className="num">{fmtD(p.start)}</b></div>
              <div><span>End date</span><b className="num" style={stt === 'active' ? undefined : { color: 'var(--bad)' }}>{fmtD(p.end)}</b></div>
            </div>
          )}
        </div>
      </div>
      <div className="pad" style={{ marginTop: 14 }}>{sos}</div>
      {ok && (
        <div className="sec"><div className="sec-title"><span className="h-s">What do you need help with?</span></div>
          <div className="quick-issues">
            {Object.keys(QI).map((k) => <button key={k} onClick={() => startRequest(k)}><span className="qi"><Ic n={ISSUES[k].ic} c="s" /></span>{QI[k]}</button>)}
          </div>
        </div>
      )}
      {p && <div className="pad" style={{ marginTop: 20 }}><UsageCard p={p} tap /></div>}
      <div className="sec"><div className="quick">
        {p && <button onClick={() => go('plan', { id: p.id })}><Ic n="shield" />My plan</button>}
        <button onClick={openPolicy}><Ic n="doc" />Policy</button>
        <button onClick={() => tab('services')}><Ic n="clock" />History</button>
      </div></div>
      {recent && <div className="sec"><div className="sec-title"><span className="h-s">Last service</span><a onClick={() => tab('services')}>See all</a></div><CaseCard c={recent} /></div>}
      <div className="spacer" />
    </>
  );
}

function HomeActive({ a }) {
  const s = useApp();
  const v = sel.vehicleById(s, a.vehicleId);
  const pt = a.partner;
  const etaTxt = a.stage === 2 || a.stage === 4 ? `${a.eta ?? '—'} min` : a.stage === 0 ? 'Finding partner' : a.stage === 1 ? (a.eta ? `~${a.eta} min` : '~15 min') : a.stage === 3 ? 'With you now' : 'At drop location';
  const etaLbl = a.stage === 4 ? 'Drop in' : a.stage <= 2 ? 'Partner arrives in' : 'Partner';
  return (
    <>
      <div className="pad" style={{ marginTop: 14 }}>
        <div className="live-card">
          <div className="mini-map"><LiveMap height={150} me={a.loc} partner={a.partnerLoc} drop={a.drop} stage={a.stage} tow={a.tow} interactive={false} partnerRoute={a.partnerRoute} dropRoute={a.dropRoute} /></div>
          <div className="body">
            <div className="row between"><span className="badge b-blue b-live">Assistance in progress</span><span className="mono xs muted">{a.id}</span></div>
            <div><div className="h-m">{STAGES[a.stage].t}</div><div className="sm muted">{STAGES[a.stage].msg}</div></div>
            <div className="dots7" aria-label={`Step ${a.stage + 1} of 7`}>{STAGES.map((x, i) => <span key={i} className={i < a.stage ? 'd' : i === a.stage ? 'c' : a.skip.includes(i) ? 'sk' : ''} />)}</div>
            <div className="row between">
              <div><div className="xs muted">{etaLbl}</div><div className="h-m num">{etaTxt}</div></div>
              {pt && a.stage >= 1 && <button className="round-act alt" onClick={() => callSheet(pt.name, pt.phone, pt.org)} aria-label="Call partner"><Ic n="phone" c="s" /></button>}
            </div>
            <button className="btn btn-primary" onClick={() => s.go('track')}>TRACK SERVICE <Ic n="right" c="s" /></button>
          </div>
        </div>
      </div>
      {v && (
        <div className="pad" style={{ marginTop: 14 }}><div className="card p row" style={st('--g:14px;align-items:center')}><VType v={v} />
          <div className="grow stack" style={st('--g:6px')}><div><b>{vName(v)}</b><div className="xs muted">{ISSUES[a.issue].t} · {ISSUES[a.issue].service}</div></div><div><Plate reg={v.reg} /></div></div>
        </div></div>
      )}
      <div className="pad" style={{ marginTop: 12 }}><button className="note grey" style={st('width:100%;text-align:left')} onClick={() => helplineSheet()}><Ic n="phone" c="s" /><span>Need to talk to us? Call <b className="mono">{HELP.lines[0]}</b></span></button></div>
      <div className="spacer" />
    </>
  );
}

function HomeNoPlan({ top }) {
  const { mobile, user, logout } = useApp();
  return (
    <>
      {top}
      <div className="empty" style={{ flex: 1, justifyContent: 'center' }}>
        <div className="eic o"><Ic n="shield" c="l" /></div>
        <div className="h-l">No active plan on this number</div>
        <p className="muted" style={st('margin:0;max-width:30ch')}>We couldn't find an RSA plan linked to {maskMobile(user?.mobile || mobile)}. If you bought a plan with another number, log in with that number.</p>
        <div className="stack" style={st('width:100%;margin-top:12px;--g:10px')}>
          <button className="btn btn-sos" onClick={() => helplineSheet('We can arrange paid roadside assistance, or help you find your plan.')}><Ic n="phone" c="s" /> CALL FOR ASSISTANCE</button>
          <button className="btn btn-ghost" onClick={() => { useApp.getState().set({ mobile: '' }); logout(); }}>Use a different number</button>
        </div>
      </div>
    </>
  );
}

export function Notifs() {
  const { notifs, tab, go, cases } = useApp();
  return (
    <>
      <Header title="Notifications" />
      {notifs.length ? (
        <div className="pad"><div className="list">
          {notifs.map((n) => {
            const live = n.caseId && cases.find((c) => c.id === n.caseId && c.state === 'active');
            const done = n.caseId && cases.find((c) => c.id === n.caseId && c.state !== 'active');
            return (
              <button key={n.id} className="li" onClick={() => (live ? go('track') : done ? go('case', { id: n.caseId }) : tab('services'))}>
                <span className="ico"><Ic n="bell" c="s" /></span>
                <div className="grow"><b style={{ fontSize: 15 }}>{n.title}</b><div className="xs muted">{n.body}</div></div>
                <span className="xs muted">{fmtT(n.t)}</span>
              </button>
            );
          })}
        </div></div>
      ) : (
        <div className="empty"><div className="eic"><Ic n="bell" c="l" /></div><div className="h-m">No notifications yet</div><p className="sm muted" style={{ margin: 0 }}>Updates about your assistance requests will appear here.</p></div>
      )}
    </>
  );
}
