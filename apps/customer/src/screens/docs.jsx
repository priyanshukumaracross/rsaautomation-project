import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ISSUES, PARTS, VCRF_TERMS, vehicleCategory } from '@rsa/shared';
import { useApp, vName } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, st, cx, Header, DocCard, fmtD, fmtStamp, logo } from '../ui/kit.jsx';
import { openVcrf, VCRF_THUMB } from '../actions.jsx';

export function Viewer({ p }) {
  const s = useApp();
  const box = useRef(null);
  const [z, setZ] = useState(1);
  const [cur, setCur] = useState(0);
  const [w, setW] = useState(0);
  const [search, setSearch] = useState(null); // null = closed
  const [hits, setHits] = useState([]);
  const [hi, setHi] = useState(0);
  const [pages, setPages] = useState(p.pages || null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!p.generated) return;
    api.get(`/api/customer/cases/${p.caseId}/vcrf`).then((d) => setPages(vcrfPages(d))).catch((e) => setErr(e.message));
  }, [p.caseId, p.generated]);

  useLayoutEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(() => setW(box.current.clientWidth));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const n = pages?.length || 0;
  const W = Math.max(0, (w - 24) * z);
  const jump = (i) => {
    const el = box.current?.querySelectorAll('.pagew')[i];
    if (el) box.current.scrollTo({ top: el.offsetTop - 14, behavior: 'smooth' });
    setCur(i);
  };
  const onScroll = () => {
    const els = [...box.current.querySelectorAll('.pagew')];
    const mid = box.current.scrollTop + box.current.clientHeight * 0.35;
    let c = 0;
    els.forEach((el, i) => {
      if (el.offsetTop <= mid) c = i;
    });
    setCur(c);
  };
  const doSearch = (q) => {
    const norm = (t) => t.toLowerCase().replace(/\s+/g, '');
    const nq = norm(q);
    if (nq.length < 2) return setHits([]);
    const els = [...box.current.querySelectorAll('.pagew')];
    const h = [];
    pages.forEach((pg, i) => {
      const txt = pg.text != null ? pg.text : els[i]?.textContent || '';
      if (norm(txt).includes(nq)) h.push(i);
    });
    setHits(h);
    setHi(0);
    if (h.length) jump(h[0]);
  };
  const share = async () => {
    if (navigator.share) {
      navigator.share({ title: p.title, text: `${p.title} — Across Assist` }).catch(() => {});
    } else s.showToast('Sharing is not supported on this browser', 'info');
  };
  const download = () => {
    if (!p.generated && pages?.[cur]?.img) {
      const a = document.createElement('a');
      a.href = pages[cur].img;
      a.download = `${p.file.replace(/\.pdf$/, '')}_p${cur + 1}.jpg`;
      a.click();
    } else window.print();
  };

  return (
    <div className="viewer" id="viewer">
      <div className="vh">
        <button className="icon-btn" onClick={s.back} aria-label="Close document"><Ic n="left" /></button>
        <div className="t"><b>{p.title}</b><span>Page {cur + 1} of {n || '…'}</span></div>
        <button className="icon-btn" onClick={() => setSearch(search == null ? '' : null)} aria-label="Search in document"><Ic n="search" c="s" /></button>
        <button className="icon-btn" onClick={share} aria-label="Share"><Ic n="share" c="s" /></button>
        <button className="icon-btn" onClick={download} aria-label="Download"><Ic n="download" c="s" /></button>
      </div>
      {search != null && (
        <div className="vs">
          <input autoFocus placeholder="Search in document" value={search} onChange={(e) => { setSearch(e.target.value); doSearch(e.target.value); }} aria-label="Search text" />
          <span>{search.length >= 2 ? (hits.length ? `Page ${hits.map((i) => i + 1).join(', ')}` : 'No matches') : ''}</span>
          <button className="icon-btn" style={{ color: '#fff' }} onClick={() => { if (hits.length) { const k = (hi - 1 + hits.length) % hits.length; setHi(k); jump(hits[k]); } }} aria-label="Previous match"><Ic n="left" c="s" /></button>
          <button className="icon-btn" style={{ color: '#fff' }} onClick={() => { if (hits.length) { const k = (hi + 1) % hits.length; setHi(k); jump(hits[k]); } }} aria-label="Next match"><Ic n="right" c="s" /></button>
        </div>
      )}
      {p.generated && <div className="gen-note">Generated from the partner's VCRF for this case</div>}
      <div className="pages" ref={box} onScroll={onScroll} onDoubleClick={() => setZ(z < 1.5 ? 2 : 1)} style={{ alignItems: z > 1 ? 'flex-start' : 'center' }}>
        {err && <div className="empty" style={{ color: '#fff' }}><b>{err}</b></div>}
        {!pages && !err && <div className="empty" style={{ color: '#fff' }}><span className="spin" /></div>}
        {pages?.map((pg, i) => (pg.img ? (
          <div key={i} className={cx('pagew', hits.includes(i) && 'hit')} style={{ width: W }}><img src={pg.img} alt={`Page ${i + 1} of ${p.title}`} loading="lazy" /><span className="pno">{i + 1}</span></div>
        ) : (
          <div key={i} className={cx('pagew', hits.includes(i) && 'hit')} data-gen="1" style={{ width: W, height: 842 * (W / 595) }}>
            <div className="gen-inner"><div style={{ transform: `scale(${W / 595})`, transformOrigin: 'top left', width: 595 }}>{pg.node}</div></div><span className="pno">{i + 1}</span>
          </div>
        )))}
      </div>
      <div className="vbar">
        <button onClick={() => jump(Math.max(0, cur - 1))} aria-label="Previous page" disabled={cur === 0}><Ic n="left" c="s" /></button>
        <span className="lab num">{cur + 1} / {n}</span>
        <button onClick={() => jump(Math.min(n - 1, cur + 1))} aria-label="Next page" disabled={cur >= n - 1}><Ic n="right" c="s" /></button>
        <span className="sep" />
        <button onClick={() => setZ(Math.max(1, z - 0.5))} aria-label="Zoom out"><Ic n="minus" c="s" /></button>
        <span className="lab num">{Math.round(z * 100)}%</span>
        <button onClick={() => setZ(Math.min(3, z + 0.5))} aria-label="Zoom in"><Ic n="plus" c="s" /></button>
      </div>
    </div>
  );
}

/* ---------- Generated VCRF — follows the supplied 4-page structure, filled from the partner's submission ---------- */
function vcrfPages(d) {
  const v = d.vehicle || {};
  const wh = vehicleCategory(v);
  const parts = PARTS[wh] || PARTS['4 Wheeler'];
  const V = d.vcrf || {};
  const P = V.pickup || { items: {}, photos: {} };
  const D = V.drop || { items: {}, photos: {} };
  const SO = V.signoff || {};
  const ts = fmtStamp(SO.at);
  const Head = ({ eb, title, sub }) => (
    <div className="top"><div><div className="eb">{eb}</div><h3>{title}</h3><div>{wh} • {sub}</div></div><img className="lg" src={logo} alt="" /></div>
  );
  const Foot = ({ n }) => <div className="foot"><div><b>ACROSS ASSIST</b><br />TRUST | CARE | PROTECT</div><div>Page {n} of 4</div></div>;
  const F = ({ l, val, full }) => <div className="f" style={full ? { gridColumn: '1/-1' } : undefined}><s>{l}</s><b>{val || ' '}</b></div>;
  const Sig = ({ src }) => (src ? <img className="sig" src={src} alt="Signature" style={{ objectFit: 'contain' }} /> : <div className="sig" />);
  const Ph = ({ list }) => (
    <div className="ph">
      {(list || []).length ? list.map((x, i) => <div key={i} style={{ backgroundImage: `url(${api.url(x.url)})`, backgroundSize: 'cover', backgroundPosition: 'center' }}><span>{fmtStamp(x.t)}<br />{x.gps}</span></div>) : <div style={st('display:grid;place-items:center;color:#6B7689')}>No photo</div>}
    </div>
  );
  const inc = d.incident || {};
  const drop = d.drop || null;
  const mob = String(d.customer?.mobile || '');
  return [
    {
      node: (
        <div className="a4"><Head eb="VEHICLE CONDITION REPORT" title="Vehicle Condition Report Form (VCRF)" sub="Roadside Assistance" />
          <div className="g2" style={st('margin-bottom:12px;max-width:380px')}>
            <div className="box" style={{ margin: 0 }}><div className="f" style={{ border: 0 }}><s style={st('font-weight:700;color:#1E2633')}>SRN NUMBER</s><b>{d.id}</b></div></div>
            <div className="box" style={{ margin: 0 }}><div className="f" style={{ border: 0 }}><s style={st('font-weight:700;color:#1E2633')}>CASE CREATION DATE</s><b>{fmtStamp(d.createdAt)}</b></div></div>
          </div>
          <div className="box"><h4>CUSTOMER DETAILS</h4><div className="g2"><F l="Customer Name" val={d.customer?.name} /><F l="Mobile Number" val={'XXXXXX' + mob.slice(-3)} /><F l="State" val={inc.state} /><F l="City" val={inc.city} /><F l="Incident Location" val={[inc.line1, inc.line2].filter(Boolean).join(', ')} full /><F l="Drop Location" val={drop ? [drop.line1, drop.line2].filter(Boolean).join(', ') : ''} full /></div></div>
          <div className="box"><h4>VEHICLE DETAILS</h4><div className="g2"><F l="Registration Number" val={v.reg} /><F l="Make" val={(v.make || '').toUpperCase()} /><F l="Model" val={v.model} /><F l="Engine Number" val={P.engine || v.engine} /><F l="Chassis Number" val={P.chassis || v.chassis} full /></div></div>
          <Foot n={1} />
        </div>
      ),
    },
    {
      node: (
        <div className="a4"><Head eb="PICKUP & DROP VERIFICATION · SECTION 02" title="Vehicle Parts & Accessories Checklist" sub="Confirm key parts & accessories are present at pickup and at drop-off" />
          <table><tbody>
            <tr><th>Component / Part</th><th style={st('width:70px;text-align:center')}>Pickup</th><th style={st('width:70px;text-align:center')}>Drop</th></tr>
            {parts.map((x) => <tr key={x}><td>{x}</td><td style={{ textAlign: 'center' }}><span className={cx('cb', P.items?.[x] && 'y')} /></td><td style={{ textAlign: 'center' }}>{d.tow && <span className={cx('cb', D.items?.[x] && 'y')} />}</td></tr>)}
          </tbody></table>
          <div className="g2" style={{ marginTop: 14 }}>
            <div className="box"><h4>PICKUP VERIFIED BY</h4><div className="f"><s>Customer Signature</s><Sig src={P.sigCust} /></div><div className="f"><s>Technician Signature</s><Sig src={P.sigTech} /></div></div>
            <div className="box"><h4>DROP VERIFIED BY</h4><div className="f"><s>Customer Signature</s><Sig src={D.sigCust} /></div><div className="f"><s>Dealer Signature</s><Sig src={D.sigDealer} /></div></div>
          </div>
          <Foot n={2} />
        </div>
      ),
    },
    {
      node: (
        <div className="a4"><Head eb="SECTION 03" title="Photo Documentation" sub="Capture photos at each stage of the assistance journey" />
          <div className="box" style={st('background:none;border:0;padding:0')}><h4>AT INCIDENT LOCATION</h4><Ph list={P.photos?.inc} /></div>
          <div className="box" style={st('background:none;border:0;padding:0;margin-top:14px')}><h4>VEHICLE LOADING</h4><Ph list={P.photos?.load} /></div>
          <div className="box" style={st('background:none;border:0;padding:0;margin-top:14px')}><h4>AT DROP LOCATION</h4><Ph list={D.photos?.drop} /></div>
          <Foot n={3} />
        </div>
      ),
    },
    {
      node: (
        <div className="a4"><Head eb="SECTION 04" title="Terms, Disclaimers & Declarations" sub="Please read the terms and conditions before signing" />
          <p style={st('font-style:italic;margin:0 0 10px')}>By signing this Vehicle Condition Report, the customer and the Across Assist technician confirm that they have read, understood and accepted the terms set out below.</p>
          <ol>{VCRF_TERMS.map((t) => <li key={t[0]}><b>{t[0]}</b><span>{t[1]}</span></li>)}</ol>
          <div className="g2" style={{ marginTop: 10 }}>
            <div className="box"><h4>CUSTOMER SIGN-OFF</h4><div className="f"><s>Signature</s><Sig src={SO.sigCust} /></div><div className="f"><s>Date & Time</s><b>{ts}</b></div></div>
            <div className="box"><h4>TECHNICIAN SIGN-OFF</h4><div className="f"><s>Signature</s><Sig src={SO.sigTech} /></div><div className="f"><s>Date & Time</s><b>{ts}</b></div></div>
          </div>
          <Foot n={4} />
        </div>
      ),
    },
  ];
}

export function VcrfList() {
  const s = useApp();
  const done = s.cases.filter((c) => c.state === 'done');
  return (
    <>
      <Header title="VCRF documents" />
      <div className="pad stack" style={st('--g:10px')}>
        {done.length ? done.map((c) => {
          const v = s.vehicles.find((x) => x.id === c.vehicleId);
          return <DocCard key={c.id} thumb={c.vcrf.legacyPdf ? VCRF_THUMB : null} title={`VCRF · ${c.id}`} sub={`${ISSUES[c.issue].t} · ${fmtD(c.completedAt)} · ${vName(v)}`} onClick={() => openVcrf(c)} state={c.vcrf.status === 'ready' ? 'ready' : 'generating'} />;
        }) : <div className="empty"><div className="eic"><Ic n="docCheck" c="l" /></div><div className="h-m">No reports yet</div><p className="sm muted" style={{ margin: 0 }}>A VCRF is created for every completed service.</p></div>}
      </div>
    </>
  );
}
