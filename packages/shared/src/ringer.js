/**
 * Phone ringtone for in-app incoming calls from the bot (chat app + Vendor App).
 *
 * A real ring, not a beep: the Indian/UK double ring (400 + 450 Hz, 0.4 s on · 0.2 s off · 0.4 s on · 2 s off),
 * generated once as a looping WAV and played through an <audio> element. Media elements keep playing on iPhone
 * when the ringer switch is on silent (WebAudio does not), and they survive the screen dimming.
 *
 * Never set navigator.audioSession.type = 'playback' here: on iPhone that session type has no microphone, so the
 * call that follows the ring fails with "microphone not allowed" even though permission was given.
 *
 * Browsers only let a page make sound after the user has touched it, so primeRinger() unlocks the element on the
 * first tap/keypress anywhere in the app. If a call arrives before that, it starts ringing on the next tap.
 */
let el = null;
let primed = false;
let wanted = false;
let buzz = null;

const GESTURES = ['pointerdown', 'touchend', 'keydown'];

function ringWavUrl() {
  const sr = 22050;
  const n = Math.round(sr * 3); // one 3-second cadence; the element loops it
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  const bursts = [[0, 0.4], [0.6, 1.0]];
  const fade = 0.012;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const b = bursts.find(([a, z]) => t >= a && t < z);
    let s = 0;
    if (b) {
      const env = Math.min(1, (t - b[0]) / fade, (b[1] - t) / fade);
      s = 0.42 * env * (Math.sin(2 * Math.PI * 400 * t) + Math.sin(2 * Math.PI * 450 * t));
    }
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

function audio() {
  if (!el && typeof Audio !== 'undefined') {
    try {
      el = new Audio(ringWavUrl());
      el.loop = true;
      el.preload = 'auto';
    } catch {
      el = null;
    }
  }
  return el;
}

function onGesture() {
  const a = audio();
  if (!a) return;
  if (wanted) {
    a.muted = false;
    a.play().then(() => { primed = true; stopListening(); }).catch(() => {});
    return;
  }
  a.muted = true;
  a.play()
    .then(() => {
      a.pause();
      a.currentTime = 0;
      a.muted = false;
      primed = true;
      stopListening();
    })
    .catch(() => { a.muted = false; });
}

function stopListening() {
  GESTURES.forEach((e) => document.removeEventListener(e, onGesture, true));
}

/** Call once at app start: unlocks sound on the first tap so later calls can ring without one. */
export function primeRinger() {
  if (typeof document === 'undefined' || primed) return;
  try {
    // Undo the old 'playback' setting (it blocks the microphone on iPhone); 'auto' lets the call use the mic.
    if (navigator.audioSession && navigator.audioSession.type === 'playback') navigator.audioSession.type = 'auto';
  } catch {}
  GESTURES.forEach((e) => document.addEventListener(e, onGesture, true));
}

/** Start the ringtone (and vibration where supported). Safe to call repeatedly. */
export function startRinging() {
  wanted = true;
  const a = audio();
  if (a && a.paused) {
    a.muted = false;
    a.currentTime = 0;
    a.play().catch(() => primeRinger()); // not unlocked yet: ring on the next tap
  }
  try {
    clearInterval(buzz);
    navigator.vibrate?.([400, 200, 400]);
    buzz = setInterval(() => navigator.vibrate?.([400, 200, 400]), 3000);
  } catch {}
}

/** Stop the ringtone and vibration. */
export function stopRinging() {
  wanted = false;
  if (el) {
    el.pause();
    el.currentTime = 0;
  }
  clearInterval(buzz);
  buzz = null;
  try { navigator.vibrate?.(0); } catch {}
}
