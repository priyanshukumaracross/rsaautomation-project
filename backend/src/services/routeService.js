/**
 * Street routing via an OSRM-compatible server (config.routing.url).
 *  - route(from, to)        → road distance, traffic-adjusted ETA and the street polyline
 *  - roadDistances(srcs, to) → one request for many partners (used to rank candidates by road distance)
 *  - progress(route, pos)    → remaining distance/ETA along a stored route, without a network call
 * Every call degrades to a straight-line estimate (× 1.3) if routing is off, slow or failing,
 * so dispatch never blocks on the router.
 */
import { config } from '../config.js';
import { haversineKm, etaMinutes } from '@rsa/shared';
import { log } from '../lib/logger.js';

const TIMEOUT_MS = 4000;
const GAP_MS = 250; // be polite to the public demo server
const cache = new Map();
const TTL = 10 * 60_000;
let chain = Promise.resolve();
let last = 0;
let failingUntil = 0;

const key = (pts) => pts.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join(';');
const valid = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
const r5 = (n) => Math.round(n * 1e5) / 1e5;

/** Serialises requests with a small gap; skips the router for a minute after repeated failures. */
function osrm(path) {
  if (!config.routing.enabled || Date.now() < failingUntil) return Promise.resolve(null);
  const run = async () => {
    const wait = Math.max(0, last + GAP_MS - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    try {
      const res = await fetch(`${config.routing.url}${path}`, { headers: { 'User-Agent': 'RSA-Claim-Automation/1.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`osrm ${res.status}`);
      const d = await res.json();
      if (d.code !== 'Ok') throw new Error(`osrm ${d.code}`);
      return d;
    } catch (e) {
      log.warn('routing failed — using straight-line estimate', e.message);
      failingUntil = Date.now() + 60_000;
      return null;
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

const minutes = (sec) => Math.max(1, Math.round((sec * config.routing.trafficFactor) / 60));

/** Douglas–Peucker on [lat,lng] points; tolerance in metres. Keeps every bend that matters on a street map. */
function simplify(pts, tolM = 3) {
  if (pts.length < 3) return pts;
  const k = 111_320;
  const cos = Math.cos((pts[0][0] * Math.PI) / 180);
  const xy = pts.map(([la, ln]) => [ln * k * cos, la * k]);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let far = -1;
    let farD = tolM;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * xy[i][0] - dx * xy[i][1] + bx * ay - by * ax) / len;
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function airRoute(from, to) {
  const km = +(haversineKm(from, to) * 1.3).toFixed(1);
  return { km, min: etaMinutes(km), points: [[r5(from.lat), r5(from.lng)], [r5(to.lat), r5(to.lng)]], source: 'air' };
}

export async function route(from, to) {
  if (!valid(from) || !valid(to)) return null;
  const k = key([from, to]);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const d = await osrm(`/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=false&steps=false`);
  const r = d?.routes?.[0];
  if (!r) return airRoute(from, to);
  const v = {
    km: +(r.distance / 1000).toFixed(1),
    min: minutes(r.duration),
    points: simplify(r.geometry.coordinates.map(([lng, lat]) => [r5(lat), r5(lng)])),
    source: 'osrm',
  };
  if (cache.size > 3000) cache.delete(cache.keys().next().value);
  cache.set(k, { at: Date.now(), v });
  return v;
}

/** Road distance from each source to one destination, in one request. Returns [{km, min}] aligned with sources. */
export async function roadDistances(sources, to) {
  const fallback = sources.map((s) => {
    const km = +(haversineKm(s, to) * 1.3).toFixed(1);
    return { km, min: etaMinutes(km), source: 'air' };
  });
  if (!sources.length || !valid(to)) return fallback;
  const coords = [to, ...sources].map((p) => `${p.lng},${p.lat}`).join(';');
  const idx = sources.map((_, i) => i + 1).join(';');
  const d = await osrm(`/table/v1/driving/${coords}?sources=${idx}&destinations=0&annotations=distance,duration`);
  if (!d?.distances) return fallback;
  return sources.map((_, i) => {
    const dist = d.distances[i]?.[0];
    const dur = d.durations?.[i]?.[0];
    return dist == null ? fallback[i] : { km: +(dist / 1000).toFixed(1), min: minutes(dur), source: 'osrm' };
  });
}

/**
 * Where is `pos` along a stored route? Remaining km/min from the nearest route vertex to the end.
 * `offRoute` is true when the vehicle has drifted > 400 m from the line (time to re-route).
 */
export function progress(rt, pos) {
  if (!rt?.points?.length || !valid(pos)) return null;
  const pts = rt.points.map(([lat, lng]) => ({ lat, lng }));
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const d = haversineKm(pos, pts[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  let rem = bestD;
  for (let i = best; i < pts.length - 1; i++) rem += haversineKm(pts[i], pts[i + 1]);
  const totalKm = rt.km || rem;
  const km = +Math.min(rem, totalKm + bestD).toFixed(1);
  const min = rt.km ? Math.max(1, Math.round((rt.min * km) / rt.km)) : etaMinutes(km);
  return { km, min, idx: best, offRoute: bestD > 0.4 };
}
