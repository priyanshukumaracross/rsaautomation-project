/**
 * In-app voice call with the Across Assist AI agent (ElevenLabs, WebRTC). The API fetches a short-lived token for the
 * private agent and returns it with the call's dynamic variables (incl. the signed session key) — the ElevenLabs key
 * never reaches the browser. The SDK is loaded only when a call starts.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { stopRinging } from '@rsa/shared/ringer';

const IOS = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
const STANDALONE = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone);
/** The real reason the mic could not be opened — "not allowed" is only one of them. */
function micError(e) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') {
    if (IOS) return STANDALONE
      ? 'Microphone is blocked for this app. On iPhone: Settings → Apps → Safari → Microphone → Allow (or Ask), then close the app fully and open it again.'
      : 'Microphone is blocked for this site. Tap "aA" in the address bar → Website Settings → Microphone → Allow, then try again.';
    return 'Microphone access is blocked. Allow it for this site in your browser settings and try again.';
  }
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No microphone was found on this device.';
  if (n === 'NotReadableError' || n === 'AbortError' || n === 'InvalidStateError') return 'The microphone is busy (another call or app is using it). Close it and try again.';
  return `Could not open the microphone${n ? ` (${n})` : ''}. Please try again.`;
}

/** Ask for the mic; a busy mic right after the ringtone usually frees up within a moment, so retry once. */
async function openMic() {
  try {
    // iPhone (iOS 17+): a call needs a session that can record.
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
  } catch {}
  for (let i = 0; ; i++) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      s.getTracks().forEach((t) => t.stop()); // permission only; the SDK opens its own stream
      return;
    } catch (e) {
      const busy = ['NotReadableError', 'AbortError', 'InvalidStateError'].includes(e?.name);
      if (busy && i === 0) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      throw new Error(micError(e));
    }
  }
}

export function useVoiceCall(getSession) {
  const conv = useRef(null);
  const timer = useRef(null);
  const mutedRef = useRef(false);
  const [state, setState] = useState('idle'); // idle | connecting | live | ended | error
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState('');
  const [secs, setSecs] = useState(0);
  const [lines, setLines] = useState([]); // live captions { who: 'ai'|'me', text }

  const stopTimer = () => {
    clearInterval(timer.current);
    timer.current = null;
  };

  const start = useCallback(async (args) => {
    if (conv.current) return;
    setState('connecting');
    setError('');
    setLines([]);
    setSecs(0);
    setMuted(false);
    mutedRef.current = false;
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Calls need a secure (https) connection.');
      stopRinging(); // release the ringtone before the mic opens
      await openMic();
      const session = await getSession(args);
      const { Conversation } = await import('@elevenlabs/client');
      conv.current = await Conversation.startSession({
        conversationToken: session.conversationToken,
        connectionType: 'webrtc',
        dynamicVariables: session.dynamicVariables,
        onConnect: () => {
          setState('live');
          stopTimer();
          timer.current = setInterval(() => setSecs((x) => x + 1), 1000);
        },
        onDisconnect: (d) => {
          stopTimer();
          conv.current = null;
          setSpeaking(false);
          if (d?.reason === 'error') {
            setError(d.message || 'The call was disconnected.');
            setState('error');
          } else setState('ended');
        },
        onModeChange: ({ mode }) => setSpeaking(mode === 'speaking'),
        onMessage: (m) => {
          const text = String(m?.message || '').trim();
          if (text) setLines((l) => [...l.slice(-30), { who: m.role === 'agent' || m.source === 'ai' ? 'ai' : 'me', text }]);
        },
        onError: (message) => setError(typeof message === 'string' ? message : 'Something went wrong on the call.'),
      });
    } catch (e) {
      stopTimer();
      conv.current = null;
      setError(e?.message || 'Could not start the call.');
      setState('error');
    }
  }, [getSession]);

  const end = useCallback(async () => {
    const c = conv.current;
    if (!c) return setState((s) => (s === 'connecting' ? 'ended' : s));
    await c.endSession().catch(() => {});
  }, []);

  const toggleMute = useCallback(() => {
    const c = conv.current;
    if (!c) return;
    const next = !mutedRef.current;
    mutedRef.current = next;
    c.setMicMuted(next);
    setMuted(next);
  }, []);

  const reset = useCallback(() => {
    setState('idle');
    setError('');
  }, []);

  useEffect(() => () => {
    stopTimer();
    conv.current?.endSession().catch(() => {});
  }, []);

  return { state, speaking, muted, error, secs, lines, start, end, toggleMute, reset };
}

export const fmtSecs = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/** Best-effort GPS for the call (≤ 6 s); the agent falls back to a landmark if this is null. */
export function quickPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), accuracy: Math.round(p.coords.accuracy || 0) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 },
    );
  });
}
