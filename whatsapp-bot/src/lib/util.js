export const nowIso = () => new Date().toISOString();

/** Normalise any Indian mobile format (+91…, 91…, 0…, spaces) to 10 digits. */
export function phone10(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function maskPhone(p) {
  const d = phone10(p);
  return d.length === 10 ? `${d.slice(0, 2)}XXXXXX${d.slice(8)}` : d;
}

export function randomDigits(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 10);
  return s;
}

export function uid(prefix = '') {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export const isDevanagari = (text) => /[ऀ-ॿ]/.test(String(text || ''));

export function clip(text, max) {
  const s = String(text ?? '');
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}
