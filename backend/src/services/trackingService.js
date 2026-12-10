/**
 * Live location from the partner app.
 * Each ping:
 *  1. updates the partner's position
 *  2. movement watchdog — first fix after dispatch becomes the origin; moving ≥ MOVE_THRESHOLD_M marks the
 *     vehicle as moving (and flips "Vehicle dispatched" → "On the way" automatically)
 *  3. street-route progress — remaining road km + ETA along the stored route; re-routes when the driver
 *     leaves it or the route is stale
 *  4. GPS trail (throttled) + realtime push to the customer, the CRM and the partner's other devices
 */
import { db, json } from '../db/index.js';
import { config } from '../config.js';
import { EVENTS, haversineKm, etaMinutes, SLA } from '@rsa/shared';
import { toCustomer, toCrm, toVendor } from '../realtime/hub.js';
import { withOutbox } from './outbox.js';
import { route, progress } from './routeService.js';
import { log } from '../lib/logger.js';

const TRAIL_EVERY_MS = 5000;
const CRM_VENDOR_EVERY_MS = 2000;
const CASES_CACHE_MS = 2000; // a partner's active cases, re-read at most every 2 s
const casesCache = new Map();
/** Drop the cached case list (call after a status change so the next ping sees it). */
export const invalidateVendorCases = (vendorId) => casesCache.delete(vendorId);
const ROUTE_MIN_GAP_MS = 20_000; // never re-route a case more often than this
const ROUTE_MAX_AGE_MS = 120_000; // refresh traffic-adjusted ETA every couple of minutes
const lastTrail = new Map();
const lastCrm = new Map();
const lastRoute = new Map();
const routing = new Set();

const targetFor = (c) => (['dispatched', 'enroute'].includes(c.status) ? c.incident : c.status === 'todrop' ? c.drop_loc : null);
const legFor = (c) => (c.status === 'todrop' ? 'drop' : 'incident');

function push(c, payload) {
  toCustomer(c.customer_id, EVENTS.CASE_LOCATION, payload);
  toCrm(EVENTS.CASE_LOCATION, payload);
  if (c.vendor_id) toVendor(c.vendor_id, EVENTS.CASE_LOCATION, payload);
}

/** Recomputes the partner's street route to the current destination and pushes it to every app. */
export async function refreshPartnerRoute(caseId, { force = false } = {}) {
  if (routing.has(caseId)) return;
  if (!force && Date.now() - (lastRoute.get(caseId) || 0) < ROUTE_MIN_GAP_MS) return;
  routing.add(caseId);
  lastRoute.set(caseId, Date.now());
  try {
    const c = await db.one('SELECT id, status, customer_id, vendor_id, incident, drop_loc, drop_route, partner_loc FROM cases WHERE id = $1', [caseId]);
    // The incident → drop route was a straight-line fallback (router down at booking time): try the roads again.
    if (c?.drop_route?.source === 'air' && c.drop_loc && !c.drop_loc.tbd) {
      const dr = await route(c.incident, c.drop_loc);
      if (dr?.source === 'osrm') await db.query('UPDATE cases SET drop_route = $2::jsonb WHERE id = $1', [caseId, json(dr)]);
    }
    const target = c && targetFor(c);
    if (!target || !c.partner_loc) return;
    const rt = await route(c.partner_loc, target);
    if (!rt) return;
    const pr = { to: legFor(c), ...rt, at: new Date().toISOString() };
    const upd = await db.one(
      `UPDATE cases SET partner_route = $2::jsonb, distance_km = $3, eta_min = $4 WHERE id = $1 AND status = $5 RETURNING id`,
      [caseId, json(pr), rt.km, rt.min, c.status],
    );
    if (upd) push(c, { caseId, loc: c.partner_loc, distanceKm: rt.km, eta: rt.min, status: c.status, route: pr });
  } catch (e) {
    log.warn('route refresh failed', e.message);
  } finally {
    routing.delete(caseId);
  }
}

export async function recordVendorLocation(vendorId, p) {
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false };
  const at = new Date().toISOString();
  const here = { lat, lng };
  const now = Date.now();
  // Push first, write after: the maps move as soon as the ping lands, DB latency doesn't delay them.
  if (now - (lastCrm.get(vendorId) || 0) > CRM_VENDOR_EVERY_MS) {
    lastCrm.set(vendorId, now);
    toCrm(EVENTS.CRM_VENDOR, { id: vendorId, lat, lng, lastSeenAt: at, partial: true });
  }
  const vendorWrite = db.query('UPDATE vendors SET last_lat = $2, last_lng = $3, last_seen_at = now() WHERE id = $1', [vendorId, lat, lng]);

  let cached = casesCache.get(vendorId);
  if (!cached || now - cached.at > CASES_CACHE_MS) {
    const rows = await db.many(
      `SELECT c.id, c.status, c.customer_id, c.vendor_id, c.incident, c.drop_loc, c.tow, c.times, c.partner_route,
              a.id AS assignment_id, a.origin_lat, a.origin_lng, a.moved_at
         FROM cases c JOIN assignments a ON a.id = c.assignment_id
        WHERE a.vendor_id = $1 AND a.status = 'active' AND c.status = ANY (ARRAY['dispatched','enroute','reached','todrop','atdrop'])`,
      [vendorId],
    );
    cached = { at: now, rows };
    casesCache.set(vendorId, cached);
  }
  const cases = cached.rows;
  for (const c of cases) {
    /* ---- movement watchdog ---- */
    if (!c.moved_at && ['dispatched', 'enroute'].includes(c.status)) {
      if (c.origin_lat == null) {
        // First fix after dispatch. Already at the customer? Then there's nothing to drive.
        const atCustomer = haversineKm(here, c.incident) <= SLA.GEOFENCE_KM;
        await db.query(
          `UPDATE assignments SET origin_lat = $2, origin_lng = $3, moved_at = CASE WHEN $4 THEN now() ELSE moved_at END WHERE id = $1 AND origin_lat IS NULL`,
          [c.assignment_id, lat, lng, atCustomer],
        );
        Object.assign(c, { origin_lat: lat, origin_lng: lng, moved_at: atCustomer ? at : null });
      } else if (haversineKm(here, { lat: c.origin_lat, lng: c.origin_lng }) * 1000 >= config.engine.moveThresholdM) {
        const moved = await withOutbox(async (tx, ob) => {
          const u = await tx.one(`UPDATE assignments SET moved_at = now() WHERE id = $1 AND moved_at IS NULL RETURNING id, stall_warned_at`, [c.assignment_id]);
          if (!u) return false;
          await ob.event(tx, { caseId: c.id, vendorId, type: 'vehicle.moving', detail: `Vehicle started moving${u.stall_warned_at ? ' (after a not-moving alarm)' : ''}`, tone: 'g' });
          ob.emit(() => toVendor(vendorId, EVENTS.VENDOR_ALARM, { type: 'moving', caseId: c.id }));
          ob.touchAssignment(c.assignment_id);
          return true;
        });
        // Driving without swiping "On the way"? Start the trip for them so the customer sees it.
        if (moved) {
          c.moved_at = at;
          invalidateVendorCases(vendorId);
        }
        if (moved && c.status === 'dispatched') {
          const { advanceCase } = await import('./caseService.js');
          await advanceCase(vendorId, c.id).catch((e) => log.warn('auto start trip failed', e.message));
          c.status = 'enroute';
        }
      }
    }

    /* ---- distance + ETA along the street route ---- */
    const target = targetFor(c);
    let km = ['reached', 'atdrop'].includes(c.status) ? 0 : null;
    let eta = km === 0 ? 0 : null;
    let needRoute = false;
    if (target) {
      const pr = c.partner_route && c.partner_route.to === legFor(c) ? progress(c.partner_route, here) : null;
      if (pr) {
        km = pr.km;
        eta = pr.min;
        needRoute = pr.offRoute || now - new Date(c.partner_route.at).getTime() > ROUTE_MAX_AGE_MS;
      } else {
        km = +(haversineKm(here, target) * 1.3).toFixed(1);
        eta = etaMinutes(km);
        needRoute = true;
      }
    }
    const loc = { lat, lng, at, accuracy: p.accuracy ?? null, heading: p.heading ?? null, speed: p.speed ?? null, source: p.simulated ? 'sim' : 'gps' };
    push(c, { caseId: c.id, loc, distanceKm: km, eta, status: c.status });
    await db.query('UPDATE cases SET partner_loc = $2::jsonb, distance_km = COALESCE($3, distance_km), eta_min = COALESCE($4, eta_min) WHERE id = $1', [c.id, json(loc), km, eta]);

    const key = `${c.id}:${vendorId}`;
    if (now - (lastTrail.get(key) || 0) >= TRAIL_EVERY_MS) {
      lastTrail.set(key, now);
      db.query(
        'INSERT INTO location_pings (case_id, vendor_id, lat, lng, accuracy, heading, speed) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [c.id, vendorId, lat, lng, p.accuracy ?? null, p.heading ?? null, p.speed ?? null],
      ).catch((e) => log.warn('trail insert failed', e.message));
    }
    if (needRoute) refreshPartnerRoute(c.id).catch(() => {});

    /* ---- arrival notice once per leg (the partner still confirms by swiping) ---- */
    const leg = c.status === 'enroute' ? 'near_incident' : c.status === 'todrop' ? 'near_drop' : null;
    if (leg && target && haversineKm(here, target) <= SLA.GEOFENCE_KM && !c.times?.[leg]) {
      await withOutbox(async (tx, ob) => {
        const upd = await tx.one(`UPDATE cases SET times = times || jsonb_build_object($2::text, now()) WHERE id = $1 AND NOT (times ? $2) RETURNING id`, [c.id, leg]);
        if (!upd) return;
        await ob.event(tx, { caseId: c.id, vendorId, type: 'geofence.enter', detail: leg === 'near_incident' ? 'arrived at incident' : 'arrived at drop', tone: 'g' });
        if (leg === 'near_incident') await ob.notify(tx, { audience: 'customer', recipient: c.customer_id, caseId: c.id, title: 'Your partner is almost there', body: 'Keep your phone handy.' });
      });
    }
  }
  await vendorWrite;
  return { ok: true, cases: cases.length };
}

export async function trail(caseId, limit = 2000) {
  return db.many('SELECT lat, lng, created_at AS at FROM location_pings WHERE case_id = $1 ORDER BY created_at LIMIT $2', [caseId, limit]);
}
