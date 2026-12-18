// Call recordings: every bot call with the customer or the partner, listed under its case, with player + transcript.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SERVICES } from '@rsa/shared';
import { api, fetchBlob } from '../lib/api.js';
import { useCrm } from '../store.js';
import { Ic, cx, fDT, dur, StatusBadge } from '../ui.jsx';

export const PURPOSE = {
  web: 'Customer called', inbound: 'Customer called', status_update: 'Partner confirmed', on_the_way: 'Partner on the way', eta_revised: 'Delay update', arrival_confirm: 'Arrival check',
  drop_reached: 'Reached drop location', closure_confirm: 'Closing call & rating', drop_callback: 'Call back', vendor_offer: 'Case offer', eta_check: 'Partner arrival check',
};
const MOOD = { angry: 'b-bad', distressed: 'b-bad', frustrated: 'b-warn' };

/** "Agent [3s]: …" lines → turns */
const turnsOf = (t) => String(t || '').split('\n').map((l) => l.match(/^(Agent|Customer) \[(\d+|-)s\]: (.*)$/)).filter(Boolean).map((m) => ({ bot: m[1] === 'Agent', sec: Number(m[2]) || 0, text: m[3] }));

function Call({ c }) {
  const { showToast } = useCrm();
  const [src, setSrc] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const url = useRef(null);
  const audio = useRef(null);
  useEffect(() => () => url.current && URL.revokeObjectURL(url.current), []);
  // Loaded on the first click only: a long list must not download every call.
  const load = async () => {
    if (url.current) return url.current;
    setBusy(true);
    try {
      url.current = URL.createObjectURL(await fetchBlob(`/api/crm/journey/recordings/${c.id}/audio`));
      return url.current;
    } catch (e) {
      showToast(e.message, 'bad');
      return null;
    } finally {
      setBusy(false);
    }
  };
  const play = async () => setSrc(await load());
  const download = async () => {
    const u = await load();
    if (!u) return;
    const a = document.createElement('a');
    a.href = u;
    a.download = `${c.caseId || 'call'}-${c.purpose || 'call'}-${c.id}.mp3`;
    a.click();
  };
  const seek = (sec) => {
    if (!audio.current) return;
    audio.current.currentTime = sec;
    audio.current.play().catch(() => {});
  };
  const turns = turnsOf(c.transcript);
  return (
    <div className="rec">
      <div className="row between wrap">
        <div className="row wrap">
          <span className={cx('badge nodot', c.with === 'partner' ? 'b-pur' : 'b-blue')}>{c.with === 'partner' ? 'Partner' : 'Customer'}</span>
          <b className="sm">{PURPOSE[c.purpose] || 'Voice call'}</b>
          {c.sentiment in MOOD && <span className={cx('badge nodot', MOOD[c.sentiment])}>{c.sentiment}</span>}
          {c.dropped && <span className="badge b-warn nodot">Call dropped</span>}
          {c.flags.length > 0 && <span className="badge b-warn nodot" title={c.flags.map((f) => f.label).join('\n')}>Check: {c.flags.length}</span>}
        </div>
        <span className="xs muted">{c.name ? `${c.name} · ` : ''}{fDT(c.at)} · {dur(c.durationSec)}</span>
      </div>
      {src
        ? <audio ref={audio} controls autoPlay src={src} onError={() => { showToast('This recording could not be played.', 'bad'); setSrc(null); }} />
        : null}
      <div className="row wrap">
        {!src && <button className="btn btn-primary btn-sm" disabled={busy} onClick={play}>{busy ? <span className="spin" /> : <span aria-hidden="true">▶</span>} {busy ? 'Loading…' : 'Play'}</button>}
        {turns.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setOpen(!open)}><Ic n="msg" c="s" /> {open ? 'Hide' : 'Show'} transcript</button>}
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={download}><Ic n="download" c="s" /> Download</button>
      </div>
      {open && (
        <div className="rec-t">
          {turns.map((t, i) => (
            <div key={i}>
              <button className="link mono xs" disabled={!src} title={src ? 'Play from here' : 'Press Play first'} onClick={() => seek(t.sec)}>{Math.floor(t.sec / 60)}:{String(t.sec % 60).padStart(2, '0')}</button>
              <span><b>{t.bot ? 'Bot' : c.with === 'partner' ? 'Partner' : 'Customer'}:</b> {t.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** On the case page. */
export function CaseCalls({ c }) {
  const [calls, setCalls] = useState(null);
  const [err, setErr] = useState(null);
  const load = useCallback(() => api.get(`/api/crm/journey/cases/${c.id}/calls`).then((x) => { setCalls(x); setErr(null); }).catch((e) => setErr(e.message)), [c.id]);
  useEffect(() => {
    load();
  }, [load, c.status]);
  return (
    <div className="card">
      <div className="card-h"><h2>Call recordings</h2><div className="row"><span className="xs muted">{calls ? `${calls.length} call${calls.length === 1 ? '' : 's'}` : ''}</span><button className="btn btn-ghost btn-sm" title="Refresh" aria-label="Refresh calls" onClick={load}><Ic n="refresh" c="s" /></button></div></div>
      {err ? <div className="rec sm" style={{ color: 'var(--bad)' }}>{err}</div> : calls?.length ? calls.map((x) => <Call key={x.id} c={x} />) : <div className="rec sm muted">{calls ? 'No calls on this case yet. A recording appears about a minute after the call ends.' : 'Loading…'}</div>}
    </div>
  );
}

export function Recordings() {
  const [sp, setSp] = useSearchParams();
  const unlinked = sp.get('tab') === 'other';
  const [q, setQ] = useState(sp.get('q') || '');
  const [page, setPage] = useState(0);
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [openId, setOpenId] = useState(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const x = await api.get(`/api/crm/journey/recordings?page=${page}&unlinked=${unlinked}&q=${encodeURIComponent(q.trim())}`);
      if (n === seq.current) { setD(x); setErr(null); }
    } catch (e) {
      if (n === seq.current) setErr(e.message);
    }
  }, [q, page, unlinked]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  const tab = (other) => { setPage(0); setD(null); setSp(other ? { tab: 'other' } : {}); };
  const empty = d && !d.cases.length && !d.calls.length;
  return (
    <div className="stack" style={{ '--g': '14px' }}>
      <div className="row between wrap">
        <div className="tabs"><button className={cx(!unlinked && 'on')} onClick={() => tab(false)}>By case</button><button className={cx(unlinked && 'on')} onClick={() => tab(true)}>Calls without a case</button></div>
        <div className="row">
          {!unlinked && <input className="input" style={{ width: 320 }} aria-label="Search recordings" placeholder="Search case ID, customer, mobile, plate, partner" value={q} onChange={(e) => { setPage(0); setQ(e.target.value); }} />}
          <button className="btn btn-ghost" title="Refresh" aria-label="Refresh" onClick={load}><Ic n="refresh" c="s" /></button>
        </div>
      </div>
      {err && <div className="note bad"><Ic n="alert" c="s" /><span>{err}</span></div>}
      {!d && !err && <div className="empty"><span className="spin" /></div>}
      {empty && <div className="empty"><b>{q && !unlinked ? 'No matching recordings' : 'No recordings yet'}</b><span className="muted">{q && !unlinked ? 'Try a case ID, mobile number or plate.' : 'Calls appear here about a minute after they end.'}</span></div>}
      {d?.cases.map((c) => {
        const open = openId === c.id;
        return (
          <div key={c.id} className="card">
            <div className="rec-h">
              <button className="rec-x" aria-expanded={open} onClick={() => setOpenId(open ? null : c.id)}>
                <span style={{ transform: open ? 'rotate(180deg)' : undefined, display: 'inline-flex' }}><Ic n="down" c="s" /></span>
                <span><b className="mono">{c.id}</b><span className="xs muted" style={{ display: 'block' }}>{c.customer} · {c.vehicle} · {c.reg} · {SERVICES[c.service]?.t || c.service}{c.partner ? ` · ${c.partner}` : ''}</span></span>
              </button>
              <div className="row wrap"><StatusBadge c={c} /><span className="badge b-grey nodot">{c.calls.length} call{c.calls.length === 1 ? '' : 's'}</span><span className="xs muted">{fDT(c.lastAt)}</span><Link className="btn btn-ghost btn-sm" to={`/cases/${c.id}`}>Open case</Link></div>
            </div>
            {open && c.calls.map((x) => <Call key={x.id} c={x} />)}
          </div>
        );
      })}
      {d?.calls.length > 0 && <div className="card">{d.calls.map((x) => <Call key={x.id} c={x} />)}</div>}
      {d && (page > 0 || d.more) && <div className="row between"><button className="btn btn-ghost btn-sm" disabled={!page} onClick={() => setPage(page - 1)}>Newer</button><span className="xs muted">Page {page + 1}</span><button className="btn btn-ghost btn-sm" disabled={!d.more} onClick={() => setPage(page + 1)}>Older</button></div>}
    </div>
  );
}
