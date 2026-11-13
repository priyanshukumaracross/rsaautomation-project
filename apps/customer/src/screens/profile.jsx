import { HELP, PLAN_PRODUCT } from '@rsa/shared';
import { useApp, sel, vName, planOf, maskMobile } from '../store.js';
import { Ic, st, Plate, VType, Header, PlanBadge, Acc, callSheet, helplineSheet, fmtD } from '../ui/kit.jsx';
import { openPolicy, logoutSheet } from '../actions.jsx';

export function Profile() {
  const s = useApp();
  const u = s.user || {};
  const name = `${u.first || ''} ${u.last || ''}`.trim() || 'Your account';
  const ini = ((u.first || '?')[0] + (u.last || '')[0] || '').toUpperCase();
  return (
    <>
      <Header title="Profile" noBack big />
      <div className="pad"><div className="card p row" style={st('--g:14px')}>
        <div className="avatar" style={st('width:60px;height:60px;font-size:20px')}>{ini}</div>
        <div className="grow"><div className="h-m">{name}</div><div className="sm muted">{maskMobile(u.mobile)}</div>{u.email && <div className="xs muted">{u.email}</div>}</div>
      </div></div>
      <div className="sec"><div className="sec-title"><span className="h-s">Personal details</span></div><div className="card p"><dl className="kvs">
        <div className="kv"><dt>Name</dt><dd>{name}</dd></div><div className="kv"><dt>Mobile</dt><dd>{maskMobile(u.mobile)}</dd></div>
        <div className="kv full"><dt>Email</dt><dd>{u.email || '—'}</dd></div><div className="kv"><dt>City</dt><dd>{u.city || '—'}</dd></div><div className="kv"><dt>State</dt><dd>{u.state || '—'}</dd></div>
      </dl></div></div>
      {s.vehicles.length > 0 && (
        <div className="sec"><div className="sec-title"><span className="h-s">My vehicles</span></div><div className="list">
          {s.vehicles.map((v) => <button key={v.id} className="li" onClick={() => s.go('vehicle', { id: v.id })}><VType v={v} /><div className="grow"><b style={{ fontSize: 15 }}>{vName(v)}</b><div className="xs muted mono">{v.reg}</div></div><PlanBadge p={planOf(s, v)} /><Ic n="right" c="s chev" /></button>)}
        </div></div>
      )}
      <div className="sec"><div className="sec-title"><span className="h-s">Documents</span></div><div className="list">
        <button className="li" onClick={openPolicy}><span className="ico"><Ic n="doc" c="s" /></span><div className="grow"><b style={{ fontSize: 15 }}>Policy documents</b><div className="xs muted">Policy certificate</div></div><Ic n="right" c="s chev" /></button>
        <button className="li" onClick={() => s.go('vcrfList')}><span className="ico"><Ic n="docCheck" c="s" /></span><div className="grow"><b style={{ fontSize: 15 }}>VCRF documents</b><div className="xs muted">{s.cases.filter((c) => c.state === 'done').length} reports</div></div><Ic n="right" c="s chev" /></button>
      </div></div>
      <div className="sec"><div className="sec-title"><span className="h-s">Support</span></div><div className="list">
        <button className="li" onClick={() => s.go('help')}><span className="ico"><Ic n="help" c="s" /></span><b className="grow" style={{ fontSize: 15 }}>Help centre</b><Ic n="right" c="s chev" /></button>
        <button className="li" onClick={() => helplineSheet()}><span className="ico"><Ic n="phone" c="s" /></span><b className="grow" style={{ fontSize: 15 }}>Contact support</b><Ic n="right" c="s chev" /></button>
        <button className="li" onClick={() => s.go('help', { faq: 1 })}><span className="ico"><Ic n="msg" c="s" /></span><b className="grow" style={{ fontSize: 15 }}>FAQs</b><Ic n="right" c="s chev" /></button>
        <button className="li" onClick={() => s.go('legal', { k: 'terms' })}><span className="ico"><Ic n="doc" c="s" /></span><b className="grow" style={{ fontSize: 15 }}>Terms & Conditions</b><Ic n="right" c="s chev" /></button>
        <button className="li" onClick={() => s.go('legal', { k: 'privacy' })}><span className="ico"><Ic n="lock" c="s" /></span><b className="grow" style={{ fontSize: 15 }}>Privacy Policy</b><Ic n="right" c="s chev" /></button>
      </div></div>
      <div className="sec"><button className="btn btn-ghost" style={{ color: 'var(--bad)' }} onClick={logoutSheet}><Ic n="logout" c="s" /> Log out</button><p className="xs muted" style={{ textAlign: 'center' }}>Across Assist RSA · v1.0</p></div>
      <div className="spacer" />
    </>
  );
}

export function Vehicle({ p }) {
  const s = useApp();
  const v = sel.vehicleById(s, p.id);
  if (!v) return <Header title="Vehicle details" />;
  const pl = planOf(s, v);
  const nf = <span className="muted" style={{ fontWeight: 400 }}>Not on file</span>;
  return (
    <>
      <Header title="Vehicle details" />
      <div className="pad stack" style={st('--g:14px')}>
        <div className="card p stack" style={st('--g:14px;align-items:flex-start')}>
          <div className="row" style={st('--g:12px;width:100%')}><div className="grow"><div className="h-m">{vName(v)}</div><div className="xs muted">{v.type}</div></div><PlanBadge p={pl} /></div>
          <Plate reg={v.reg} />
        </div>
        <div className="card p"><dl className="kvs">
          <div className="kv"><dt>Registration number</dt><dd className="mono" style={{ fontWeight: 500 }}>{v.reg}</dd></div><div className="kv"><dt>Make</dt><dd>{v.make}</dd></div>
          <div className="kv"><dt>Model</dt><dd>{v.model}</dd></div><div className="kv"><dt>Fuel</dt><dd>{v.fuel || '—'}</dd></div>
          <div className="kv full"><dt>Engine number</dt><dd className="mono" style={{ fontWeight: 500 }}>{v.engine || nf}</dd></div>
          <div className="kv full"><dt>Chassis number</dt><dd className="mono" style={{ fontWeight: 500 }}>{v.chassis || nf}</dd></div>
        </dl></div>
        {pl && <button className="li" style={st('border:1px solid var(--line);border-radius:16px;background:var(--surface)')} onClick={() => s.go('plan', { id: pl.id })}><span className="ico"><Ic n="shield" c="s" /></span><div className="grow"><b style={{ fontSize: 15 }}>{PLAN_PRODUCT.short}</b><div className="xs muted">{fmtD(pl.start)} – {fmtD(pl.end)}</div></div><Ic n="right" c="s chev" /></button>}
        <div className="note grey"><Ic n="info" c="s" /><span>Vehicle details come from your plan certificate. To correct them, <span className="link xs" onClick={() => helplineSheet()}>contact support</span>.</span></div>
      </div>
    </>
  );
}

export function Help({ p }) {
  const s = useApp();
  return (
    <>
      <Header title={p.faq ? 'FAQs' : 'Help & Support'} />
      {!p.faq && (
        <div className="pad stack" style={st('--g:12px')}>
          <div className="card p stack" style={st('--g:10px')}>
            <span className="eyebrow">Assistance / Queries</span>
            {HELP.lines.map((l) => <button key={l} className="row between" style={{ minHeight: 48 }} onClick={() => callSheet('Across Assist', l, 'Assistance / Queries')}><b className="mono" style={{ fontSize: 19 }}>{l}</b><span className="round-act" style={st('width:42px;height:42px')}><Ic n="phone" c="s" /></span></button>)}
            <div className="divider" /><div className="row xs" style={st('--g:8px')}><Ic n="mail" c="xs" /><span style={{ userSelect: 'all' }}>{HELP.email}</span></div>
          </div>
        </div>
      )}
      <div className="sec"><div className="sec-title"><span className="h-s">Frequently asked questions</span></div><div className="list">
        <Acc q="What does my plan cover?">Towing for mechanical/electrical failure or accident, flat tyre support, battery jump start, fuel delivery (up to 5 L, paid basis), key loss support (arrangement of spare key), breakdown support over phone, emergency message transmission and SMS/WhatsApp service — plus medical assistance and complimentary accident cover. <span className="link xs" onClick={() => s.go('benefits')}>See all benefits</span></Acc>
        <Acc q="How many services do I have left?">Your remaining services are shown on Home and in My Plans. Open Service usage to see each service you've used.</Acc>
        <Acc q="Is fuel free?">Fuel delivery is on a paid basis. We deliver up to 5 litres; you pay for the fuel.</Acc>
        <Acc q="What is a VCRF?">The Vehicle Condition Report Form records your details, vehicle details, a parts & accessories checklist at pickup and drop, photos at the incident location, during loading and at drop, and the declarations signed by you and the technician.</Acc>
        <Acc q="When will my VCRF be available?">After your case is completed. We notify you as soon as it's ready, and it stays under Case documents.</Acc>
        <Acc q="Can I cancel a request?">Yes, until your partner reaches you. Use "Cancel request" on the tracking screen. After that, call us.</Acc>
        <Acc q="What should I do while I wait?">Move to a safe place away from traffic, switch on hazard lights, and keep your phone reachable. On a highway, wait behind the barrier.</Acc>
        <Acc q="Who provides the accident cover?">The complimentary accident cover is provided under a master policy held by Across Assist Private Limited with {PLAN_PRODUCT.insurer}.</Acc>
      </div></div>
      <div className="sec"><div className="list">
        <button className="li" onClick={() => s.go('legal', { k: 'terms' })}><span className="ico"><Ic n="doc" c="s" /></span><b className="grow" style={{ fontSize: 15 }}>Terms & Conditions</b><Ic n="right" c="s chev" /></button>
        <button className="li" onClick={() => s.go('legal', { k: 'privacy' })}><span className="ico"><Ic n="lock" c="s" /></span><b className="grow" style={{ fontSize: 15 }}>Privacy Policy</b><Ic n="right" c="s chev" /></button>
      </div></div>
      <div className="spacer" />
    </>
  );
}

export function Legal({ p }) {
  return (
    <>
      <Header title={p.k === 'privacy' ? 'Privacy Policy' : 'Terms & Conditions'} />
      <div className="pad stack"><div className="card p stack sm" style={st('--g:10px')}>
        {p.k === 'privacy' ? (
          <>
            <p style={{ margin: 0 }}>Your personal and vehicle details may be shared with Across Assist's service partners, towing operators and insurance providers solely to deliver assistance, under Across Assist's privacy policy.</p>
            <p style={{ margin: 0 }}>Full policy: <b>{HELP.privacy}</b></p>
            <p className="muted" style={{ margin: 0 }}>Your live location is only shared with your assigned partner while a request is active.</p>
          </>
        ) : (
          <>
            <p style={{ margin: 0 }}>Your vehicle is covered under the Assistance Program as per the benefits, terms and conditions of the program. Detailed plan features and terms are published by Across Assist.</p>
            <p style={{ margin: 0 }}>Service provider: {PLAN_PRODUCT.provider}<br />{HELP.office}</p>
            <p className="muted xs" style={{ margin: 0 }}>GST No 06AAHCB4822B1Z6 · CIN U93000DL2017PTC324745</p>
          </>
        )}
      </div></div>
    </>
  );
}
