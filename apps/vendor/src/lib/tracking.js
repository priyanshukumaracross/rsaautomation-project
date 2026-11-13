/**
 * Partner location sharing.
 *  - "device": navigator.geolocation.watchPosition; pings every ~3 s while driving a case, every 10 s when idle & online
 *  - "sim":    drives the vehicle in a straight line towards the current destination (for testing on a desk)
 * Pings go over Socket.IO, falling back to REST if the socket is down.
 */
import { EVENTS, haversineKm } from '@rsa/shared';
import { useV, INPROG } from '../store.js';
import { api } from './api.js';

const TRIP_MS = 3000;
const IDLE_MS = 10000; // online but no trip: still share position so the CRM map is live

export function startTracking(getSocket) {
  let watchId = null;
  let lastFix = null;
  let lastSent = 0;
  let simPos = null;
  let warned = false;

  const send = (p) => {
    // Move our own marker immediately; the server echo (with road distance/ETA) follows.
    const at = new Date().toISOString();
    for (const c of useV.getState().cases) if (INPROG.includes(c.status)) useV.getState().applyLocation({ caseId: c.id, loc: { ...(c.partnerLoc || {}), lat: p.lat, lng: p.lng, at } });
    const sock = getSocket();
    if (sock?.connected) sock.emit(EVENTS.VENDOR_LOCATION, p);
    else api.post('/api/vendor/location', p).catch(() => {});
    lastSent = Date.now();
  };

  const tripCase = () => {
    const s = useV.getState();
    return s.cases.filter((c) => INPROG.includes(c.status)).sort((a, b) => (a.times.dispatched || 0) - (b.times.dispatched || 0))[0];
  };

  const ensureWatch = () => {
    if (watchId != null || !navigator.geolocation) return;
    watchId = navigator.geolocation.watchPosition(
      (p) => {
        lastFix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, heading: p.coords.heading, speed: p.coords.speed };
      },
      (err) => {
        if (!warned && tripCase()) {
          warned = true;
          useV.getState().showToast(err.code === 1 ? 'Location is blocked. Allow it so the customer can track you — or switch to simulated GPS in Profile.' : "Can't get a GPS fix right now.", 'pin');
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
  };
  const stopWatch = () => {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
  };

  const tick = () => {
    const s = useV.getState();
    if (!s.token || !s.vendor) return;
    const c = tripCase();
    const interval = c ? TRIP_MS : IDLE_MS;
    if (!c && !s.online) {
      stopWatch();
      return;
    }
    if (s.ui.gpsMode === 'sim') {
      stopWatch();
      if (!simPos) simPos = s.vendor.last || s.vendor.base;
      if (c) {
        const moving = c.status === 'enroute' || c.status === 'todrop';
        const target = c.status === 'todrop' || c.status === 'atdrop' ? c.drop : c.status === 'dispatched' ? null : c.incident;
        if (c.status === 'dispatched' && c.partnerLoc && !moving) simPos = { lat: c.partnerLoc.lat, lng: c.partnerLoc.lng };
        if (moving && target?.lat != null) {
          const d = haversineKm(simPos, target);
          const stepKm = ((30 * (s.ui.simSpeed || 1)) / 3600) * (TRIP_MS / 1000); // 30 km/h × speed
          if (d > 0.02) {
            const f = Math.min(1, stepKm / d);
            simPos = { lat: simPos.lat + (target.lat - simPos.lat) * f, lng: simPos.lng + (target.lng - simPos.lng) * f };
          }
        }
      }
      if (Date.now() - lastSent >= interval - 200) send({ ...simPos, accuracy: 10, simulated: true });
      return;
    }
    simPos = null;
    ensureWatch();
    if (lastFix && Date.now() - lastSent >= interval - 200) send(lastFix);
  };

  const timer = setInterval(tick, 1000);
  return () => {
    clearInterval(timer);
    stopWatch();
  };
}
