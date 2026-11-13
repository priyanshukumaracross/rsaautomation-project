import { useEffect, useRef, useState } from 'react';
import { HELP, isIndianMobile } from '@rsa/shared';
import { useApp, maskMobile } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, Header, Spin, helplineSheet, logo, st, cx } from '../ui/kit.jsx';

export function Splash() {
  return (
    <div style={st('flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px;background:#fff')}>
      <img src={logo} alt="Across Assist — Trust | Care | Protect" style={{ width: 168 }} />
      <div className="btn" style={{ width: 'auto', color: 'var(--blue)' }}><Spin /></div>
    </div>
  );
}

export function Login({ p }) {
  const { mobile, set, go } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const inp = useRef(null);
  useEffect(() => {
    setTimeout(() => inp.current?.focus(), 50);
  }, []);
  const ok = isIndianMobile(mobile);
  const fieldErr = mobile.length === 10 && !ok ? 'Indian mobile numbers start with 6, 7, 8 or 9.' : err;

  async function send(e) {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api.post('/api/auth/customer/otp', { mobile });
      set({ otpLocked: false, otpChannel: r.channel });
      go('otp');
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={st('flex:1;display:flex;flex-direction:column;background:#fff;padding:28px 24px 24px')}>
      <img src={logo} alt="Across Assist — Trust | Care | Protect" style={{ width: 112 }} />
      <div style={{ marginTop: 40 }} className="stack">
        <h1 className="h-xl">Roadside assistance, whenever you need it.</h1>
        <p className="muted" style={{ margin: 0 }}>Log in with the mobile number linked to your plan.</p>
      </div>
      {p.expired && <div className="note info" style={{ marginTop: 20 }}><Ic n="lock" c="s" /><span>For your security, please verify your number again. Any active request is safe.</span></div>}
      <form className="stack" style={st('margin-top:28px;--g:10px')} onSubmit={send}>
        <label className="field"><span className="sm" style={st('font-weight:700;color:var(--ink-2)')}>Mobile number</span>
          <div className="input-pre"><span className="pre">+91</span>
            <input ref={inp} id="mob" inputMode="numeric" autoComplete="tel-national" maxLength={10} placeholder="98765 43210" value={mobile}
              onChange={(e) => { setErr(''); set({ mobile: e.target.value.replace(/\D/g, '').slice(0, 10) }); }} aria-describedby="moberr" />
          </div>
        </label>
        {fieldErr && <div id="moberr" className="err"><Ic n="alert" c="xs" />{fieldErr}</div>}
        <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={!ok || busy}>{busy ? <><Spin /> Sending code</> : 'Continue'}</button>
      </form>
      <p className="xs muted" style={st('margin:14px 0 0;text-align:center')}>By continuing you agree to our <span className="link xs" onClick={() => go('legal', { k: 'terms' })}>Terms</span> and <span className="link xs" onClick={() => go('legal', { k: 'privacy' })}>Privacy Policy</span>.</p>
      <div style={st('margin-top:auto;padding-top:28px')}>
        <button className="note grey" style={st('width:100%;text-align:left')} onClick={() => helplineSheet('You can request roadside assistance over the phone without logging in.')}>
          <Ic n="phone" c="s" /><span><b style={{ color: 'var(--ink)' }}>Stuck on the road right now?</b><br />Call <span className="mono">{HELP.lines[0]}</span> — no login needed.</span>
        </button>
      </div>
    </div>
  );
}

export function Otp() {
  const { mobile, otpLocked, otpChannel, set, go, setToken } = useApp();
  const viaWa = otpChannel === 'whatsapp';
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState(null); // {icon, text, expired}
  const [state, setState] = useState(''); // '' | bad | ok
  const [left, setLeft] = useState(30);
  const inp = useRef(null);

  useEffect(() => {
    if (otpLocked) return;
    setTimeout(() => inp.current?.focus(), 50);
  }, [otpLocked]);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  const changeNumber = () => {
    set({ stack: [] });
    go('login', {}, { replace: true });
  };

  async function resend() {
    try {
      await api.post('/api/auth/customer/otp', { mobile });
      useApp.getState().showToast(`New code sent${viaWa ? ' on WhatsApp' : ''} to ${maskMobile(mobile)}`, 'msg');
      setCode('');
      setMsg(null);
      setState('');
      setLeft(30);
      inp.current?.focus();
    } catch (e) {
      setMsg({ icon: 'alert', text: e.message });
    }
  }

  async function onInput(v) {
    v = v.replace(/\D/g, '').slice(0, 6);
    setCode(v);
    setState('');
    if (v.length < 6) return;
    inp.current?.blur();
    try {
      const r = await api.post('/api/auth/customer/verify', { mobile, code: v });
      setState('ok');
      setTimeout(() => {
        setToken(r.token);
        set({ stack: [] });
        go('verify', {}, { replace: true });
      }, 350);
    } catch (e) {
      if (e.code === 'locked') {
        set({ otpLocked: true });
        return;
      }
      setState('bad');
      setCode('');
      setMsg(e.code === 'expired' ? { icon: 'clock', text: 'This code has expired.', expired: true } : { icon: 'alert', text: e.message });
      if (e.code !== 'expired') inp.current?.focus();
    }
  }

  return (
    <div style={st('flex:1;display:flex;flex-direction:column;background:#fff')}>
      <div className="hdr white" style={st('border:0;background:#fff')}>
        <button className="icon-btn" onClick={changeNumber} aria-label="Back"><Ic n="left" /></button><div className="t" />
      </div>
      <div style={{ padding: '8px 24px 24px' }} className="stack">
        <h1 className="h-l">Enter the 6-digit code</h1>
        <p className="muted" style={{ margin: 0 }}>Sent {viaWa ? 'on WhatsApp' : 'by SMS'} to <b style={{ color: 'var(--ink)' }}>{maskMobile(mobile)}</b> · <span className="link" onClick={changeNumber}>Change</span></p>
        {otpLocked ? (
          <>
            <div className="note bad"><Ic n="lock" c="s" /><span><b>Too many incorrect attempts.</b><br />For your security, you can try again in 10 minutes. If you need help now, call us.</span></div>
            <button className="btn btn-primary" onClick={() => helplineSheet()}>Call {HELP.lines[0]}</button>
          </>
        ) : (
          <>
            <div className={cx('otp', state)} id="otp" onClick={() => inp.current?.focus()}>
              <input ref={inp} id="otpIn" inputMode="numeric" autoComplete="one-time-code" maxLength={6} aria-label="One-time code" value={code} onChange={(e) => onInput(e.target.value)} />
              {Array.from({ length: 6 }, (_, i) => <div key={i} className={cx('box', i === Math.min(code.length, 5) && 'cur')}>{code[i] || ''}</div>)}
            </div>
            {msg && (
              <div className="err"><Ic n={msg.icon} c="xs" />{msg.text}{msg.expired && <> <button className="link xs" onClick={resend}>Send a new code</button></>}</div>
            )}
            <div className="row between sm">
              <span className="muted">Didn't get it?</span>
              {left > 0 ? <span className="muted num">Resend in 0:{String(left).padStart(2, '0')}</span> : <button className="link" onClick={resend}>Resend code</button>}
            </div>
            {otpChannel === 'dev' && (
              <div className="note grey xs"><Ic n="info" c="xs" /><span>Test mode: no message is sent — any 6 digits verify. <b>000000</b> shows a wrong code, <b>111111</b> an expired code.</span></div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function Verify() {
  return (
    <div style={{ padding: '24px 20px' }} className="stack">
      <div className="row" style={st('--g:12px')}><div className="btn" style={st('width:auto;color:var(--blue);min-height:0')}><Spin /></div><b>Verified. Finding your plans and vehicles…</b></div>
      <div className="skel" style={st('height:24px;width:60%')} />
      <div className="skel" style={{ height: 110 }} />
      <div className="skel" style={st('height:200px;border-radius:24px')} />
      <div className="skel" style={{ height: 130 }} />
    </div>
  );
}
