import { useEffect, useState } from 'react';
import { IP } from '@rsa/shared/icons';
import { HELP, STAGES, inr } from '@rsa/shared';
import { useApp } from '../store.js';
import logo from '../assets/logo.png';

export { logo };

/* ---------------- tiny helpers ---------------- */
const styleCache = new Map();
/** Converts the prototype's inline CSS strings (incl. custom properties) to React style objects. */
export function st(css) {
  if (!css) return undefined;
  if (styleCache.has(css)) return styleCache.get(css);
  const o = {};
  for (const decl of css.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const k = decl.slice(0, i).trim();
    const v = decl.slice(i + 1).trim();
    if (!k) continue;
    o[k.startsWith('--') ? k : k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  styleCache.set(css, o);
  return o;
}
export const cx = (...a) => a.filter(Boolean).join(' ');
export const app = () => useApp.getState();

/* ---------------- primitives ---------------- */
export function Ic({ n, c = '' }) {
  return <svg className={`i ${c}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: IP[n] || '' }} />;
}
export const Plate = ({ reg }) => (
  <span className="plate"><span className="ind">IND</span><span className="no">{reg}</span></span>
);
export const VType = ({ v }) => <span className="vtype" aria-label={v?.type}>{v?.kind === 'car' ? '4W' : '2W'}</span>;
export const Spin = ({ style }) => <span className="spin" style={style} />;

export function Header({ title, sub, noBack, big, right, onBack, white }) {
  const back = useApp((s) => s.back);
  return (
    <div className={cx('hdr', white && 'white')}>
      {!noBack && (
        <button className="icon-btn" onClick={onBack || back} aria-label="Back"><Ic n="left" /></button>
      )}
      <div className="t" style={noBack ? { paddingLeft: 8 } : undefined}>
        <div className="h-s" style={big ? { fontSize: 22 } : undefined}>{title}</div>
        {sub && <div className="xs muted">{sub}</div>}
      </div>
      {right}
    </div>
  );
}

export const HelpBtn = () => (
  <button className="icon-btn" onClick={() => helplineSheet()} aria-label="Call helpline"><Ic n="phone" /></button>
);

/* ---------------- plan usage ---------------- */
export function Meter({ p }) {
  const u = p.used, pr = p.inProgress;
  return (
    <div className="meter" aria-hidden="true">
      {Array.from({ length: p.included }, (_, i) => <span key={i} className={i < u ? 'u' : i < u + pr ? 'p' : ''} />)}
    </div>
  );
}

export function UsageCard({ p, tap }) {
  const go = useApp((s) => s.go);
  const r = p.remaining, u = p.used, pr = p.inProgress;
  return (
    <div className={cx('card p stack', tap && 'tap')} style={st('--g:14px')} {...(tap ? { onClick: () => go('usage', { plan: p.id }), role: 'button', tabIndex: 0 } : {})}>
      <div className="row between"><span className="eyebrow">Your RSA services</span>{tap && <span className="link xs">Details ›</span>}</div>
      <div className="row" style={st('--g:14px;align-items:flex-end')}>
        <div className="big-num num" style={{ color: r === 0 ? 'var(--bad)' : 'var(--ink)' }}>{r}</div>
        <div className="grow" style={st('padding-bottom:3px')}><b>{r === 1 ? 'service' : 'services'} remaining</b><div className="sm muted">{u} of {p.included} used{pr ? ' · 1 in progress' : ''}</div></div>
      </div>
      <Meter p={p} />
      <div className="row xs muted" style={st('--g:16px;flex-wrap:wrap')}>
        <span className="row" style={st('--g:6px')}><i style={st('width:10px;height:10px;border-radius:3px;background:var(--blue);display:inline-block')} />Used</span>
        {pr ? <span className="row" style={st('--g:6px')}><i style={st('width:10px;height:10px;border-radius:3px;background:var(--orange);display:inline-block')} />In progress</span> : null}
        <span className="row" style={st('--g:6px')}><i style={st('width:10px;height:10px;border-radius:3px;background:var(--line);display:inline-block')} />Available</span>
        <span style={{ marginLeft: 'auto' }}>{p.status === 'expired' ? 'Expired ' + fmtD(p.end) : 'Valid till ' + fmtD(p.end)}</span>
      </div>
    </div>
  );
}

export function StatusBadge({ c }) {
  if (c.state === 'cancelled') return <span className="badge b-grey">Cancelled</span>;
  if (c.state === 'done') return <span className="badge b-ok">Completed</span>;
  return <span className="badge b-blue b-live">{STAGES[c.stage].t}</span>;
}
export function PlanBadge({ p }) {
  if (!p) return <span className="badge b-grey">No plan</span>;
  return p.status === 'active' ? <span className="badge b-ok">Active</span> : p.status === 'expired' ? <span className="badge b-bad">Expired</span> : <span className="badge b-grey">Upcoming</span>;
}

/* ---------------- dates ---------------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const toDate = (v) => new Date(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T00:00:00' : v);
export const fmtD = (v) => (v ? `${pad(toDate(v).getDate())} ${MONTHS[toDate(v).getMonth()]} ${toDate(v).getFullYear()}` : '');
export const fmtT = (v) => (v ? toDate(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toUpperCase() : '');
export const fmtDT = (v) => (v ? `${fmtD(v)}, ${pad(toDate(v).getHours())}:${pad(toDate(v).getMinutes())}` : '');
export const fmtStamp = (v) => {
  if (!v) return '';
  const d = toDate(v);
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

/* ---------------- overlays ---------------- */
export function SheetHost() {
  const sheet = useApp((s) => s.sheet);
  const close = useApp((s) => s.closeSheet);
  if (!sheet) return null;
  return (
    <>
      <div className="scrim" onClick={sheet.locked ? undefined : close} />
      <div className="bsheet" role="dialog" aria-modal="true" key={sheet.key}>
        <div className="grab" />
        {sheet.node}
      </div>
    </>
  );
}

export function ToastHost() {
  const toast = useApp((s) => s.toast);
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!toast) return;
    setShown(toast);
    const t = setTimeout(() => setShown(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);
  if (!shown) return null;
  return (
    <div className="toast" role="status" key={shown.key}><Ic n={shown.icon} c="s" /><span>{shown.msg}</span></div>
  );
}

export function BannerHost() {
  const banner = useApp((s) => s.banner);
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!banner) return;
    setShown(banner);
    const t = setTimeout(() => setShown(null), 4200);
    return () => clearTimeout(t);
  }, [banner]);
  if (!shown) return null;
  return (
    <div className="banner" role="status" key={shown.key} onClick={() => { setShown(null); shown.onTap?.(); }}>
      <div className="bi"><img src={logo} alt="" /></div>
      <div className="grow">
        <div className="row between"><b style={{ fontSize: 14.5 }}>{shown.title}</b><span className="xs muted">now</span></div>
        <div className="xs" style={{ color: 'var(--ink-2)' }}>{shown.body}</div>
      </div>
    </div>
  );
}

/* ---------------- common sheets ---------------- */
export function callSheet(name, num, sub = '') {
  const { openSheet, showToast, closeSheet } = app();
  openSheet(
    <div className="stack" style={st('--g:14px')}>
      <div className="row"><div className="avatar"><Ic n="phone" c="s" /></div><div className="grow"><div className="h-s">Call {name}</div><div className="xs muted">{sub || 'Your number stays private on partner calls'}</div></div></div>
      <div className="card p" style={{ textAlign: 'center' }}><div className="eyebrow" style={{ marginBottom: 8 }}>Number</div><div className="mono" style={st('font-size:22px;user-select:all')}>{num}</div></div>
      <a className="btn btn-primary" href={`tel:${String(num).replace(/[^0-9+]/g, '')}`} onClick={() => showToast(`Calling ${name}…`, 'phone')}><Ic n="phone" c="s" /> Call now</a>
      <button className="btn btn-text" onClick={closeSheet}>Not now</button>
    </div>,
  );
}

/** WhatsApp bot number (VITE_WHATSAPP_NUMBER, e.g. 919876543210). Unset → the WhatsApp option is hidden. */
const WA_NUMBER = String(import.meta.env.VITE_WHATSAPP_NUMBER || '').replace(/\D/g, '').replace(/^(\d{10})$/, '91$1');

export function helplineSheet(reason = '') {
  const { openSheet, showToast, closeSheet } = app();
  openSheet(
    <div className="stack" style={st('--g:14px')}>
      <div className="h-m">Talk to Across Assist</div>
      {reason && <p className="sm muted" style={{ margin: 0 }}>{reason}</p>}
      {HELP.lines.map((l) => (
        <a key={l} className="li" style={st('border:1px solid var(--line);border-radius:16px')} href={`tel:${l.replace(/-/g, '')}`} onClick={() => showToast(`Calling ${l}…`, 'phone')}>
          <span className="ico"><Ic n="phone" c="s" /></span>
          <div className="grow"><b className="mono" style={{ fontSize: 17 }}>{l}</b><div className="xs muted">Assistance / Queries</div></div>
          <Ic n="right" c="s chev" />
        </a>
      ))}
      {WA_NUMBER && (
        <a className="li" style={st('border:1px solid var(--line);border-radius:16px')} href={`https://wa.me/${WA_NUMBER}?text=${encodeURIComponent('Hi')}`} target="_blank" rel="noopener noreferrer">
          <span className="ico" style={st('background:#E3F7EA;color:#128C4A')}><Ic n="msg" c="s" /></span>
          <div className="grow"><b style={{ fontSize: 16 }}>Chat on WhatsApp</b><div className="xs muted">Request help, track your case or talk to an agent</div></div>
          <Ic n="right" c="s chev" />
        </a>
      )}
      <div className="row xs muted" style={st('--g:8px')}><Ic n="mail" c="xs" /><span>{HELP.email}</span></div>
      <button className="btn btn-ghost" onClick={closeSheet}>Close</button>
    </div>,
  );
}

export function vcrfPending() {
  const { openSheet, closeSheet } = app();
  openSheet(
    <div className="empty" style={{ padding: '12px 4px' }}>
      <div className="eic o"><Ic n="clock" c="l" /></div>
      <div className="h-m">Your VCRF is being prepared</div>
      <p className="sm muted" style={{ margin: 0 }}>It's created from the partner's checklist, photos and sign-offs. We'll notify you as soon as it's ready.</p>
      <button className="btn btn-primary" style={{ marginTop: 8 }} onClick={closeSheet}>OK, notify me</button>
    </div>,
  );
}

/* ---------------- payment ---------------- */
export const PAY_METHODS = [
  { k: 'gpay', l: 'Google Pay', c: '#1A73E8', t: 'G' },
  { k: 'phonepe', l: 'PhonePe', c: '#5F259F', t: 'Pe' },
  { k: 'paytm', l: 'Paytm', c: '#00B9F1', t: 'P' },
  { k: 'upi', l: 'Other UPI ID', c: '#3A4457', t: 'UPI' },
  { k: 'card', l: 'Debit / credit card', c: '#0B1220', t: '▭' },
];

/**
 * Opens the UPI-first payment sheet. `charge(methodKey)` must call the API and resolve to { txn, method }.
 * `onPaid(result)` runs after the sheet closes.
 */
export function paySheet({ amount, label, charge, onPaid }) {
  app().openSheet(<PaySheet amount={amount} label={label} charge={charge} onPaid={onPaid} />);
}

function PaySheet({ amount, label, charge, onPaid }) {
  const [method, setMethod] = useState('gpay');
  const [phase, setPhase] = useState('choose'); // choose | paying | failed
  const [err, setErr] = useState('');
  const { closeSheet, showToast } = useApp.getState();
  const m = PAY_METHODS.find((x) => x.k === method);

  async function pay() {
    setPhase('paying');
    try {
      const [res] = await Promise.all([charge(method), new Promise((r) => setTimeout(r, 1600))]);
      closeSheet();
      showToast(`Payment successful · ${inr(amount)}`);
      onPaid(res);
    } catch (e) {
      setErr(e.message);
      setPhase('failed');
    }
  }

  if (phase === 'paying') {
    return (
      <div className="empty" style={{ padding: '16px 0' }}>
        <Spin style={st('width:44px;height:44px;border-width:4px;color:var(--blue)')} />
        <div className="h-m">{m.k === 'card' ? 'Confirming your card payment' : `Approve ${inr(amount)} in ${m.l}`}</div>
        <p className="sm muted" style={{ margin: 0 }}>Please don't close the app. This takes a few seconds.</p>
      </div>
    );
  }
  if (phase === 'failed') {
    return (
      <div className="stack" style={st('--g:12px')}>
        <div className="empty" style={{ padding: '4px 0' }}><div className="eic r"><Ic n="alert" c="l" /></div><div className="h-m">Payment didn't go through</div><p className="sm muted" style={{ margin: 0 }}>{err || 'No money was taken. If your account was debited, it will be refunded automatically.'}</p></div>
        <button className="btn btn-primary" onClick={() => setPhase('choose')}>Try again</button>
        <button className="btn btn-ghost" onClick={() => { setMethod('card'); setPhase('choose'); }}>Use another method</button>
        <button className="btn btn-text" onClick={() => helplineSheet("Payment not working? Call us and we'll help you get assistance.")}><Ic n="phone" c="s" /> Call us</button>
      </div>
    );
  }
  return (
    <div className="stack" style={st('--g:12px')}>
      <div><div className="xs muted">{label}</div><div className="h-l num">Pay {inr(amount)}</div></div>
      <div className="stack" role="radiogroup" style={st('--g:8px')}>
        {PAY_METHODS.map((x) => (
          <label key={x.k} className={cx('pay-opt', method === x.k && 'on')}>
            <input type="radio" name="pm" value={x.k} checked={method === x.k} onChange={() => setMethod(x.k)} style={st('width:20px;height:20px;accent-color:var(--blue)')} />
            <span className="pm" style={{ background: x.c }}>{x.t}</span>
            <b className="grow" style={{ fontSize: 15.5 }}>{x.l}</b>
            {x.k === 'gpay' && <span className="xs muted">Last used</span>}
          </label>
        ))}
      </div>
      <div className="row xs muted" style={st('--g:8px')}><Ic n="lock" c="xs" /><span>Secure payment. Across Assist never stores your card or UPI PIN.</span></div>
      <button className="btn btn-primary" onClick={pay}>Pay {inr(amount)}</button>
      <button className="btn btn-text" onClick={closeSheet}>Cancel</button>
    </div>
  );
}

/* ---------------- documents ---------------- */
export function DocCard({ thumb, title, sub, onClick, state = 'ready' }) {
  const t = state === 'ready'
    ? (thumb ? <img src={thumb} alt="" /> : <div className="gen"><Ic n="docCheck" c="s" /></div>)
    : <div className="gen">{state === 'generating' ? <Spin style={st('width:18px;height:18px;color:var(--orange)')} /> : <Ic n="clock" c="s" />}</div>;
  const right = state === 'ready' ? <span className="pill-btn" style={{ pointerEvents: 'none' }}>View</span> : state === 'generating' ? <span className="badge b-warn">Preparing</span> : <span className="badge b-grey">Not available</span>;
  return (
    <button className="doc-card tap" onClick={state === 'ready' ? onClick : vcrfPending}>
      <div className="doc-thumb">{t}</div>
      <div className="grow"><b style={{ fontSize: 15 }}>{title}</b><div className="xs muted">{sub}</div></div>
      {right}
    </button>
  );
}

export function Acc({ q, children }) {
  return (
    <details className="acc"><summary><span>{q}</span><Ic n="right" c="s" /></summary><div className="ab">{children}</div></details>
  );
}
