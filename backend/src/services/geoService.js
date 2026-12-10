/**
 * Geocoding (OpenStreetMap Nominatim) with caching, timeouts and safe fallbacks.
 * Nominatim policy: ≤1 req/s, identify the app — fine for a pilot; use a paid geocoder at scale.
 */
import { config } from '../config.js';
import { db } from '../db/index.js';
import { haversineKm } from '@rsa/shared';
import { log } from '../lib/logger.js';

const UA = 'RSA-Claim-Automation/1.0';
const cache = new Map();
const MAX_CACHE = 2000;
let lastCall = 0;

async function nominatim(path) {
  if (config.geocoder !== 'nominatim') return null;
  if (cache.has(path)) return cache.get(path);
  const wait = Math.max(0, lastCall + 1100 - Date.now());
  if (wait) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org${path}`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-IN,en' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`nominatim ${res.status}`);
    const data = await res.json();
    if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(path, data);
    return data;
  } catch (e) {
    log.warn('geocode failed', e.message);
    return null;
  }
}

function fromAddress(a = {}, display = '') {
  const road = a.road || a.pedestrian || a.highway || a.neighbourhood || '';
  const area = a.suburb || a.city_district || a.neighbourhood || a.village || '';
  const city = a.city || a.town || a.state_district || a.county || '';
  const line1 = [road, area].filter(Boolean).join(', ') || display.split(',').slice(0, 2).join(',').trim();
  const line2 = [city, a.state, a.postcode].filter(Boolean).join(', ');
  return { line1, line2, city, state: a.state || '' };
}

export async function reverseGeocode(lat, lng) {
  const data = await nominatim(`/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`);
  if (data && data.address) return { ...fromAddress(data.address, data.display_name), lat, lng };
  return { line1: `Pinned location (${lat.toFixed(5)}, ${lng.toFixed(5)})`, line2: '', city: '', state: '', lat, lng };
}

export async function forwardGeocode(q) {
  const data = await nominatim(`/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=in&q=${encodeURIComponent(q)}`);
  const hit = Array.isArray(data) ? data[0] : null;
  if (!hit) return null;
  return { ...fromAddress(hit.address, hit.display_name), lat: Number(hit.lat), lng: Number(hit.lon) };
}

/**
 * Spoken / typed landmarks ("Subhash Chowk, Sohna Road, Gurugram") often fail as one query — Nominatim wants
 * fewer parts. Tries the full text, then landmark + city, then the rest (max 3 lookups, ~1 s apart).
 */
export async function forwardGeocodeLoose(q) {
  const parts = String(q || '').split(/[,;]+|\s+near\s+|\s+ke paas\s+/i).map((s) => s.trim()).filter(Boolean);
  const tries = [parts.join(', ')];
  if (parts.length >= 2) tries.push(`${parts[0]}, ${parts[parts.length - 1]}`);
  if (parts.length >= 3) tries.push(parts.slice(1).join(', '));
  for (const t of [...new Set(tries)].slice(0, 3)) {
    const hit = await forwardGeocode(t);
    if (hit) return hit;
  }
  return null;
}

/** Ensures a location has coordinates; geocodes typed addresses, falls back to the default centre. */
/** Text that could plausibly be an address ("sent", "ok", "here" are not — they geocode to random places). */
export function looksLikeAddress(q) {
  const t = String(q || '').trim();
  if (t.length < 6 || !/\p{L}/u.test(t)) return false;
  if (/^(sent|send|done|shared|ok|okay|yes|no|here|location|my location|current location|bhej diya|bhej di|de diya|sent it|already sent|location sent|i sent( it)?)[.!\s]*$/i.test(t)) return false;
  return t.split(/[\s,]+/).filter(Boolean).length >= 2 || /\d/.test(t);
}

export async function ensureCoords(loc) {
  if (loc.lat != null && loc.lng != null) return { ...loc, approx: false };
  const q = [loc.line1, loc.line2].filter(Boolean).join(', ');
  const hit = looksLikeAddress(q) ? await forwardGeocode(q) : null;
  if (hit) return { ...loc, lat: hit.lat, lng: hit.lng, city: loc.city || hit.city, state: loc.state || hit.state, approx: false };
  return { ...loc, lat: config.defaultCenter.lat, lng: config.defaultCenter.lng, approx: true };
}

const WORKSHOP_MAX_KM = 60; // beyond this the "nearest" known workshop is in another city — let the partner choose

/** Nearest workshop, preferring an authorised one for the make within 25 km. null if none is within reach. */
export async function nearestWorkshop({ lat, lng }, make, exec = db) {
  const all = await exec.many('SELECT * FROM workshops');
  if (!all.length) return null;
  const scored = all.map((w) => ({ w, d: haversineKm({ lat, lng }, w) })).sort((a, b) => a.d - b.d);
  if (scored[0].d > WORKSHOP_MAX_KM) return null;
  const branded = scored.find((s) => s.d <= 25 && (s.w.brands || []).some((b) => b.toLowerCase() === String(make || '').toLowerCase()));
  const pick = branded || scored[0];
  return { ...pick.w, distanceKm: +(pick.d * 1.3).toFixed(1), authorised: !!branded };
}
