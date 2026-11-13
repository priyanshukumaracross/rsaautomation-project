import { useEffect, useRef, useState } from 'react';
import { IP } from '@rsa/shared/icons';
import { createMap, Layers, MARKERS } from '@rsa/shared/livemap';
import { useCrm } from './store.js';

export function Ic({ n, c = '' }) {
  return <svg className={`i ${c}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: IP[n] || '' }} />;
}
export const cx = (...a) => a.filter(Boolean).join(' ');

export const STATUS = {
  searching: { t: 'Searching', cls: 'b-or b-live', color: '#FF8B26' },
  attention: { t: 'No partner — action needed', cls: 'b-bad b-live', color: '#C0262D' },
  assigned: { t: 'Accepted', cls: 'b-pur', color: '#6B4BD8' },
  dispatched: { t: 'Dispatched', cls: 'b-blue', color: '#1363DF' },
  enroute: { t: 'En route', cls: 'b-blue b-live', color: '#1363DF' },
  reached: { t: 'At incident', cls: 'b-blue', color: '#0B4BB3' },
  todrop: { t: 'Towing to drop', cls: 'b-blue b-live', color: '#0B1220' },
  atdrop: { t: 'At drop', cls: 'b-blue', color: '#0B1220' },
  completed: { t: 'Completed', cls: 'b-ok', color: '#0E7A55' },
  cancelled: { t: 'Cancelled', cls: 'b-grey', color: '#97A3B6' },
};
export const statusKey = (c) => (c.status === 'searching' && c.needsAttention ? 'attention' : c.status);
export const StatusBadge = ({ c }) => {
  const s = STATUS[statusKey(c)] || STATUS.searching;
  const offered = c.status === 'searching' && c.assignment?.status === 'offered';
  return <span className={`badge ${s.cls}`}>{offered ? `Offered · ${c.assignment.vendorId}` : s.t}</span>;
};

const pad = (n) => String(n).padStart(2, '0');
export const fTime = (v) => (v ? new Date(v).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
export const fTimeS = (v) => (v ? new Date(v).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '');
export const fDT = (v) => {
  if (!v) return '';
  const d = new Date(v);
  return `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const ago = (v) => {
  if (!v) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
export const dur = (sec) => {
  if (sec == null) return '—';
  const m = Math.floor(sec / 60);
  return m ? `${m}m ${pad(Math.round(sec % 60))}s` : `${Math.round(sec)}s`;
};

export function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => {
    const i = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(i);
  }, [ms]);
}

export function Toast() {
  const t = useCrm((s) => s.toast);
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!t) return;
    setShown(t);
    const x = setTimeout(() => setShown(null), 3500);
    return () => clearTimeout(x);
  }, [t]);
  return shown ? <div className={cx('toast', shown.kind === 'bad' && 'bad')} key={shown.key}>{shown.msg}</div> : null;
}

export function Modal({ onClose, children }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}

/**
 * Operations map. `items` = [{ key, ll, icon, title, onClick, z }], `lines` = [{ key, points, style }].
 * Refits only when `fitKey` changes.
 */
export function OpsMap({ items = [], lines = [], fitKey, fitPoints, style, maxZoom = 15 }) {
  const el = useRef(null);
  const ref = useRef(null);
  const lastFit = useRef(null);
  useEffect(() => {
    const map = createMap(el.current, { zoom: 11 });
    lastFit.current = null; // a fresh map (e.g. StrictMode remount) must be fitted again
    ref.current = new Layers(map);
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      ref.current?.destroy();
    };
  }, []);
  useEffect(() => {
    const L = ref.current;
    if (!L) return;
    const keep = new Set();
    for (const it of items) {
      keep.add(it.key);
      L.marker(it.key, it.ll, it.icon, { iconKey: it.iconKey, title: it.title, onClick: it.onClick, z: it.z });
    }
    for (const ln of lines) {
      keep.add(ln.key);
      L.line(ln.key, ln.points, ln.style);
    }
    L.keep(keep);
    if (fitKey !== lastFit.current) {
      lastFit.current = fitKey;
      const pts = (fitPoints || items.map((i) => i.ll)).filter(Boolean);
      if (pts.length) L.fit(pts, { padding: [50, 50], maxZoom });
    }
  });
  return <div ref={el} style={{ position: 'absolute', inset: 0, ...style }} />;
}

export { MARKERS };

/* ---------------- partner position (assigned vendor) ---------------- */
/** The partner currently holding a case: offered, accepted or working. */
export function assignedVendorId(c) {
  if (c.vendor?.id) return c.vendor.id;
  return c.assignment && ['offered', 'accepted', 'active'].includes(c.assignment.status) ? c.assignment.vendorId : null;
}

/**
 * Where that partner is right now: the trip GPS once dispatched, otherwise the partner's own live position
 * (the app shares it every 10 s while online). Falls back to the depot when there is no GPS.
 */
export function partnerPosition(c, vendors) {
  const vid = assignedVendorId(c);
  if (!vid) return null;
  if (c.partnerLoc?.lat != null && !['searching', 'assigned'].includes(c.status)) {
    return { vid, ll: { lat: c.partnerLoc.lat, lng: c.partnerLoc.lng }, at: c.partnerLoc.at, sim: c.partnerLoc.source === 'sim', trip: true };
  }
  const v = vendors[vid];
  if (!v || v.lat == null) return { vid, ll: null, at: null };
  return { vid, ll: { lat: v.lat, lng: v.lng }, at: v.lastSeenAt, depot: !v.lastSeenAt, org: v.org, online: v.online };
}

/** GPS freshness: Live ≤ 30 s · Recent ≤ 2 min · Stale · No GPS (depot). */
export function GpsBadge({ pos }) {
  if (!pos) return <span className="muted">—</span>;
  if (!pos.ll) return <span className="badge b-grey nodot">Unknown</span>;
  if (pos.depot || !pos.at) return <span className="badge b-grey nodot" title="No GPS from the partner app — showing the depot">No GPS · depot</span>;
  const s = Math.max(0, Math.round((Date.now() - new Date(pos.at).getTime()) / 1000));
  const cls = s <= 30 ? 'b-ok b-live' : s <= 120 ? 'b-warn' : 'b-bad';
  const t = s <= 30 ? 'Live' : s <= 120 ? 'Recent' : 'Stale';
  return <span className={`badge ${cls}`} title={`Last GPS ${new Date(pos.at).toLocaleTimeString('en-IN')}`}>{t} · {ago(pos.at)}{pos.sim ? ' · sim' : ''}</span>;
}

/** Click or drag to place a point. `value` = {lat,lng} | null. */
export function MapPicker({ value, onChange, height = 300 }) {
  const el = useRef(null);
  const ref = useRef(null);
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    const map = createMap(el.current, { center: value ? [value.lat, value.lng] : [28.4595, 77.0266], zoom: value ? 15 : 11 });
    ref.current = new Layers(map);
    map.on('click', (e) => cb.current({ lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) }));
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      ref.current?.destroy();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const L = ref.current;
    if (!L) return;
    if (!value) return void L.remove('pin');
    const isNew = !L.items.has('pin');
    L.marker('pin', value, MARKERS.depot, { draggable: true, onDragEnd: (ll) => cb.current({ lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) }), z: 500 });
    if (isNew) L.map.setView([value.lat, value.lng], Math.max(L.map.getZoom(), 15), { animate: false });
  }, [value?.lat, value?.lng]);
  return (
    <div style={{ position: 'relative', height, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--line-2)', isolation: 'isolate' }}>
      <div ref={el} style={{ position: 'absolute', inset: 0, cursor: 'crosshair' }} />
      {!value && <div style={{ position: 'absolute', left: 12, bottom: 12, zIndex: 600, background: 'rgba(255,255,255,.95)', borderRadius: 10, padding: '6px 10px', fontSize: 12.5, fontWeight: 700, boxShadow: 'var(--sh-2)' }}>Click the map to pin the depot</div>}
    </div>
  );
}
