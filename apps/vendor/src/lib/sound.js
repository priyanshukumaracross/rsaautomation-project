/* Sound engine (Web Audio) — each alert has a distinct pattern. Ported from the vendor prototype. */
export function vib(p) {
  try {
    navigator.vibrate && navigator.vibrate(p);
  } catch {}
}

export const SND = {
  ctx: null,
  on: (() => {
    try {
      return localStorage.getItem('aa_vendor_sound') !== 'off';
    } catch {
      return true;
    }
  })(),
  locked: true,
  setOn(v) {
    this.on = v;
    try {
      localStorage.setItem('aa_vendor_sound', v ? 'on' : 'off');
    } catch {}
  },
  unlock() {
    try {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this.locked = false;
    } catch {}
  },
  tone(f, t, d, type = 'sine', g = 0.22, f2) {
    const c = this.ctx;
    if (!c) return;
    const o = c.createOscillator();
    const a = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, c.currentTime + t);
    if (f2) o.frequency.linearRampToValueAtTime(f2, c.currentTime + t + d);
    a.gain.setValueAtTime(0, c.currentTime + t);
    a.gain.linearRampToValueAtTime(g, c.currentTime + t + 0.015);
    a.gain.setValueAtTime(g, c.currentTime + t + d * 0.7);
    a.gain.linearRampToValueAtTime(0, c.currentTime + t + d);
    o.connect(a).connect(c.destination);
    o.start(c.currentTime + t);
    o.stop(c.currentTime + t + d + 0.02);
  },
  ok() {
    if (!this.on) return false;
    if (!this.ctx || this.ctx.state !== 'running') this.unlock();
    return !!this.ctx;
  },
  /** new case: bright 3-note chime, twice */
  newCase() {
    if (!this.ok()) return;
    [0, 0.9].forEach((s) => {
      this.tone(988, s, 0.16);
      this.tone(1319, s + 0.16, 0.16);
      this.tone(1760, s + 0.32, 0.34);
    });
    vib([200, 100, 200]);
  },
  /** 30-second acceptance alarm: fast high/low siren */
  alarmAccept() {
    if (!this.ok()) return;
    for (let i = 0; i < 14; i++) this.tone(i % 2 ? 1050 : 1550, i * 0.17, 0.15, 'square', 0.12);
    vib([400, 150, 400, 150, 400]);
  },
  /** 1-minute dispatch alarm: rising klaxon pulses */
  alarmDispatch() {
    if (!this.ok()) return;
    for (let i = 0; i < 4; i++) this.tone(420, i * 0.62, 0.48, 'sawtooth', 0.13, 880);
    vib([700, 200, 700, 200, 700]);
  },
  tick() {
    if (!this.ok()) return;
    this.tone(2100, 0, 0.05, 'square', 0.06);
  },
  done() {
    if (!this.ok()) return;
    this.tone(660, 0, 0.14);
    this.tone(880, 0.13, 0.24);
  },
  bad() {
    if (!this.ok()) return;
    this.tone(520, 0, 0.2, 'triangle', 0.2);
    this.tone(390, 0.2, 0.36, 'triangle', 0.2);
    vib([300]);
  },
};
