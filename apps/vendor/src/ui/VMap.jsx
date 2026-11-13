import { useEffect, useRef } from 'react';
import { createMap, Layers, MARKERS, remainingPath, routePoints } from '@rsa/shared/livemap';
import { useV } from '../store.js';

/** mode 'mini' — offer preview (depot → incident → drop). mode 'trip' — live vehicle + current leg. */
export function VMap({ c, mode, style, className }) {
  const el = useRef(null);
  const ref = useRef(null);
  const fitKey = useRef('');
  const vendor = useV((s) => s.vendor);
  const depot = vendor?.base;

  useEffect(() => {
    const map = createMap(el.current, { center: c.incident?.lat != null ? [c.incident.lat, c.incident.lng] : undefined, zoom: 13, interactive: mode === 'trip' });
    ref.current = new Layers(map);
    fitKey.current = ''; // a fresh map (e.g. StrictMode remount) must be fitted again
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      ref.current?.destroy();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const inc = c.incident?.lat != null ? { lat: c.incident.lat, lng: c.incident.lng } : null;
  const drop = c.tow && c.drop?.lat != null ? { lat: c.drop.lat, lng: c.drop.lng } : null;
  const veh = c.partnerLoc || null;
  const st = c.status;

  useEffect(() => {
    const L = ref.current;
    if (!L) return;
    const keep = new Set();
    const pastInc = ['todrop', 'atdrop', 'completed'].includes(st);
    if (inc) { keep.add('inc'); L.marker('inc', inc, () => MARKERS.incident(pastInc), { iconKey: String(pastInc) }); }
    if (drop) { keep.add('drop'); L.marker('drop', drop, MARKERS.drop); }
    if (mode === 'mini') {
      if (depot) { keep.add('depot'); L.marker('depot', depot, MARKERS.depot); }
      keep.add('rA');
      L.line('rA', [depot, inc], { color: '#1363DF', weight: 5, opacity: 0.85, dashArray: '3 9' });
      if (drop) { keep.add('rB'); L.line('rB', c.dropRoute?.points?.length ? routePoints(c.dropRoute) : [inc, drop], { color: '#0B1220', weight: 5, opacity: 0.45, dashArray: '3 9' }); }
    } else {
      const showVeh = ['dispatched', 'enroute', 'reached', 'todrop', 'atdrop'].includes(st);
      if (showVeh && veh) { keep.add('veh'); L.marker('veh', veh, () => MARKERS.vendorBlue(c.tow ? 'tow' : 'wrench'), { z: 300 }); }
      const pr = c.partnerRoute;
      if (['dispatched', 'enroute'].includes(st)) {
        keep.add('rA');
        L.line('rA', pr?.to === 'incident' ? remainingPath(pr, veh || depot, inc) : [veh || depot, inc], { color: '#1363DF', weight: 5.5, opacity: 0.9, dashArray: st === 'enroute' ? null : '3 9' });
      }
      if (drop && ['reached', 'todrop', 'atdrop'].includes(st)) {
        keep.add('rB');
        const path = st === 'todrop' && pr?.to === 'drop' ? remainingPath(pr, veh, drop)
          : c.dropRoute?.points?.length ? (st === 'reached' ? routePoints(c.dropRoute) : remainingPath(c.dropRoute, veh || inc, drop)) : [st === 'reached' ? inc : veh || inc, drop];
        L.line('rB', path, { color: '#0B1220', weight: 5.5, opacity: st === 'todrop' ? 0.9 : 0.45, dashArray: st === 'todrop' ? null : '3 9' });
      }
    }
    L.keep(keep);
    const key = `${mode}|${st}|${!!veh}`;
    if (key !== fitKey.current) {
      fitKey.current = key;
      const pts = mode === 'mini' ? [depot, inc, drop] : ['todrop', 'atdrop'].includes(st) ? [veh, drop] : st === 'reached' ? [inc, drop] : [veh || depot, inc];
      L.fit(pts.filter(Boolean), { padding: [46, 46] });
    }
  }, [inc?.lat, drop?.lat, veh?.lat, veh?.lng, st, depot?.lat, mode, c.partnerRoute, c.dropRoute]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={el} className={className} style={{ position: 'absolute', inset: 0, ...style }} />;
}
