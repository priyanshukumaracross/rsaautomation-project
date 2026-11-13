/**
 * Partner (vendor) onboarding and maintenance from the CRM.
 *  - create: next free VND-#### id (or a chosen one), generated password returned ONCE, bcrypt at rest
 *  - update: profile, depot location, services, fleet types + fleet locations, status / availability
 *  - resetPassword: new generated password returned once, lockout cleared
 * Every change is audited (case_events) and pushed live to the CRM.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db, json } from '../db/index.js';
import { SERVICE_KEYS, CAPS, initials } from '@rsa/shared';
import { withOutbox } from './outbox.js';
import { forwardGeocode } from './geoService.js';
import { kick } from './dispatchEngine.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';

const CAP_KEYS = CAPS.map(([k]) => k);

/** Readable but strong: e.g. "Tow-7Kq4-mP9x" (no look-alike characters). */
export function generatePassword() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const pick = (n) => Array.from(crypto.randomBytes(n), (b) => A[b % A.length]).join('');
  return `Aa${pick(3)}-${pick(4)}-${crypto.randomInt(10, 99)}`;
}

export const VENDOR_DETAIL_COLS = `id, org, ini, owner, mobile, city, city_name, state, vtype, geo, zone, gst, since, rating, status, depot,
  services, caps, fleet_loc, base_lat, base_lng, online, last_lat, last_lng, last_seen_at, locked_until, created_at`;

export function vendorDetail(v) {
  return {
    id: v.id, org: v.org, ini: v.ini, owner: v.owner, mobile: v.mobile, cityName: v.city_name, city: v.city, state: v.state,
    vtype: v.vtype, geo: v.geo, zone: v.zone, gst: v.gst, since: v.since, rating: v.rating, status: v.status, depot: v.depot,
    services: v.services || [], caps: v.caps || [], fleetLoc: v.fleet_loc || {}, base: { lat: v.base_lat, lng: v.base_lng },
    online: v.online, last: v.last_lat != null ? { lat: v.last_lat, lng: v.last_lng, at: v.last_seen_at } : null,
    locked: !!(v.locked_until && new Date(v.locked_until) > new Date()), createdAt: v.created_at,
  };
}

export async function getVendor(id) {
  const v = await db.one(`SELECT ${VENDOR_DETAIL_COLS} FROM vendors WHERE id = $1`, [id]);
  if (!v) throw notFound('Partner not found.');
  return vendorDetail(v);
}

function checkLists(b) {
  if (b.services && b.services.some((s) => !SERVICE_KEYS.includes(s))) throw badRequest('Unknown service in the list.');
  if (b.caps && b.caps.some((c) => !CAP_KEYS.includes(c))) throw badRequest('Unknown fleet type in the list.');
  if (b.services && !b.services.length) throw badRequest('Choose at least one service the partner offers.');
  if (b.caps && !b.caps.length) throw badRequest('Choose at least one fleet type.');
  const tows = (b.services || []).filter((s) => s.startsWith('tow'));
  if (tows.length && b.caps && !b.caps.some((c) => c !== 'RSR')) throw badRequest('Towing services need at least one tow vehicle type (flatbed, under-lift or mini truck).');
  if ((b.services || []).some((s) => !s.startsWith('tow')) && b.caps && !b.caps.includes('RSR')) {
    throw badRequest('On-spot services (tyre, battery, fuel, key) need the RSR (roadside repair) fleet type.');
  }
}

/** Depot coordinates: explicit lat/lng from the map, else geocode the depot address. */
async function resolveBase(b) {
  if (Number.isFinite(b.baseLat) && Number.isFinite(b.baseLng)) return { lat: b.baseLat, lng: b.baseLng };
  const q = [b.geo, b.cityName, b.state].filter(Boolean).join(', ');
  const hit = q ? await forwardGeocode(q) : null;
  if (!hit) throw badRequest("Couldn't place the depot address on the map — pin it on the map instead.");
  return { lat: hit.lat, lng: hit.lng };
}

async function nextVendorId(tx) {
  const r = await tx.one(`SELECT COALESCE(max(substring(id from '^VND-(\\d+)$')::int), 1000) + 1 AS n FROM vendors WHERE id ~ '^VND-\\d+$'`);
  return `VND-${r.n}`;
}

export async function createVendor(b, user) {
  checkLists(b);
  const base = await resolveBase(b);
  const password = b.password || generatePassword();
  const hash = await bcrypt.hash(password, 10);
  const id = await withOutbox(async (tx, ob) => {
    const vid = b.id ? b.id.toUpperCase() : await nextVendorId(tx);
    if (await tx.one('SELECT 1 AS x FROM vendors WHERE id = $1', [vid])) throw conflict(`Vendor ID ${vid} is already taken.`);
    const clash = await tx.one('SELECT id FROM vendors WHERE mobile = $1', [b.mobile]);
    if (clash) throw conflict(`Mobile ${b.mobile} is already registered to ${clash.id}.`);
    await tx.query(
      `INSERT INTO vendors (id, password_hash, org, ini, owner, mobile, city, city_name, state, vtype, geo, zone, gst, since, rating, status, depot,
                            services, caps, fleet_loc, base_lat, base_lng, online)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, to_char(now(), 'Mon YYYY'), 4.5, $14, $15, $16::jsonb, $17::jsonb, $18::jsonb, $19, $20, false)`,
      [vid, hash, b.org, initials(b.org), b.owner, b.mobile, [b.cityName, b.state].filter(Boolean).join(', '), b.cityName, b.state, b.vtype || 'Network',
        b.geo || null, b.zone || null, b.gst || null, b.status || 'active', b.depot || null, json(b.services), json(b.caps), json(b.fleetLoc || {}), base.lat, base.lng],
    );
    await ob.event(tx, {
      vendorId: vid, type: 'crm.vendor_created', actor: `crm:${user.sub}`, tone: 'g',
      detail: `${user.name}: ${vid} · ${b.org} · ${b.cityName || ''} · services ${b.services.join(', ')} · fleet ${b.caps.join(', ')}`,
    });
    ob.touchVendor(vid);
    return vid;
  });
  return { vendor: await getVendor(id), password };
}

export async function updateVendor(id, b, user) {
  checkLists(b);
  const geoChanged = b.geo !== undefined || b.baseLat !== undefined;
  const base = geoChanged && (Number.isFinite(b.baseLat) || b.geo) ? await resolveBase(b) : null;
  await withOutbox(async (tx, ob) => {
    const v = await tx.one('SELECT * FROM vendors WHERE id = $1 FOR UPDATE', [id]);
    if (!v) throw notFound('Partner not found.');
    if (b.mobile && b.mobile !== v.mobile) {
      const clash = await tx.one('SELECT id FROM vendors WHERE mobile = $1 AND id <> $2', [b.mobile, id]);
      if (clash) throw conflict(`Mobile ${b.mobile} is already registered to ${clash.id}.`);
    }
    const set = {
      org: b.org, owner: b.owner, mobile: b.mobile, city_name: b.cityName, state: b.state, vtype: b.vtype, geo: b.geo, zone: b.zone,
      gst: b.gst, depot: b.depot, status: b.status, online: b.status === 'inactive' ? false : b.online,
      services: b.services && json(b.services), caps: b.caps && json(b.caps), fleet_loc: b.fleetLoc && json(b.fleetLoc),
      base_lat: base?.lat, base_lng: base?.lng, ini: b.org && initials(b.org),
      city: b.cityName !== undefined || b.state !== undefined ? [b.cityName ?? v.city_name, b.state ?? v.state].filter(Boolean).join(', ') : undefined,
    };
    const cols = Object.entries(set).filter(([, val]) => val !== undefined);
    if (!cols.length) return;
    const jsonCols = new Set(['services', 'caps', 'fleet_loc']);
    const sql = cols.map(([k], i) => `${k} = $${i + 2}${jsonCols.has(k) ? '::jsonb' : ''}`).join(', ');
    await tx.query(`UPDATE vendors SET ${sql} WHERE id = $1`, [id, ...cols.map(([, val]) => val)]);
    const changed = cols.map(([k]) => k).filter((k) => !['ini', 'city'].includes(k));
    await ob.event(tx, { vendorId: id, type: 'crm.vendor_updated', actor: `crm:${user.sub}`, detail: `${user.name}: ${changed.join(', ')}` });
    ob.touchVendor(id);
  });
  kick(); // new services / fleet / location may make waiting cases assignable
  return getVendor(id);
}

export async function resetVendorPassword(id, user) {
  const password = generatePassword();
  const hash = await bcrypt.hash(password, 10);
  await withOutbox(async (tx, ob) => {
    const v = await tx.one('UPDATE vendors SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1 RETURNING id', [id, hash]);
    if (!v) throw notFound('Partner not found.');
    await ob.event(tx, { vendorId: id, type: 'crm.vendor_password_reset', actor: `crm:${user.sub}`, detail: `${user.name} reset the password (lockout cleared)`, tone: 'o' });
  });
  return { password };
}
