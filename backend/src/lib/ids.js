import crypto from 'node:crypto';

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** India-time ddmmyyyy for the SRN prefix. */
export function istDateParts(d = new Date()) {
  const ist = new Date(d.getTime() + 330 * 60_000);
  return { dd: pad(ist.getUTCDate()), mm: pad(ist.getUTCMonth() + 1), yyyy: String(ist.getUTCFullYear()) };
}

/** Case ID in the Across Assist format: SRN + ddmmyyyy + 4-digit sequence. */
export function srn(seq, d = new Date()) {
  const { dd, mm, yyyy } = istDateParts(d);
  return `SRN${dd}${mm}${yyyy}${pad(seq % 10000, 4)}`;
}

export const randomId = (bytes = 12) => crypto.randomBytes(bytes).toString('hex');
export const txnId = () => 'AXP' + Date.now().toString().slice(-9);
