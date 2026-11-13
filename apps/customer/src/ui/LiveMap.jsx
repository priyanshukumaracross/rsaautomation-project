import { useEffect, useRef, useState } from 'react';
import { createMap, Layers, MARKERS, remainingPath, routePoints } from '@rsa/shared/livemap';
import { Ic } from './kit.jsx';

/**
 * Real map with the prototype's look.
 *  - Request flow: just the customer pin (optionally draggable to fine-tune).
 *  - Tracking: customer, partner (live), drop + route lines; ETA chip on top.
 */
export function LiveMap({ height, className = '', me, partner, drop, stage = 0, tow, draggable, onMove, etaChip, interactive = true, partnerRoute, dropRoute }) {
  const el = useRef(null);
  const ref = useRef(null);
  const [failed, setFailed] = useState(false);
  const fitKey = useRef('');

  useEffect(() => {
    if (!el.current) return;
    const map = createMap(el.current, { center: me ? [me.lat, me.lng] : undefined, zoom: 15, interactive, onTileFail: () => setFailed(true) });
    ref.current = new Layers(map);
    fitKey.current = ''; // a fresh map (e.g. StrictMode remount) must be fitted again
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      ref.current?.destroy();
      ref.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const L = ref.current;
    if (!L) return;
    const keep = new Set(['me']);
    const atDrop = stage >= 4;
    L.marker('me', me, () => MARKERS.me(stage === 0 && !draggable), { iconKey: `me${stage === 0}`, draggable, onDragEnd: onMove, z: 100 });
    if (tow && drop) {
      keep.add('drop');
      L.marker('drop', drop, MARKERS.drop, { z: 50 });
    }
    if (partner && stage >= 1 && stage < 6) {
      keep.add('partner');
      L.marker('partner', partner, () => MARKERS.partner('tow'), { z: 200 });
      if (stage <= 2) {
        keep.add('routeA');
        // Street route still to drive (falls back to a straight line if routing is unavailable).
        const path = partnerRoute?.to === 'incident' ? remainingPath(partnerRoute, partner, me) : [partner, me];
        L.line('routeA', path, { color: '#1363DF', weight: 5, opacity: 0.85, dashArray: stage === 1 ? '2 9' : null });
      }
    }
    if (tow && drop && stage >= 3 && stage < 6) {
      keep.add('routeB');
      const path = atDrop && partner && partnerRoute?.to === 'drop'
        ? remainingPath(partnerRoute, partner, drop)
        : dropRoute?.points?.length ? (atDrop && partner ? remainingPath(dropRoute, partner, drop) : routePoints(dropRoute)) : [atDrop && partner ? partner : me, drop];
      L.line('routeB', path, { color: '#0B1220', weight: 5, opacity: stage === 4 ? 0.9 : 0.45, dashArray: stage === 4 ? null : '2 9' });
    }
    L.keep(keep);
    // Re-fit when the cast of markers changes (not on every GPS ping).
    const key = `${stage}|${!!partner}|${!!drop}|${me?.lat?.toFixed(4)}`;
    if (key !== fitKey.current) {
      fitKey.current = key;
      const pts = stage <= 2 ? [me, partner] : stage === 3 ? [me, tow ? drop : null] : [partner || me, drop];
      L.fit(pts.filter(Boolean), { padding: [50, 50] });
    }
  }, [me?.lat, me?.lng, partner?.lat, partner?.lng, drop?.lat, drop?.lng, stage, tow, draggable, onMove, partnerRoute, dropRoute]);

  return (
    <div className={`map ${className}`} style={{ height }}>
      <div ref={el} style={{ position: 'absolute', inset: 0 }} />
      {failed && (
        <div className="map-fallback" style={{ zIndex: 500 }}>
          <Ic n="pin" c="l" /><b>Map unavailable right now</b><span className="xs">You'll still see every update below.</span>
          <button className="pill-btn" onClick={() => setFailed(false)}><Ic n="refresh" c="xs" /> Retry map</button>
        </div>
      )}
      {etaChip}
    </div>
  );
}
