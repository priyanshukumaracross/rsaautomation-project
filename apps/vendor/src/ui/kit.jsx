import { useEffect, useRef, useState } from 'react';
import { IP } from '@rsa/shared/icons';
import { CANCEL, FLOW } from '@rsa/shared';
import { useV, myCase } from '../store.js';
import { LOC, getLang, setLangValue } from '../lib/i18n.js';
import logo from '../assets/logo.png';

export { logo };

/* ---------------- helpers ---------------- */
const styleCache = new Map();
export function st(css) {
  if (!css) return undefined;
  if (styleCache.has(css)) return styleCache.get(css);
  const o = {};
  for (const decl of css.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const k = decl.slice(0, i).trim();
    if (!k) continue;
    o[k.startsWith('--') ? k : k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = decl.slice(i + 1).trim();
  }
  styleCache.set(css, o);
  return o;
}
export const cx = (...a) => a.filter(Boolean).join(' ');
export const V = () => useV.getState();

export const MIN = 60000;
export const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
export const cd = (ms) => {
  ms = Math.max(0, ms);
  const s = Math.ceil(ms / 1000);
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
};
export const fT = (ts) => (ts ? new Date(ts).toLocaleTimeString(LOC(), { hour: 'numeric', minute: '2-digit', hour12: true }) : '');
export function fD(ts) {
  const d = new Date(ts);
  const t = new Date();
  const y = new Date(Date.now() - DAY);
  const hi = getLang() === 'hi';
  if (d.toDateString() === t.toDateString()) return hi ? 'आज' : 'Today';
  if (d.toDateString() === y.toDateString()) return hi ? 'कल' : 'Yesterday';
  return d.toLocaleDateString(LOC(), { day: 'numeric', month: 'short' });
}
export const fDT = (ts) => (ts ? `${fD(ts)}, ${fT(ts)}` : '');
export function fDur(ms) {
  if (ms == null || Number.isNaN(ms)) return '—';
  const hi = getLang() === 'hi';
  const H = hi ? ' घं' : 'h', M = hi ? ' मि' : 'm', Sx = hi ? ' से' : 's';
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  if (m >= 60) return `${Math.floor(m / 60)}${H} ${m % 60}${M}`;
  return m ? `${m}${M} ${pad(s % 60)}${Sx}` : `${s}${Sx}`;
}
export const startOfDay = (ts) => {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
export const usDT = (ts) => (ts ? new Date(ts).toLocaleString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }).replace(',', '') : '');
export const maskLast3 = (m) => 'XXXXXX' + String(m).replace(/\D/g, '').slice(-3);
export const mapsQ = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
export const gmapsUrl = (loc) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(loc?.ll || `${loc?.l1}, ${loc?.l2}`)}&travelmode=driving`;

/** Re-renders every `ms` — drives countdowns. */
export function useNow(ms = 500) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(i);
  }, [ms]);
  return now;
}

/* ---------------- primitives ---------------- */
export function Ic({ n, c = '' }) {
  return <svg className={`i ${c}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: IP[n] || '' }} />;
}
export const Plate = ({ reg }) => <span className="plate"><span className="ind">IND</span><span className="no">{reg}</span></span>;
export const Spin = ({ style }) => <span className="spin" style={style} />;

export function statusLabel(c) {
  if (c.status === 'offered') return 'Awaiting acceptance';
  if (c.status === 'cancelled') return CANCEL[c.cancel]?.t || 'Cancelled';
  if (c.status === 'assigned') return 'Case accepted';
  return FLOW.find((f) => f.k === c.status)?.t || c.status;
}
export function StatusBadge({ c }) {
  const m = {
    offered: ['b-warn b-live', 'Awaiting acceptance'],
    accepted: ['b-warn', 'Awaiting dispatch'],
    completed: ['b-ok', 'Completed'],
    cancelled: [['rejected', 'customer', 'released', 'revoked'].includes(c.cancel) ? 'b-grey' : 'b-bad', c.cancel === 'rejected' ? 'Rejected' : c.cancel === 'customer' ? 'Cancelled' : c.cancel === 'released' ? 'Released' : 'Reassigned'],
  };
  const [cls, t] = m[c.status] || ['b-blue b-live', statusLabel(c)];
  return <span className={`badge ${cls}`}>{t}</span>;
}

export function LangSwitch({ cls = '', short }) {
  const [, force] = useState(0);
  const lang = getLang();
  const setLang = (l) => {
    setLangValue(l);
    force((x) => x + 1);
    V().set({ lang: l });
    V().closeSheet();
    V().showToast(l === 'hi' ? 'भाषा बदलकर हिंदी कर दी गई' : 'Language changed to English', 'check');
  };
  return (
    <div className={`lang-sw ${cls}`} role="radiogroup" aria-label="Language">
      <button role="radio" aria-checked={lang === 'en'} aria-label="English" className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>{short ? 'EN' : 'English'}</button>
      <button role="radio" aria-checked={lang === 'hi'} aria-label="हिंदी" className={lang === 'hi' ? 'on' : ''} onClick={() => setLang('hi')} lang="hi">{short ? 'हिं' : 'हिंदी'}</button>
    </div>
  );
}

/* ---------------- overlays ---------------- */
export function SheetHost() {
  const sheet = useV((s) => s.sheet);
  const close = useV((s) => s.closeSheet);
  if (!sheet) return null;
  return (
    <>
      <div className="scrim" id="scrim" onClick={close} />
      <div className="bsheet" id="bsheet" role="dialog" aria-modal="true" key={sheet.key}>{sheet.node}</div>
    </>
  );
}

export function ToastHost() {
  const toast = useV((s) => s.toast);
  const screen = useV((s) => s.screen);
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!toast) return;
    setShown(toast);
    const t = setTimeout(() => setShown(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);
  if (!shown) return null;
  const raised = ['job', 'vcrf', 'login'].includes(screen);
  return <div className="toast" role="status" key={shown.key} style={raised ? { bottom: 'calc(96px + env(safe-area-inset-bottom,0px))' } : undefined}><Ic n={shown.icon} c="s" /><span>{shown.msg}</span></div>;
}

export function BannerHost() {
  const banner = useV((s) => s.banner);
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!banner) return;
    setShown(banner);
    const t = setTimeout(() => setShown(null), 5200);
    return () => clearTimeout(t);
  }, [banner]);
  if (!shown) return null;
  return (
    <div className={cx('banner', (shown.kind === 'warn' || shown.kind === 'bad') && 'urgent')} role="status" key={shown.key}
      onClick={() => { setShown(null); if (shown.caseId) openCase(shown.caseId); }}>
      <div className="bi"><img src={logo} alt="" /></div>
      <div className="bt"><small>Across Assist Partner · now</small><b>{shown.title}</b><span>{shown.body}</span></div>
    </div>
  );
}

export function openCase(id) {
  const s = V();
  const c = myCase(s, id);
  if (!c) return;
  const active = ['offered', 'accepted', 'dispatched', 'enroute', 'reached', 'todrop', 'atdrop'].includes(c.status);
  s.go(active || s.ui.justDone === id ? 'job' : 'case', { id });
}

/* ---------------- swipe to confirm ---------------- */
export function Swipe({ label, green, onConfirm }) {
  const ref = useRef(null);
  const knob = useRef(null);
  const fill = useRef(null);
  const drag = useRef({ sx: null, dx: 0, moved: false });
  const max = () => (ref.current ? ref.current.clientWidth - 64 : 200);
  const reset = () => {
    knob.current.style.transition = 'transform .25s';
    fill.current.style.transition = 'width .25s';
    knob.current.style.transform = '';
    fill.current.style.width = '0';
  };
  return (
    <div ref={ref} className={cx('swipe', green && 'green')} tabIndex={0} role="button" aria-label={`Swipe to update status: ${label}`}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onConfirm(); } }}>
      <div className="fill" ref={fill} />
      <div className="lbl">{label}</div>
      <div className="knob" ref={knob}
        onPointerDown={(e) => { drag.current = { sx: e.clientX, dx: 0, moved: false }; knob.current.setPointerCapture(e.pointerId); knob.current.style.transition = 'none'; fill.current.style.transition = 'none'; }}
        onPointerMove={(e) => { const d = drag.current; if (d.sx == null) return; d.dx = Math.max(0, Math.min(max(), e.clientX - d.sx)); if (d.dx > 4) d.moved = true; knob.current.style.transform = `translateX(${d.dx}px)`; fill.current.style.width = d.dx + 58 + 'px'; }}
        onPointerUp={() => {
          const d = drag.current;
          if (d.sx == null) return;
          d.sx = null;
          if (d.dx >= max() * 0.82) {
            knob.current.style.transition = 'transform .25s';
            knob.current.style.transform = `translateX(${max()}px)`;
            fill.current.style.width = '100%';
            setTimeout(() => { onConfirm(); reset(); }, 180);
          } else {
            reset();
            if (!d.moved) {
              ref.current.classList.remove('hint');
              void ref.current.offsetWidth;
              ref.current.classList.add('hint');
              V().showToast('Swipe the button to the right to confirm.', 'right');
            }
          }
        }}
        onPointerCancel={() => { drag.current.sx = null; reset(); }}
      ><Ic n="right" /></div>
    </div>
  );
}

/* ---------------- signature pad ---------------- */
export function SigBox({ label, value, onChange, reuse }) {
  const cv = useRef(null);
  useEffect(() => {
    const el = cv.current;
    const r = el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    el.width = r.width * dpr;
    el.height = r.height * dpr;
    const ctx = el.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1A3FB8';
    if (value) {
      const im = new Image();
      im.onload = () => ctx.drawImage(im, 0, 0, r.width, r.height);
      im.src = value;
    }
  }, [value == null]); // eslint-disable-line react-hooks/exhaustive-deps
  const st0 = useRef({ draw: false, last: null });
  const pos = (e) => {
    const b = cv.current.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  return (
    <div className="field">
      <label>{label} *</label>
      <div className={cx('sig', value && 'ok')}>
        <canvas ref={cv} aria-label={`${label} pad`} style={{ touchAction: 'none' }}
          onPointerDown={(e) => { st0.current = { draw: true, last: pos(e) }; cv.current.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { const s = st0.current; if (!s.draw) return; const p = pos(e); const ctx = cv.current.getContext('2d'); ctx.beginPath(); ctx.moveTo(s.last.x, s.last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); s.last = p; }}
          onPointerUp={() => { if (!st0.current.draw) return; st0.current.draw = false; onChange(cv.current.toDataURL('image/png')); }}
          onPointerCancel={() => { st0.current.draw = false; }} />
        <span className="ph">{value ? 'Signed ✓' : 'Sign inside the box'}</span>
        <button className="clr" type="button" onClick={() => { const c = cv.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); onChange(null); }}>Clear</button>
      </div>
      {reuse && !value && <button className="link" type="button" style={st('align-self:flex-start;font-size:13.5px')} onClick={() => onChange(reuse)}>Use signature captured earlier</button>}
    </div>
  );
}
