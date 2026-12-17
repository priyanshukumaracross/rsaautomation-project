import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { EVENTS, STAGES, customerStage, normalizeMobile, isIndianMobile } from '@rsa/shared';
import { useChat } from './store.js';
import { api, connectSocket, setUnauthorizedHandler, CUSTOMER_APP_URL } from './lib/api.js';
import logo from './logo.png';
import { useVoiceCall, quickPosition, fmtSecs } from './voiceCall.js';

const BOT = 'Saathi';
const fTime = (v) => (v ? new Date(v).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }) : '');
const dayLabel = (v) => {
  const d = new Date(v);
  const today = new Date();
  const y = new Date(Date.now() - 864e5);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
};

/* ---------- tiny icon set ---------- */
const P = {
  send: 'M3.4 20.4 21 12 3.4 3.6l-.01 6.53L16 12l-12.61 1.87z',
  pin: 'M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z',
  list: 'M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z',
  dots: 'M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  reply: 'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z',
  lock: 'M12 17a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm6-9h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM8.9 6a3.1 3.1 0 0 1 6.2 0v2H8.9z',
  close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  ai: 'M12 2 9.5 8.5 3 11l6.5 2.5L12 20l2.5-6.5L21 11l-6.5-2.5z',
  phone: 'M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.57.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02z',
  mic: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5.3-3a5.3 5.3 0 0 1-10.6 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11z',
  micoff: 'M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23A6.9 6.9 0 0 0 19 11zm-4.02.17L9 5.18V5a3 3 0 0 1 6 0v6zM4.27 3 3 4.27l6.01 6.01V11a3 3 0 0 0 4.07 2.8l1.66 1.66A5.3 5.3 0 0 1 6.7 11H5a7 7 0 0 0 6 6.92V21h2v-3.08a6.9 6.9 0 0 0 2.54-.9L19.73 21 21 19.73z',
  agent: 'M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0 2c-5.33 0-8 2.67-8 4v2h16v-2c0-1.33-2.67-4-8-4z',
};
const I = ({ n, s = 22 }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={P[n]} /></svg>
);
const Ticks = ({ m }) =>
  m.failed ? <span className="tk fail" title="Not sent">!</span> : m.pending ? <span className="tk">🕓</span> : (
    <svg className="tk read" width="16" height="11" viewBox="0 0 16 11" aria-label="Delivered"><path fill="currentColor" d="M11.07.65 4.98 6.74 2.2 3.97 1 5.17l3.98 3.98 7.3-7.3zM15 .65 8.9 6.74l-.6-.6-1.2 1.2 1.8 1.8 7.3-7.29z" /></svg>
  );

/** WhatsApp-style formatting: *bold* _italic_ ~strike~ and links. React escapes everything else. */
function Fmt({ text }) {
  const parts = String(text || '').split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|https?:\/\/\S+)/g);
  return parts.map((p, i) => {
    if (/^\*[^*]+\*$/.test(p)) return <b key={i}>{p.slice(1, -1)}</b>;
    if (/^_[^_]+_$/.test(p)) return <i key={i}>{p.slice(1, -1)}</i>;
    if (/^~[^~]+~$/.test(p)) return <s key={i}>{p.slice(1, -1)}</s>;
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noreferrer noopener">{p}</a>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

/* ================================================================ *
 * Login (mobile + OTP — same account as the customer app)
 * ================================================================ */
function Login() {
  const login = useChat((s) => s.login);
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState('mobile');
  const [channel, setChannel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const sendOtp = async (e) => {
    e.preventDefault();
    const m = normalizeMobile(mobile);
    if (!isIndianMobile(m)) return setErr('Enter a valid 10-digit Indian mobile number.');
    setBusy(true);
    setErr('');
    try {
      const r = await api.post('/api/auth/customer/otp', { mobile: m });
      setChannel(r.channel || null);
      setStep('otp');
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };
  const verify = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await api.post('/api/auth/customer/verify', { mobile: normalizeMobile(mobile), code });
      login(r.token);
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-top">
        <img src={logo} alt="" />
        <h1>Across Assist Chat</h1>
        <p>Roadside help in a chat. {BOT}, our AI assistant, registers your request, sends the nearest partner and keeps you updated until you’re back on the road.</p>
      </div>
      <form className="login-card" onSubmit={step === 'mobile' ? sendOtp : verify}>
        {step === 'mobile' ? (
          <>
            <label htmlFor="m">Your registered mobile number</label>
            <div className="mob"><span>+91</span><input id="m" inputMode="numeric" autoComplete="tel-national" maxLength={14} value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="98765 43210" autoFocus /></div>
          </>
        ) : (
          <>
            <label htmlFor="c">Enter the 6-digit code sent to +91 {normalizeMobile(mobile)}</label>
            <input id="c" className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="••••••" autoFocus />
            <div className="hint">
              {channel === 'whatsapp' ? 'We sent the code on WhatsApp.' : channel === 'dev' ? 'Demo number: enter any 6 digits.' : 'Check your messages for the code.'}{' '}
              <button type="button" className="lnk" onClick={() => { setStep('mobile'); setCode(''); }}>Change number</button>
            </div>
          </>
        )}
        {err && <div className="err" role="alert">{err}</div>}
        <button className="cta" disabled={busy || (step === 'otp' && code.length !== 6)}>{busy ? <span className="spin" /> : step === 'mobile' ? 'Get code' : 'Start chatting'}</button>
        <p className="fine"><I n="lock" s={12} /> Your chat is linked to your Across Assist plan.</p>
      </form>
    </div>
  );
}

/* ================================================================ *
 * Case banner — the live journey of the claim in the chat header
 * ================================================================ */
function CaseBanner({ c }) {
  const [open, setOpen] = useState(false);
  const stage = c.state === 'cancelled' ? -1 : customerStage(c.status);
  const steps = STAGES.map((s, i) => ({ ...s, i })).filter((s) => !(c.skip || []).includes(s.i));
  const label = c.state === 'cancelled' ? 'Cancelled' : STAGES[stage]?.t || 'Case created';
  return (
    <div className={`case ${c.state}`}>
      <button className="case-h" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className={`dot ${c.state === 'active' ? 'live' : ''}`} />
        <div className="grow">
          <b>{label}</b>
          <small>
            {c.id}
            {c.partner ? ` · ${c.partner.org}` : ''}
            {c.state === 'active' && c.eta != null && c.partner ? ` · ETA ${c.eta} min` : ''}
          </small>
        </div>
        <span className="chev">{open ? '▲' : '▼'}</span>
      </button>
      {c.state !== 'cancelled' && (
        <div className="bar">{steps.map((s) => <i key={s.k} className={s.i <= stage ? 'on' : ''} />)}</div>
      )}
      {open && (
        <div className="case-b">
          <ol>
            {steps.map((s) => (
              <li key={s.k} className={s.i < stage ? 'done' : s.i === stage ? 'now' : ''}>
                <b>{s.t}</b>
                {c.times?.[s.i] && <small>{fTime(c.times[s.i])}</small>}
              </li>
            ))}
          </ol>
          {c.partner && (
            <div className="partner">
              <div><b>{c.partner.name}</b><small>{c.partner.org} · {c.partner.veh}{c.partner.plate ? ` · ${c.partner.plate}` : ''}</small></div>
              {c.partner.phone && <a className="call-link" href={`tel:${String(c.partner.phone).replace(/\s/g, '')}`}>Call</a>}
            </div>
          )}
          {CUSTOMER_APP_URL && c.state === 'active' && <a className="track" href={CUSTOMER_APP_URL} target="_blank" rel="noreferrer">Track live on the map ↗</a>}
        </div>
      )}
    </div>
  );
}

/* ================================================================ *
 * Messages
 * ================================================================ */
/** One OpenStreetMap tile (zoom 16) with a pin at the exact point — no map library needed. */
function MapTile({ lat, lng }) {
  const z = 16;
  const n = 2 ** z;
  const x = ((Number(lng) + 180) / 360) * n;
  const r = (Number(lat) * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  return (
    <span className="tile" style={{ backgroundImage: `url(https://tile.openstreetmap.org/${z}/${tx}/${ty}.png)`, backgroundPosition: `${130 - (x - tx) * 256}px ${65 - (y - ty) * 256}px` }}>
      <span className="mpin"><I n="pin" s={30} /></span>
    </span>
  );
}

function Bubble({ m, onReply, onList, onLocation, locBusy }) {
  const mine = m.direction === 'out';
  const x = m.msg || {};
  const time = (
    <span className="meta">{fTime(m.at)}{mine && <Ticks m={m} />}</span>
  );
  let body;
  if (x.type === 'location') {
    const { lat, lng, address } = x.location || {};
    body = (
      <a className="loc" href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer">
        <MapTile lat={lat} lng={lng} />
        <span><I n="pin" s={16} /> {address || `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`}</span>
      </a>
    );
  } else if (x.type === 'reply') {
    body = <span className="txt"><span className="rp"><I n="reply" s={13} /></span>{x.text}</span>;
  } else {
    body = <span className="txt"><Fmt text={x.text} /></span>;
  }
  return (
    <div className={`row-m ${mine ? 'me' : 'them'}`}>
      <div className={`bub ${mine ? 'me' : 'them'}`}>
        {m.sender === 'agent' && <span className="who agent"><I n="agent" s={12} /> {m.agentName || 'Agent'} · Across Assist</span>}
        {body}
        {time}
      </div>
      {!mine && x.type === 'buttons' && (
        <div className="qr">{x.buttons.map((b) => <button key={b.id} onClick={() => onReply(b.id, b.title)}><I n="reply" s={15} /> {b.title}</button>)}</div>
      )}
      {!mine && x.type === 'list' && (
        <div className="qr"><button onClick={() => onList(x)}><I n="list" s={16} /> {x.button || 'Choose'}</button></div>
      )}
      {!mine && x.type === 'location_request' && (
        <div className="qr"><button onClick={onLocation} disabled={locBusy}><I n="pin" s={16} /> {locBusy ? 'Getting your location…' : 'Send current location'}</button></div>
      )}
    </div>
  );
}

function ListSheet({ list, onPick, onClose }) {
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true">
        <div className="sheet-h"><button onClick={onClose} aria-label="Close"><I n="close" /></button><b>{list.button || 'Choose'}</b></div>
        <div className="sheet-b">
          {list.rows.map((r) => (
            <button key={r.id} className="opt" onClick={() => onPick(r.id, r.title)}>
              <span className="grow"><b>{r.title}</b>{r.description && <small>{r.description}</small>}</span><span className="radio" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// A new chat starts by choosing the language; the assistant then replies only in that language.
const LANG_START = [
  { id: 'LANG:en', title: 'English' },
  { id: 'LANG:hi', title: 'हिंदी (Hindi)' },
];

/* ================================================================ *
 * In-app voice call with the AI agent
 * ================================================================ */
function CallSheet({ call, onClose }) {
  const { state, speaking, muted, error, secs, lines, end, toggleMute } = call;
  const live = state === 'live';
  const done = state === 'ended' || state === 'error';
  const capRef = useRef(null);
  useEffect(() => {
    capRef.current?.scrollTo({ top: capRef.current.scrollHeight, behavior: 'smooth' });
  }, [lines.length]);
  return (
    <div className="callscr" role="dialog" aria-modal="true" aria-label={`Voice call with ${BOT}`}>
      <div className="call-h">
        <div className={`call-av ${live && speaking ? 'talk' : ''}`}><img src={logo} alt="" /></div>
        <div className="call-name">{BOT} <span className="ai"><I n="ai" s={10} /> AI</span></div>
        <div className="call-st" aria-live="polite">
          {state === 'connecting' ? 'Connecting…' : live ? `${speaking ? 'Speaking' : 'Listening'} · ${fmtSecs(secs)}` : state === 'ended' ? `Call ended · ${fmtSecs(secs)}` : 'Call failed'}
        </div>
      </div>
      <div className="call-cap" ref={capRef}>
        {lines.length === 0 && !done && <p className="call-hint">Speak in Hindi or English. Your updates and the tracking link will appear in this chat.</p>}
        {lines.map((l, i) => <p key={i} className={l.who}>{l.text}</p>)}
        {error && <p className="call-err" role="alert">{error}</p>}
      </div>
      <div className="call-b">
        {!done ? (
          <>
            <button className={`call-btn ${muted ? 'on' : ''}`} onClick={toggleMute} disabled={!live} aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'}>
              <I n={muted ? 'micoff' : 'mic'} s={26} />
            </button>
            <button className="call-btn end" onClick={end} aria-label="End call"><I n="phone" s={28} /></button>
          </>
        ) : (
          <button className="cta" onClick={onClose}>Back to chat</button>
        )}
      </div>
    </div>
  );
}

/** Two short bursts, like a phone ringing (WebAudio; silent if the browser blocks audio). */
let actx = null;
function ringTone() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.5].forEach((st) => {
      for (let i = 0; i < 8; i++) {
        const o = actx.createOscillator();
        const g = actx.createGain();
        const t = actx.currentTime + st + i * 0.05;
        o.frequency.value = i % 2 ? 440 : 480;
        g.gain.setValueAtTime(0.12, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
        o.connect(g).connect(actx.destination);
        o.start(t);
        o.stop(t + 0.05);
      }
    });
  } catch {}
  navigator.vibrate?.([400, 200, 400]);
}

const RING_LABEL = {
  status_update: 'Partner confirmed — calling with the arrival time…',
  eta_revised: 'Calling with an updated arrival time…',
  on_the_way: 'Your partner is on the way…',
  arrival_confirm: 'Has the partner reached you?',
  drop_reached: 'Your vehicle reached the drop location…',
  closure_confirm: 'Is your vehicle fine now?',
};

/** "Across Assist calling…" — the status call after a partner confirms (or revises) their arrival time. */
function IncomingCall({ ring, onAnswer, onDecline }) {
  useEffect(() => {
    ringTone();
    const i = setInterval(ringTone, 2500);
    const t = setTimeout(onDecline, Math.max(0, ring.expiresAt - Date.now()));
    return () => { clearInterval(i); clearTimeout(t); };
  }, [ring.id]);
  return (
    <div className="callscr" role="alertdialog" aria-modal="true" aria-label="Incoming call from Across Assist">
      <div className="call-h">
        <div className="call-av ringing"><img src={logo} alt="" /></div>
        <div className="call-name">Across Assist</div>
        <div className="call-st">{RING_LABEL[ring.purpose] || 'Calling about your request…'}</div>
      </div>
      <div className="call-cap"><p className="call-hint">{ring.data?.partner || ''}{ring.data?.etaMin && ['status_update', 'eta_revised', 'on_the_way'].includes(ring.purpose) ? ` · about ${ring.data.etaMin} min` : ''}</p></div>
      <div className="call-b">
        <button className="call-btn end" onClick={onDecline} aria-label="Decline"><I n="phone" s={28} /></button>
        <button className="call-btn answer" onClick={onAnswer} aria-label="Answer"><I n="phone" s={28} /></button>
      </div>
      <p className="call-note">Declining is fine — the same update is in this chat.</p>
    </div>
  );
}

function Chat() {
  const { me, messages, typing, mode, agentName, activeCase, connected, available, voice, error, ring } = useChat();
  const { sendText, sendReply, sendLocation, set, logout } = useChat.getState();
  const [text, setText] = useState('');
  const [list, setList] = useState(null);
  const [menu, setMenu] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const [locErr, setLocErr] = useState('');
  const end = useRef(null);
  const ta = useRef(null);
  const [calling, setCalling] = useState(false);
  const call = useVoiceCall(useCallback(async (args) => api.post('/api/chat/voice-call', args?.ringId ? { ringId: args.ringId } : (await quickPosition()) || {}), []));
  const answerRing = () => {
    const r = useChat.getState().ring;
    useChat.getState().set({ ring: null });
    setMenu(false);
    setCalling(true);
    call.start({ ringId: r.id });
  };
  const startCall = () => {
    setMenu(false);
    setCalling(true);
    call.start();
  };
  const closeCall = () => {
    setCalling(false);
    call.reset();
  };

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages.length, typing]);

  const submit = (e) => {
    e?.preventDefault();
    if (!text.trim()) return;
    sendText(text);
    setText('');
    ta.current?.focus();
  };

  const shareLocation = () => {
    setLocErr('');
    if (!navigator.geolocation) return setLocErr('Location is not available on this device. Type your address instead.');
    setLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (p) => {
        const loc = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) };
        try {
          const g = await api.get(`/api/geo/reverse?lat=${loc.lat}&lng=${loc.lng}`);
          const addr = [g?.line1, g?.line2].filter(Boolean).join(', ');
          if (addr && !/^Pinned location/.test(addr)) loc.address = addr.slice(0, 300);
        } catch {}
        setLocBusy(false);
        sendLocation(loc);
      },
      (e) => {
        setLocBusy(false);
        setLocErr(e.code === 1 ? 'Location permission was denied. Allow it in your browser, or type your address.' : 'Could not get your location. Type your address instead.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  };

  let lastDay = '';
  const title = mode === 'agent' ? agentName || 'Agent' : BOT;
  const sub = typing && mode === 'bot' ? 'typing…' : mode === 'agent' ? 'Across Assist support agent' : connected ? 'AI assistant · online' : 'connecting…';

  return (
    <div className="app">
      <header className="top">
        <div className="av">{mode === 'agent' ? <I n="agent" s={22} /> : <img src={logo} alt="" />}</div>
        <div className="grow">
          <div className="name">{title} {mode === 'bot' && <span className="ai"><I n="ai" s={10} /> AI</span>}</div>
          <div className={`st ${typing ? 'typing' : ''}`}>{sub}</div>
        </div>
        {voice && mode === 'bot' && <button className="ib" aria-label={`Call ${BOT}`} title={`Talk to ${BOT}`} onClick={startCall}><I n="phone" /></button>}
        <button className="ib" aria-label="Menu" onClick={() => setMenu(!menu)}><I n="dots" /></button>
        {menu && (
          <div className="menu" onMouseLeave={() => setMenu(false)}>
            <div className="who-am-i">{[me?.first, me?.last].filter(Boolean).join(' ') || 'Customer'}<small>+91 {me?.mobile}</small></div>
            <button onClick={() => { setMenu(false); sendReply('LANG_MENU', 'Change language / भाषा बदलें'); }}>Change language · भाषा बदलें</button>
            <button onClick={() => { setMenu(false); sendText('Talk to an agent'); }}>Talk to an agent</button>
            <button onClick={() => { setMenu(false); logout(); }}>Log out</button>
          </div>
        )}
      </header>
      {activeCase && <CaseBanner c={activeCase} />}

      <main className="wall">
        <div className="enc"><I n="lock" s={11} /> Chat with Across Assist. {BOT} is an AI assistant and can make mistakes; an agent can join anytime.</div>
        {!available && <div className="enc warn">The assistant is offline right now. Please call 0120-4501405.</div>}
        {messages.map((m) => {
          const d = dayLabel(m.at);
          const chip = d !== lastDay ? <div className="day">{d}</div> : null;
          lastDay = d;
          return (
            <Fragment key={m.id}>
              {chip}
              <Bubble m={m} onReply={sendReply} onList={setList} onLocation={shareLocation} locBusy={locBusy} />
            </Fragment>
          );
        })}
        {typing && mode === 'bot' && <div className="row-m them"><div className="bub them typing-b"><i /><i /><i /></div></div>}
        <div ref={end} />
      </main>

      {messages.length === 0 && (
        <div className="starters lang-start">
          <p>Choose your language · अपनी भाषा चुनें</p>
          {LANG_START.map((l) => <button key={l.id} onClick={() => sendReply(l.id, l.title)}>{l.title}</button>)}
        </div>
      )}
      {(error || locErr) && <div className="toast" role="alert" onClick={() => { set({ error: '' }); setLocErr(''); }}>{locErr || error}</div>}

      <form className="compose" onSubmit={submit}>
        <div className="field">
          <textarea ref={ta} rows={1} value={text} maxLength={2000} placeholder="Message" onChange={(e) => setText(e.target.value)}
            onFocus={() => setTimeout(() => end.current?.scrollIntoView({ block: 'end' }), 300)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && submit(e)} />
          <button type="button" className="ib clip" aria-label="Share current location" onClick={shareLocation} disabled={locBusy}><I n="pin" s={20} /></button>
        </div>
        <button className="sendb" aria-label="Send" disabled={!text.trim()}><I n="send" s={20} /></button>
      </form>

      {list && <ListSheet list={list} onClose={() => setList(null)} onPick={(id, t) => { setList(null); sendReply(id, t); }} />}
      {calling && <CallSheet call={call} onClose={closeCall} />}
      {!calling && ring && <IncomingCall ring={ring} onAnswer={answerRing} onDecline={() => useChat.getState().declineRing()} />}
    </div>
  );
}

/* ================================================================ */
export default function App() {
  const token = useChat((s) => s.token);
  const loaded = useChat((s) => s.loaded);
  const [loadErr, setLoadErr] = useState('');

  useEffect(() => setUnauthorizedHandler(() => useChat.getState().logout()), []);

  useEffect(() => {
    if (!token) return;
    const st = useChat.getState();
    const load = () => st.load().then(() => setLoadErr('')).catch((e) => setLoadErr(e.message));
    load();
    const so = connectSocket(token);
    so.on('connect', () => {
      useChat.getState().set({ connected: true });
      if (useChat.getState().loaded) load(); // catch up on anything missed while offline
    });
    so.on('disconnect', () => useChat.getState().set({ connected: false }));
    so.on('connect_error', (e) => e.message === 'unauthorized' && useChat.getState().logout());
    so.on(EVENTS.CHAT_MESSAGE, (m) => useChat.getState().receive(m));
    so.on(EVENTS.CASE_UPDATE, (c) => useChat.getState().setCase(c));
    so.on(EVENTS.VOICE_RING, (m) => useChat.getState().onRing(m));
    return () => so.disconnect();
  }, [token]);

  if (!token) return <Login />;
  if (!loaded) {
    return (
      <div className="splash">
        <img src={logo} alt="" />
        {loadErr ? <><p>{loadErr}</p><button className="cta" onClick={() => location.reload()}>Retry</button></> : <span className="spin dark" />}
      </div>
    );
  }
  return <Chat />;
}
