/**
 * Framework-agnostic Leaflet controller shared by the three apps.
 * Markers are styled to match the prototypes' vector map (blue customer dot, orange partner, ink drop flag).
 */
import L from 'leaflet';
import { IP } from './icons.js';

// Tile provider. Default: OpenStreetMap standard tiles (fine for development and pilots).
// For production traffic set VITE_MAP_TILE_URL (+ VITE_MAP_ATTRIBUTION) to a provider with an SLA,
// e.g. MapTiler / Stadia / Mapbox raster tiles with your key.
const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};
const TILE = ENV.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTR = ENV.VITE_MAP_ATTRIBUTION || '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const svg = (name, color = '#0B1220') =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${IP[name] || ''}</svg>`;

export const MARKERS = {
  me: (pulse) => L.divIcon({ className: 'mk', iconSize: [30, 30], iconAnchor: [15, 15], html: `<span class="mk-me ${pulse ? 'radar' : ''}"><i></i></span>` }),
  partner: (icon = 'tow') => L.divIcon({ className: 'mk', iconSize: [36, 36], iconAnchor: [18, 18], html: `<span class="mk-partner">${svg(icon)}</span>` }),
  vendorBlue: (icon = 'tow') => L.divIcon({ className: 'mk', iconSize: [36, 36], iconAnchor: [18, 18], html: `<span class="mk-partner blue">${svg(icon, '#fff')}</span>` }),
  incident: (dim) => L.divIcon({ className: 'mk', iconSize: [30, 38], iconAnchor: [15, 36], html: `<span class="mk-pin ${dim ? 'dim' : ''}"><svg viewBox="0 0 30 38" width="30" height="38"><path d="M15 37C6 26 1 20 1 13a14 14 0 0 1 28 0c0 7-5 13-14 24z" fill="currentColor" stroke="#fff" stroke-width="2.5"/><path d="M15 6v8M15 19v.5" stroke="#0B1220" stroke-width="3" stroke-linecap="round"/></svg></span>` }),
  drop: () => L.divIcon({ className: 'mk', iconSize: [30, 30], iconAnchor: [15, 15], html: `<span class="mk-drop"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"><path d="M7 21V4h10l-3 4 3 4H7"/></svg></span>` }),
  depot: () => L.divIcon({ className: 'mk', iconSize: [24, 24], iconAnchor: [12, 12], html: `<span class="mk-depot">${svg('home', '#5F6B80')}</span>` }),
  dot: (color, label) => L.divIcon({ className: 'mk', iconSize: [16, 16], iconAnchor: [8, 8], html: `<span class="mk-dot" style="background:${color}" title="${label || ''}"></span>` }),
};

export function createMap(el, { center = [28.4595, 77.0266], zoom = 13, interactive = true, onTileFail } = {}) {
  const map = L.map(el, {
    zoomControl: false,
    attributionControl: true,
    dragging: interactive,
    scrollWheelZoom: interactive,
    touchZoom: interactive,
    doubleClickZoom: interactive,
    boxZoom: false,
    keyboard: false,
    fadeAnimation: true,
  }).setView(center, zoom);
  map.attributionControl.setPrefix(false);
  let fails = 0;
  L.tileLayer(TILE, { attribution: ATTR, maxZoom: 19 })
    .on('tileerror', () => {
      if (++fails === 6) onTileFail?.();
    })
    .addTo(map);
  return map;
}

/** Keeps a named set of markers/lines in sync with plain data. */
export class Layers {
  constructor(map) {
    this.map = map;
    this.items = new Map();
  }
  marker(key, ll, icon, opts = {}) {
    if (!ll || ll.lat == null) return this.remove(key);
    const cur = this.items.get(key);
    if (cur && cur instanceof L.Marker) {
      cur.setLatLng([ll.lat, ll.lng]);
      if (opts.iconKey && cur._iconKey !== opts.iconKey) {
        cur.setIcon(icon());
        cur._iconKey = opts.iconKey;
      }
      return cur;
    }
    this.remove(key);
    const m = L.marker([ll.lat, ll.lng], { icon: icon(), draggable: !!opts.draggable, keyboard: false, zIndexOffset: opts.z || 0 });
    m._iconKey = opts.iconKey;
    if (opts.title) m.bindTooltip(opts.title, { direction: 'top', offset: [0, -14] });
    if (opts.onClick) m.on('click', opts.onClick);
    if (opts.onDragEnd) m.on('dragend', () => opts.onDragEnd(m.getLatLng()));
    m.addTo(this.map);
    this.items.set(key, m);
    return m;
  }
  line(key, points, style) {
    const pts = (points || []).filter((p) => p && p.lat != null).map((p) => [p.lat, p.lng]);
    if (pts.length < 2) return this.remove(key);
    const cur = this.items.get(key);
    if (cur && cur instanceof L.Polyline) {
      cur.setLatLngs(pts);
      cur.setStyle(style);
      return cur;
    }
    this.remove(key);
    const l = L.polyline(pts, { interactive: false, lineCap: 'round', lineJoin: 'round', ...style }).addTo(this.map);
    this.items.set(key, l);
    return l;
  }
  remove(key) {
    const cur = this.items.get(key);
    if (cur) {
      cur.remove();
      this.items.delete(key);
    }
    return null;
  }
  keep(keys) {
    for (const k of [...this.items.keys()]) if (!keys.has(k)) this.remove(k);
  }
  fit(points, { padding = [40, 40], maxZoom = 16 } = {}) {
    const pts = points.filter((p) => p && p.lat != null).map((p) => [p.lat, p.lng]);
    if (!pts.length || this.dead) return;
    // The container may have just been laid out — measure it before computing the zoom.
    this.map.invalidateSize({ animate: false });
    // No animation: an in-flight pan/zoom on an unmounting map throws `_leaflet_pos` errors.
    if (pts.length === 1) this.map.setView(pts[0], Math.min(maxZoom, Math.max(this.map.getZoom(), 15)), { animate: false });
    else this.map.fitBounds(L.latLngBounds(pts), { padding, maxZoom, animate: false });
  }
  destroy() {
    this.dead = true;
    try {
      this.map.stop();
      this.map.off();
      this.map.remove();
    } catch {
      /* already gone */
    }
  }
}

/**
 * Street route [[lat,lng]…] trimmed to what's left from the vehicle's position:
 * [vehicle, nearest route vertex onwards…]. Falls back to a straight line when there's no route.
 */
export function remainingPath(route, pos, target) {
  const pts = route?.points;
  if (!pts?.length) return [pos, target].filter(Boolean);
  if (!pos) return pts.map(([lat, lng]) => ({ lat, lng }));
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const d = (pts[i][0] - pos.lat) ** 2 + ((pts[i][1] - pos.lng) * Math.cos((pos.lat * Math.PI) / 180)) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return [pos, ...pts.slice(best + 1).map(([lat, lng]) => ({ lat, lng }))];
}
export const routePoints = (route) => (route?.points || []).map(([lat, lng]) => ({ lat, lng }));

export { L };
