import { useState } from 'react';
import { PARTS, PHOTO_GROUPS, VCRF_TERMS, vehicleCategory } from '@rsa/shared';
import { useV, myCase, ACTIVE } from '../store.js';
import { api } from '../lib/api.js';
import { SND } from '../lib/sound.js';
import { Ic, st, cx, SigBox, Spin, usDT, maskLast3, logo } from '../ui/kit.jsx';
import { vUnlocked } from './job.jsx';

const DRAFT_KEY = 'aa_vendor_vcrf_drafts';
const loadDrafts = () => {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}');
  } catch {
    return {};
  }
};
const saveDrafts = (d) => {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* quota — drafts are a convenience */
  }
};

function steps(c, phase) {
  if (phase === 'drop') return [['parts', 'Parts checklist · drop'], ['photos', 'Photos · drop location'], ['dsign', 'Drop verified by'], ['terms', 'Terms & sign-off']];
  const s = [['details', 'Case & vehicle details'], ['parts', c.tow ? 'Parts checklist · pickup' : 'Parts checklist'], ['photos', c.tow ? 'Photos · incident & loading' : 'Photos · incident location'], ['psign', 'Pickup verified by']];
  if (!c.tow) s.push(['terms', 'Terms & sign-off']);
  return s;
}
const groupsFor = (c, phase) => (phase === 'drop' ? ['drop'] : c.tow ? ['inc', 'load'] : ['inc']);

function validate(c, phase, stp, d) {
  const e = [];
  if (stp === 'details') {
    if (!(d.engine ?? c.vehicle.engine ?? '').trim()) e.push('Engine Number');
    if (!(d.chassis ?? c.vehicle.chassis ?? '').trim()) e.push('Chassis Number');
  }
  if (stp === 'photos') groupsFor(c, phase).forEach((g) => { if (!(d.photos?.[g] || []).length) e.push(`At least one photo: ${PHOTO_GROUPS[g].t}`); });
  if (stp === 'psign') { if (!d.sigCust) e.push('Customer Signature'); if (!d.sigTech) e.push('Technician Signature'); }
  if (stp === 'dsign') { if (!d.sigCust) e.push('Customer Signature'); if (!d.sigDealer) e.push('Dealer Signature'); }
  if (stp === 'terms') { const so = d.signoff || {}; if (!so.terms) e.push('Customer acceptance of the terms'); if (!so.sigCust) e.push('Customer sign-off signature'); if (!so.sigTech) e.push('Technician sign-off signature'); }
  return e;
}

/** Compress + stamp a camera photo with date/time and GPS, like the PDF photos. */
async function stampPhoto(file, gps, t) {
  const src = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const cv = document.createElement('canvas');
  const sc = Math.min(1, 1280 / Math.max(img.width, img.height));
  cv.width = Math.round(img.width * sc);
  cv.height = Math.round(img.height * sc);
  const x = cv.getContext('2d');
  x.drawImage(img, 0, 0, cv.width, cv.height);
  const fs = Math.max(12, Math.round(cv.width / 34));
  x.fillStyle = 'rgba(0,0,0,.6)';
  x.fillRect(0, cv.height - fs * 2.9, cv.width * 0.72, fs * 2.9);
  x.fillStyle = '#fff';
  x.font = `${fs}px Arial`;
  x.fillText(usDT(t), fs * 0.5, cv.height - fs * 1.6);
  x.fillText(gps, fs * 0.5, cv.height - fs * 0.4);
  return cv.toDataURL('image/jpeg', 0.8);
}
function currentGps(c, g) {
  return new Promise((resolve) => {
    const fallback = () => {
      const l = g === 'drop' ? c.drop : c.incident;
      resolve(l?.lat != null ? `${l.lat.toFixed(6)}, ${l.lng.toFixed(6)}` : '');
    };
    if (!navigator.geolocation) return fallback();
    navigator.geolocation.getCurrentPosition((p) => resolve(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`), fallback, { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 });
  });
}
async function samplePhoto(label, kind, i, t, gps) {
  const h = [210, 25, 150, 280, 350, 190][i % 6];
  const body = kind === 'car'
    ? '<rect x="70" y="120" width="180" height="50" rx="14" fill="#2B3446"/><path d="M100 120l22-34h76l26 34z" fill="#3A4560"/><circle cx="110" cy="172" r="20" fill="#111"/><circle cx="210" cy="172" r="20" fill="#111"/>'
    : '<circle cx="100" cy="168" r="26" fill="none" stroke="#111" stroke-width="9"/><circle cx="220" cy="168" r="26" fill="none" stroke="#111" stroke-width="9"/><path d="M100 168l40-50h50l30 50" stroke="#2B3446" stroke-width="10" fill="none"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 320 240"><rect width="320" height="240" fill="hsl(${h},35%,82%)"/><rect y="150" width="320" height="90" fill="#7E858F"/>${body}<rect x="0" y="206" width="190" height="34" fill="rgba(0,0,0,.6)"/><text x="6" y="220" font-family="Arial" font-size="10" fill="#fff">${usDT(t)}</text><text x="6" y="234" font-family="Arial" font-size="10" fill="#fff">${gps}</text><text x="314" y="16" text-anchor="end" font-family="Arial" font-size="10" fill="rgba(0,0,0,.45)">${label}</text></svg>`;
  const img = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg))); });
  const cv = document.createElement('canvas');
  cv.width = 640;
  cv.height = 480;
  cv.getContext('2d').drawImage(img, 0, 0);
  return cv.toDataURL('image/jpeg', 0.8);
}

export function Vcrf({ p }) {
  const s = useV();
  const c = myCase(s, p.id);
  const phase = p.phase || 'pickup';
  const key = `${p.id}:${phase}`;
  const [drafts, setDrafts] = useState(loadDrafts);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState('');
  if (!c) return null;
  const allowed = vUnlocked(c) && !c.vcrf?.[phase]?.done && (phase === 'pickup' || c.tow);
  if (!allowed) {
    return (
      <>
        <div className="hdr white"><button className="icon-btn" aria-label="Back" onClick={() => s.go('job', { id: c.id })}><Ic n="left" /></button><div className="t"><div className="h-s">VCRF</div></div></div>
        <div className="empty"><div className="eic o"><Ic n="lock" c="l" /></div><b className="h-s">This section isn't available right now</b><button className="btn btn-primary" onClick={() => s.go('job', { id: c.id })}>Back to case</button></div>
      </>
    );
  }
  const d = drafts[key] || { items: {}, photos: {}, signoff: {} };
  const update = (patch) => {
    const next = { ...drafts, [key]: { ...d, ...patch } };
    setDrafts(next);
    saveDrafts(next);
  };
  const P = c.vcrf?.pickup || {};
  const pickupDraft = drafts[`${p.id}:pickup`] || {};
  const STEPS = steps(c, phase);
  const si = p.step || 0;
  const stp = STEPS[si][0];
  const cat = vehicleCategory(c.vehicle);
  const parts = PARTS[cat];
  const goStep = (i) => { setErr(null); s.go('vcrf', { id: c.id, phase, step: i }); };

  async function addPhoto(g, file, sample) {
    setBusy(g);
    try {
      const t = Date.now();
      const gps = await currentGps(c, g);
      const dataUrl = sample ? await samplePhoto(PHOTO_GROUPS[g].t, c.vehicle.kind, (d.photos?.[g] || []).length + (g === 'load' ? 4 : 0), t, gps) : await stampPhoto(file, gps, t);
      const m = await api.post(`/api/vendor/cases/${c.id}/media`, { dataUrl, group: g, t, gps });
      const cur = loadDrafts();
      const dd = cur[key] || d;
      const list = [...(dd.photos?.[g] || []), m].slice(0, PHOTO_GROUPS[g].n);
      const next = { ...cur, [key]: { ...dd, photos: { ...(dd.photos || {}), [g]: list } } };
      setDrafts(next);
      saveDrafts(next);
    } catch (e) {
      s.showToast(e.message || "Couldn't add that photo", 'alert');
    } finally {
      setBusy('');
    }
  }

  async function next() {
    const e = validate(c, phase, stp, d);
    if (e.length) {
      setErr(e);
      document.getElementById('view').scrollTop = 0;
      return;
    }
    setErr(null);
    if (si < STEPS.length - 1) return goStep(si + 1);
    setBusy('submit');
    try {
      const body = phase === 'pickup'
        ? { engine: d.engine ?? c.vehicle.engine, chassis: d.chassis ?? c.vehicle.chassis, items: d.items, photos: d.photos, sigCust: d.sigCust, sigTech: d.sigTech, signoff: d.signoff }
        : { items: d.items, photos: d.photos, sigCust: d.sigCust, sigDealer: d.sigDealer, signoff: d.signoff };
      const res = await api.post(`/api/vendor/cases/${c.id}/vcrf/${phase}`, body);
      useV.getState().upsertCase(res);
      const cur = loadDrafts();
      delete cur[key];
      saveDrafts(cur);
      SND.done();
      const final = res.vcrfStatus === 'ready';
      s.go('job', { id: c.id });
      s.showToast(final ? 'VCRF generated and shared with the customer.' : `${phase === 'drop' ? 'Drop section' : 'Pickup section'} saved. Finish the other section any time.`, 'docCheck');
    } catch (e2) {
      setErr([e2.message]);
      document.getElementById('view').scrollTop = 0;
    } finally {
      setBusy('');
    }
  }

  let body = null;
  if (stp === 'details') {
    body = (
      <>
        <div className="row" style={st('--g:10px')}>
          <div className="sec-card grow" style={st('padding:12px 14px;gap:4px')}><span className="eyebrow" style={{ fontSize: 11 }}>SRN Number</span><b className="mono" style={{ fontSize: 13.5 }}>{c.id}</b></div>
          <div className="sec-card grow" style={st('padding:12px 14px;gap:4px')}><span className="eyebrow" style={{ fontSize: 11 }}>Case creation date</span><b style={{ fontSize: 13.5 }}>{usDT(c.createdAt)}</b></div>
        </div>
        <div className="sec-card"><h3 className="vh3">Customer details</h3><dl className="ro">
          <div><dt>Customer Name</dt><dd>{c.customer.name.toUpperCase()}</dd></div><div><dt>Mobile Number</dt><dd className="mono">{maskLast3(c.customer.mobile)}</dd></div>
          <div><dt>State</dt><dd>{c.incident.state}</dd></div><div><dt>City</dt><dd>{c.incident.city}</dd></div>
          <div className="full"><dt>Incident Location</dt><dd>{c.incident.l1}, {c.incident.l2}</dd></div>
          <div className="full"><dt>Drop Location</dt><dd>{c.tow && c.drop ? `${c.drop.l1}, ${c.drop.l2}` : 'Not applicable — on-spot service'}</dd></div></dl></div>
        <div className="sec-card"><h3 className="vh3">Vehicle details</h3><dl className="ro">
          <div><dt>Registration Number</dt><dd className="mono">{c.vehicle.reg}</dd></div><div><dt>Make</dt><dd>{c.vehicle.make.toUpperCase()}</dd></div>
          <div><dt>Model</dt><dd>{c.vehicle.model}</dd></div><div><dt>Category</dt><dd>{cat}</dd></div></dl>
          <div className="field"><label htmlFor="vEng">Engine Number *</label><input className="input mono" id="vEng" value={d.engine ?? c.vehicle.engine ?? ''} onChange={(e) => update({ engine: e.target.value.toUpperCase() })} style={{ textTransform: 'uppercase' }} placeholder="As on the engine / RC" /></div>
          <div className="field"><label htmlFor="vCh">Chassis Number *</label><input className="input mono" id="vCh" value={d.chassis ?? c.vehicle.chassis ?? ''} onChange={(e) => update({ chassis: e.target.value.toUpperCase() })} style={{ textTransform: 'uppercase' }} placeholder="17-character VIN" /></div>
          <p className="xs muted" style={{ margin: 0 }}>Pre-filled from the policy where available. Check against the vehicle and correct if different.</p></div>
      </>
    );
  } else if (stp === 'parts') {
    const items = d.items || {};
    const n = parts.filter((x) => items[x]).length;
    const diff = phase === 'drop' ? parts.filter((x) => !!P.items?.[x] !== !!items[x]) : [];
    body = (
      <>
        <div className="sec-card"><h3 className="vh3">Vehicle parts & accessories checklist</h3><p className="sm muted" style={{ margin: 0 }}>{cat} • Tick each part that is present {phase === 'drop' ? 'at drop-off' : 'at pickup'}. Leave unticked if missing.</p>
          <table className="ptable"><thead><tr><th>Component / Part</th><th>Pickup</th>{c.tow && <th>Drop</th>}</tr></thead><tbody>
            {parts.map((x) => {
              const pk = phase === 'pickup' ? !!items[x] : !!P.items?.[x];
              const toggle = (on) => { const it = { ...items }; if (on) it[x] = true; else delete it[x]; update({ items: it }); };
              return (
                <tr key={x}><td>{x}</td>
                  <td>{phase === 'pickup' ? <input type="checkbox" className="pcb" aria-label={`${x} present at pickup`} checked={pk} onChange={(e) => toggle(e.target.checked)} /> : <span className={cx('pcb-ro', pk && 'on')}>{pk && <Ic n="check" c="xs" />}</span>}</td>
                  {c.tow && <td>{phase === 'drop' ? <input type="checkbox" className="pcb" aria-label={`${x} present at drop`} checked={!!items[x]} onChange={(e) => toggle(e.target.checked)} /> : <span className="pcb-ro dis" />}</td>}
                </tr>
              );
            })}
          </tbody></table>
          <div className="row between"><span className="xs muted">{n} of {parts.length} ticked as present</span><button className="link" onClick={() => update({ items: phase === 'drop' ? { ...(P.items || {}) } : Object.fromEntries(parts.map((x) => [x, true])) })}>{phase === 'drop' ? 'Same as pickup' : 'Tick all'}</button></div></div>
        {diff.length > 0 && <div className="note warn"><Ic n="alert" c="s" /><span>Some parts differ from pickup: {diff.join(', ')}. Across Assist will review this.</span></div>}
        {n < parts.length && phase === 'pickup' && <div className="note grey"><Ic n="info" c="s" /><span>Unticked parts are recorded as not present at pickup.</span></div>}
      </>
    );
  } else if (stp === 'photos') {
    body = (
      <>
        {groupsFor(c, phase).map((g) => {
          const G = PHOTO_GROUPS[g];
          const arr = d.photos?.[g] || [];
          return (
            <div key={g} className="sec-card"><h3 className="vh3">{G.t}</h3><p className="xs muted" style={{ margin: 0 }}>Up to {G.n} photos · at least 1 required · time-stamped & geo-tagged</p>
              <div className="photos">
                {Array.from({ length: G.n }, (_, i) => {
                  const ph = arr[i];
                  if (ph) return <div key={i} className="ph-slot has"><img src={api.url(ph.url)} alt={`${G.t} photo ${i + 1}`} /><span className="ph-ok"><Ic n="check" c="xs" /></span><span className="ph-cap">{usDT(ph.t)}</span><button className="ph-del" aria-label={`Remove photo ${i + 1}`} onClick={() => update({ photos: { ...d.photos, [g]: arr.filter((_, k) => k !== i) } })}><Ic n="x" c="xs" /></button></div>;
                  if (i === arr.length) return <label key={i} className="ph-slot">{busy === g ? <Spin /> : <Ic n="camera" />}<b>Photo {i + 1}{i === 0 ? ' *' : ''}</b><small>Tap to capture</small><input type="file" accept="image/*" capture="environment" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) addPhoto(g, f); }} /></label>;
                  return <div key={i} className="ph-slot" style={st('opacity:.45;cursor:default')}><Ic n="camera" /><small>Photo {i + 1}</small></div>;
                })}
              </div></div>
          );
        })}
        {import.meta.env.DEV && <button className="pill-btn" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={async () => { for (const g of groupsFor(c, phase)) if (!(loadDrafts()[key]?.photos?.[g] || []).length) await addPhoto(g, null, true); }}><Ic n="camera" c="xs" /> Dev: add sample photos</button>}
      </>
    );
  } else if (stp === 'psign') {
    body = (
      <div className="sec-card"><h3 className="vh3">Pickup verified by</h3><p className="sm muted" style={{ margin: 0 }}>Customer and technician confirm the parts checklist and photos at pickup.</p>
        <SigBox label="Customer Signature" value={d.sigCust} onChange={(v) => update({ sigCust: v })} />
        <SigBox label={`Technician Signature — ${c.assign?.driver.name || ''}`} value={d.sigTech} onChange={(v) => update({ sigTech: v })} /></div>
    );
  } else if (stp === 'dsign') {
    body = (
      <div className="sec-card"><h3 className="vh3">Drop verified by</h3><p className="sm muted" style={{ margin: 0 }}>Customer and the receiving dealer / workshop confirm the vehicle's condition at drop-off.</p>
        <SigBox label="Customer Signature" value={d.sigCust} onChange={(v) => update({ sigCust: v })} reuse={P.sigCust} />
        <SigBox label="Dealer Signature" value={d.sigDealer} onChange={(v) => update({ sigDealer: v })} /></div>
    );
  } else if (stp === 'terms') {
    const so = d.signoff || {};
    const prevCust = phase === 'drop' ? d.sigCust || P.sigCust : d.sigCust || pickupDraft.sigCust;
    const prevTech = phase === 'drop' ? P.sigTech : d.sigTech;
    const setSo = (patch) => update({ signoff: { ...so, ...patch } });
    body = (
      <>
        <div className="sec-card"><h3 className="vh3">Terms, disclaimers & declarations</h3><p className="sm" style={st('margin:0;font-style:italic;color:var(--ink-2)')}>By signing this Vehicle Condition Report, the customer and the Across Assist technician confirm that they have read, understood and accepted the terms set out below.</p>
          <div className="terms"><ol>{VCRF_TERMS.map(([t, x]) => <li key={t}><b>{t}</b><br />{x}</li>)}</ol></div>
          <label className="check"><input type="checkbox" checked={!!so.terms} onChange={(e) => setSo({ terms: e.target.checked })} /><span>The customer has read and accepted the terms above.</span></label></div>
        <div className="sec-card"><h3 className="vh3">Customer sign-off</h3><SigBox label="Signature" value={so.sigCust} onChange={(v) => setSo({ sigCust: v })} reuse={prevCust} /><div className="row between xs muted"><span>Date & Time</span><span>Recorded on submit</span></div></div>
        <div className="sec-card"><h3 className="vh3">Technician sign-off</h3><SigBox label={`Signature — ${c.assign?.driver.name || ''}`} value={so.sigTech} onChange={(v) => setSo({ sigTech: v })} reuse={prevTech} /><div className="row between xs muted"><span>Date & Time</span><span>Recorded on submit</span></div></div>
      </>
    );
  }

  return (
    <>
      <div className="flow-hdr" style={st('background:var(--surface);border-bottom:1px solid var(--line)')}>
        <div className="row" style={st('--g:6px')}><button className="icon-btn" aria-label="Back to case" onClick={() => s.go('job', { id: c.id })}><Ic n="x" /></button>
          <div className="grow"><div className="h-s">Vehicle Condition Report</div><div className="row" style={st('--g:8px')}><span className={`vphase ${phase}`}>{phase === 'drop' ? 'Drop' : c.tow ? 'Pickup' : 'On-spot'}</span><span className="xs muted">Step {si + 1} of {STEPS.length} · {STEPS[si][1]}</span></div></div></div>
        <div className="vsteps" style={{ marginTop: 8 }}>{STEPS.map((_, i) => <span key={i} className={i < si ? 'on' : i === si ? 'cur' : ''} />)}</div>
      </div>
      <div className="sec stack" style={st('--g:12px')}>
        {err && <div className="errbox" role="alert"><b>Complete these to continue:</b><ul>{err.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        {body}
        <p className="xs muted" style={st('margin:0;text-align:center')}>{cat} • Roadside Assistance · draft saved as you go</p>
      </div>
      <div className="sticky-cta" style={st('flex-direction:row;gap:10px')}>
        {si > 0 && <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => goStep(si - 1)}>Back</button>}
        <button className="btn btn-primary" style={{ flex: 2 }} disabled={busy === 'submit'} onClick={next}>{busy === 'submit' ? <Spin /> : si === STEPS.length - 1 ? <><Ic n="send" c="s" /> Submit</> : 'Next'}</button>
      </div>
    </>
  );
}

/* ---------------- Generated VCRF (page-for-page copy of the PDF) ---------------- */
export function Report({ p }) {
  const s = useV();
  const c = myCase(s, p.id);
  if (!c) return null;
  const V0 = c.vcrf || {};
  const P = V0.pickup || { items: {}, photos: {} };
  const Dr = V0.drop || { items: {}, photos: {} };
  const SO = V0.signoff || {};
  const cat = vehicleCategory(c.vehicle);
  const parts = PARTS[cat];
  const F = ({ l, v, full }) => <div className={cx('a4-f', full && 'full')}><s>{l}</s><b>{v || ''}</b></div>;
  const Box = ({ t, children }) => <div className="a4-box"><h4>{t}</h4>{children}</div>;
  const Cb = ({ on }) => <span className={cx('a4-cb', on && 'y')}>{on && <svg viewBox="0 0 12 12"><path d="m2.5 6.3 2.4 2.4 4.6-5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>;
  const Sig = ({ src }) => (src ? <img className="a4-sig" src={src} alt="Signature" /> : <div className="a4-sig" />);
  const Cells = ({ arr = [], n }) => Array.from({ length: Math.max(n, arr.length) }, (_, i) => (arr[i] ? <div key={i} className="a4-ph"><img src={api.url(arr[i].url)} alt="" /></div> : <div key={i} className="a4-ph"><span>No photo</span></div>));
  const Page = ({ n, eb, title, sub, children }) => (
    <div className="a4w"><div className="a4" role="document" aria-label={`Page ${n} of 4`}>
      <div className="a4-top"><div><div className="a4-eb">{eb}</div><h3>{title}</h3><div className="a4-sub">{cat} • {sub}</div></div><img className="a4-lg" src={logo} alt="Across Assist" /></div>
      {children}
      <div className="a4-foot"><div><b>ACROSS ASSIST</b><br />TRUST | CARE | PROTECT</div><span>Page {n} of 4</span></div></div></div>
  );
  const fin = SO.at;
  const back = () => (ACTIVE.includes(c.status) || s.ui.justDone === c.id ? s.go('job', { id: c.id }) : s.go('case', { id: c.id }));
  return (
    <>
      <div className="hdr white"><button className="icon-btn" aria-label="Back" onClick={back}><Ic n="left" /></button><div className="t"><div className="h-s">VCRF · {c.vehicle.reg}</div><div className="mono xs muted" style={st('white-space:nowrap;overflow:hidden;text-overflow:ellipsis')}>{fin ? `VCRF_${c.id}.pdf` : 'Pickup section saved · drop pending'}</div></div>{fin ? <span className="badge b-ok">Generated</span> : <span className="badge b-warn">In progress</span>}</div>
      <div className="a4-stack">
        <Page n={1} eb="VEHICLE CONDITION REPORT" title="Vehicle Condition Report Form (VCRF)" sub="Roadside Assistance">
          <div className="a4-ids"><div className="a4-id"><F l="SRN NUMBER" v={c.id} /></div><div className="a4-id"><F l="CASE CREATION DATE" v={usDT(c.createdAt)} /></div></div>
          <Box t="CUSTOMER DETAILS"><div className="a4-g2"><F l="Customer Name" v={c.customer.name.toUpperCase()} /><F l="Mobile Number" v={maskLast3(c.customer.mobile)} /><F l="State" v={c.incident.state} /><F l="City" v={c.incident.city} /><F l="Incident Location" v={`${c.incident.l1}, ${c.incident.l2}`} full /><F l="Drop Location" v={c.tow && c.drop ? `${c.drop.l1}, ${c.drop.l2}` : '—'} full /></div></Box>
          <Box t="VEHICLE DETAILS"><div className="a4-g2"><F l="Registration Number" v={c.vehicle.reg} /><F l="Make" v={c.vehicle.make.toUpperCase()} /><F l="Model" v={c.vehicle.model} /><F l="Engine Number" v={P.engine} /><F l="Chassis Number" v={P.chassis} /></div></Box>
        </Page>
        <Page n={2} eb={<>PICKUP &amp; DROP VERIFICATION<br />SECTION 02</>} title="Vehicle Parts & Accessories Checklist" sub="Confirm key parts & accessories are present at pickup and at drop-off">
          <table className="a4-t"><thead><tr><th>Component / Part</th><th>Pickup</th><th>Drop</th></tr></thead><tbody>{parts.map((x) => <tr key={x}><td>{x}</td><td><Cb on={P.items?.[x]} /></td><td><Cb on={Dr.items?.[x]} /></td></tr>)}</tbody></table>
          <div className="a4-ver"><Box t="PICKUP VERIFIED BY"><s>Customer Signature</s><Sig src={P.sigCust} /><s>Technician Signature</s><Sig src={P.sigTech} /></Box><Box t="DROP VERIFIED BY"><s>Customer Signature</s><Sig src={Dr.sigCust} /><s>Dealer Signature</s><Sig src={Dr.sigDealer} /></Box></div>
        </Page>
        <Page n={3} eb="SECTION 03" title="Photo Documentation" sub="Capture photos at each stage of the assistance journey">
          <h5 className="a4-h">AT INCIDENT LOCATION</h5><div className="a4-phs"><Cells arr={P.photos?.inc} n={3} /></div>
          <h5 className="a4-h">VEHICLE LOADING</h5><div className="a4-phs"><Cells arr={P.photos?.load} n={3} /></div>
          <h5 className="a4-h">AT DROP LOCATION</h5><div className="a4-phs"><Cells arr={Dr.photos?.drop} n={3} /></div>
        </Page>
        <Page n={4} eb="SECTION 04" title="Terms, Disclaimers & Declarations" sub="Please read the terms and conditions before signing">
          <p className="a4-intro">By signing this Vehicle Condition Report, the customer and the Across Assist technician confirm that they have read, understood and accepted the terms set out below.</p>
          <ol className="a4-ol">{VCRF_TERMS.map(([t, x]) => <li key={t}><b>{t}</b><span>{x}</span></li>)}</ol>
          <div className="a4-ver"><Box t="CUSTOMER SIGN-OFF"><s>Signature</s><Sig src={SO.sigCust} /><s>Date &amp; Time</s><b className="a4-dt">{fin ? usDT(fin) : ''}</b></Box><Box t="TECHNICIAN SIGN-OFF"><s>Signature</s><Sig src={SO.sigTech} /><s>Date &amp; Time</s><b className="a4-dt">{fin ? usDT(fin) : ''}</b></Box></div>
        </Page>
      </div>
      {fin && <div className="sec" style={{ paddingTop: 4 }}><div className="note ok"><Ic n="send" c="s" /><span>Shared with the customer by SMS / WhatsApp and synced to the Across Assist CRM.</span></div></div>}
      <div className="spacer" />
    </>
  );
}
