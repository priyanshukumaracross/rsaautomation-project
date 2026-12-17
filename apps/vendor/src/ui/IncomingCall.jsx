/**
 * "Across Assist calling…" — every new offer rings like a phone call inside the Vendor App (free, online only).
 * Answer starts the partner voice agent (ElevenLabs), which reads the case details and records accept / decline.
 * The same screen rings for the arrival check: the ETA you gave has passed, so Across Assist asks whether you have
 * reached or how many more minutes you need (the customer is then told).
 * Lives at app level so the call keeps going when the offer turns into "accepted" underneath it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { SERVICES, EVENTS } from '@rsa/shared';
import { useV } from '../store.js';
import { api } from '../lib/api.js';
import { SND } from '../lib/sound.js';
import { useVoiceCall, fmtSecs } from '../lib/voiceCall.js';
import { startRinging, stopRinging } from '@rsa/shared/ringer';
import { acceptTimerOn } from '../lib/sla.js';

const RING_MS = 45_000;
import { Ic, cx, cd, useNow } from './kit.jsx';

let voiceAvail = null; // null = not checked yet
const checkVoice = () =>
  voiceAvail !== null
    ? Promise.resolve(voiceAvail)
    : api.get('/api/vendor/voice').then((r) => (voiceAvail = !!r.available)).catch(() => (voiceAvail = false));

/**
 * ringing = caseId of an offer ringing; check = arrival-check ring from the server ({ id, caseId, data, expiresAt });
 * active = caseId being talked about (+ activeRing for a check call); handled = assignments already rung.
 */
export const useCall = create((set, get) => ({
  available: false,
  ringing: null,
  check: null,
  active: null,
  activeRing: null,
  handled: new Set(),
  /** Server ring events (socket) and the pending list (on load / reconnect). */
  setCheck(r) {
    if (r && r.purpose === 'eta_check' && r.expiresAt > Date.now() && get().active == null) set({ check: r });
  },
  cancelCheck(id) {
    if (get().check?.id === id) set({ check: null });
  },
  answerCheck() {
    const r = get().check;
    if (r) set({ check: null, ringing: null, active: r.caseId, activeRing: r.id });
  },
  declineCheck() {
    const r = get().check;
    set({ check: null });
    if (r) api.post(`/api/vendor/rings/${r.id}/decline`, {}).catch(() => {});
  },
  ring(caseId, assignmentId) {
    const { handled, ringing, active } = get();
    if (handled.has(assignmentId) || ringing || active) return;
    handled.add(assignmentId);
    set({ ringing: caseId });
  },
  answer(caseId) {
    set({ ringing: null, active: caseId });
  },
  decline() {
    set({ ringing: null });
  },
  done() {
    set({ active: null, activeRing: null });
  },
}));

const loadRings = () =>
  api.get('/api/vendor/rings').then((r) => (r.rings || []).forEach((x) => useCall.getState().setCheck(x))).catch(() => {});

/** Called once the socket is up (App.jsx). */
export function wireRings(so) {
  so.on(EVENTS.VOICE_RING, (m) => {
    if (m?.ring) useCall.getState().setCheck(m.ring);
    else if (m?.cancelled) useCall.getState().cancelCheck(m.cancelled);
  });
  so.on('connect', () => useCall.getState().available && loadRings());
}

/** Answer an offer by voice from the offer screen (after declining the ring, or when it never rang). */
export const callAboutOffer = (caseId) => useCall.getState().answer(caseId);

export function CallHost() {
  const cases = useV((s) => s.cases);
  const token = useV((s) => s.token);
  const { available, ringing, active, activeRing, check } = useCall();
  useNow(1000);

  useEffect(() => {
    if (token) checkVoice().then((ok) => {
      useCall.setState({ available: ok });
      if (ok) loadRings();
    });
  }, [token]);

  // Ring for each new offer that still has time left.
  useEffect(() => {
    if (!available) return;
    const offer = cases.filter((c) => c.status === 'offered' && (!acceptTimerOn() || c.acceptDeadline - Date.now() > 8000)).sort((a, b) => a.acceptDeadline - b.acceptDeadline)[0];
    if (offer) useCall.getState().ring(offer.id, offer.assignmentId);
  }, [cases, available]);

  const ringCase = ringing ? cases.find((c) => c.id === ringing) : null;
  // Stop ringing once the offer is answered on screen, expires or is withdrawn.
  useEffect(() => {
    if (ringing && (!ringCase || ringCase.status !== 'offered' || ringCase.acceptDeadline <= Date.now())) useCall.getState().decline();
  });
  const checkCase = check && !ringCase ? cases.find((c) => c.id === check.caseId) : null;
  // Arrival check: stop once it expires or the case moved on (e.g. "Reached" tapped).
  useEffect(() => {
    if (check && (check.expiresAt <= Date.now() || (checkCase && !['accepted', 'dispatched', 'enroute'].includes(checkCase.status)))) useCall.getState().cancelCheck(check.id);
  });
  // Like a phone call: an unanswered offer stops ringing after VOICE_RING_SEC; the offer itself stays on screen.
  useEffect(() => {
    if (!ringing) return;
    const t = setTimeout(() => useCall.getState().decline(), RING_MS);
    return () => clearTimeout(t);
  }, [ringing]);
  const ringingNow = !!ringCase || !!checkCase;
  useEffect(() => {
    if (!ringingNow || !SND.on) return;
    startRinging();
    return stopRinging;
  }, [ringingNow]);

  if (active) return <ActiveCall caseId={active} ringId={activeRing} c={cases.find((x) => x.id === active)} />;
  if (checkCase) {
    const svc = SERVICES[checkCase.svc];
    return (
      <div className="incall" role="alertdialog" aria-modal="true" aria-label="Incoming call from Across Assist">
        <div className="incall-h">
          <div className="incall-av ring"><Ic n="headset" c="l" /></div>
          <div className="incall-name">Across Assist</div>
          <div className="incall-st">Arrival check…</div>
        </div>
        <div className="incall-case">
          <b>{svc?.t}</b>
          <span>{checkCase.vehicle.make} {checkCase.vehicle.model} · {checkCase.id}</span>
          <span className="sm">{check.data?.vendorEtaMin ? `Your ETA of ${check.data.vendorEtaMin} min has passed.` : 'Your ETA has passed.'} Tell us your new ETA.</span>
        </div>
        <div className="incall-b">
          <div><button className="incall-btn decline" onClick={() => useCall.getState().declineCheck()} aria-label="Decline call"><Ic n="phone" /></button><small>Decline</small></div>
          <div><button className="incall-btn answer" onClick={() => { SND.unlock(); useCall.getState().answerCheck(); }} aria-label="Answer call"><Ic n="phone" /></button><small>Answer</small></div>
        </div>
        <p className="xs incall-note">Already there? Decline and tap “Reached” on the job.</p>
      </div>
    );
  }
  if (!ringCase) return null;
  const svc = SERVICES[ringCase.svc];
  return (
    <div className="incall" role="alertdialog" aria-modal="true" aria-label="Incoming call from Across Assist">
      <div className="incall-h">
        <div className="incall-av ring"><Ic n="headset" c="l" /></div>
        <div className="incall-name">Across Assist</div>
        <div className="incall-st">Calling about a new case…</div>
      </div>
      <div className="incall-case">
        <b>{svc?.t}</b>
        <span>{ringCase.vehicle.make} {ringCase.vehicle.model} · {ringCase.distKm} km away</span>
        <span className="sm">{ringCase.incident.l1}</span>
        {acceptTimerOn() && <span className="cd-chip">{cd(ringCase.acceptDeadline - Date.now())} to accept</span>}
      </div>
      <div className="incall-b">
        <div><button className="incall-btn decline" onClick={() => useCall.getState().decline()} aria-label="Decline call"><Ic n="phone" /></button><small>Decline</small></div>
        <div><button className="incall-btn answer" onClick={() => { SND.unlock(); useCall.getState().answer(ringCase.id); }} aria-label="Answer call"><Ic n="phone" /></button><small>Answer</small></div>
      </div>
      <p className="xs incall-note">Decline just stops the ringing — the offer stays open on screen.</p>
    </div>
  );
}

function ActiveCall({ caseId, ringId, c }) {
  const getSession = useCallback(async () => {
    const session = await api.post(`/api/vendor/cases/${encodeURIComponent(caseId)}/voice-call`, ringId != null ? { ringId } : {});
    // The API gives a spoken answer a longer window: refresh the case so every countdown shows it.
    api.get(`/api/vendor/cases/${encodeURIComponent(caseId)}`).then((c) => useV.getState().upsertCase(c)).catch(() => {});
    return session;
  }, [caseId, ringId]);
  const call = useVoiceCall(getSession);
  const started = useRef(false);
  const [closing, setClosing] = useState(false);
  const { state, speaking, muted, error, secs, lines, start, end, toggleMute } = call;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start();
  }, [start]);

  // Safety net: once the answer is recorded (offer no longer "offered"), hang up after the agent's closing line
  // even if it forgets to end the call — 6 s of the agent not speaking, 20 s at most.
  const decided = ringId == null && !!c && c.status !== 'offered'; // arrival checks end via the agent's end_call
  useEffect(() => {
    if (!decided || state !== 'live' || speaking) return;
    const t = setTimeout(end, 6000);
    return () => clearTimeout(t);
  }, [decided, state, speaking, end]);
  useEffect(() => {
    if (!decided || state !== 'live') return;
    const t = setTimeout(end, 20000);
    return () => clearTimeout(t);
  }, [decided, state, end]);

  // Close shortly after the call ends (the agent ends it after recording the answer).
  useEffect(() => {
    if (state !== 'ended' || closing) return;
    setClosing(true);
    const t = setTimeout(() => useCall.getState().done(), 1500);
    return () => clearTimeout(t);
  }, [state, closing]);

  const last = lines.slice(-3);
  const svc = c ? SERVICES[c.svc] : null;
  return (
    <div className="incall" role="dialog" aria-modal="true" aria-label="Call with Across Assist">
      <div className="incall-h">
        <div className={cx('incall-av', state === 'live' && speaking && 'talk')}><Ic n="headset" c="l" /></div>
        <div className="incall-name">Across Assist</div>
        <div className="incall-st" aria-live="polite">
          {state === 'connecting' ? 'Connecting…' : state === 'live' ? `${speaking ? 'Speaking' : 'Listening'} · ${fmtSecs(secs)}` : state === 'ended' ? `Call ended · ${fmtSecs(secs)}` : 'Call failed'}
        </div>
      </div>
      <div className="incall-case">
        {svc && <b>{svc.t}</b>}
        {c && <span>{c.vehicle.make} {c.vehicle.model} · {c.distKm} km away</span>}
        {ringId != null && <span className="cd-chip">Arrival check — tell us your new ETA</span>}
        {ringId == null && c?.status === 'offered' && acceptTimerOn() && <span className="cd-chip">{cd(c.acceptDeadline - Date.now())} to accept</span>}
        {ringId == null && c && c.status !== 'offered' && <span className="cd-chip ok">{c.status === 'accepted' ? 'Accepted ✓ — dispatch in the app' : c.status === 'cancelled' ? 'Offer closed' : 'Updated'}</span>}
      </div>
      <div className="incall-cap">
        {last.map((l, i) => <p key={i} className={l.who}>{l.text}</p>)}
        {error && <p className="err" role="alert">{error}</p>}
      </div>
      <div className="incall-b">
        {state === 'error' || state === 'ended' ? (
          <button className="btn btn-accept" onClick={() => useCall.getState().done()}>Back to the case</button>
        ) : (
          <>
            <div><button className={cx('incall-btn', muted && 'on')} onClick={toggleMute} disabled={state !== 'live'} aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'}><Ic n={muted ? 'mute' : 'sound'} /></button><small>{muted ? 'Unmute' : 'Mute'}</small></div>
            <div><button className="incall-btn decline" onClick={end} aria-label="End call"><Ic n="phone" /></button><small>End</small></div>
          </>
        )}
      </div>
    </div>
  );
}
