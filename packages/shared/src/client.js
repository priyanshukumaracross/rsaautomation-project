/**
 * Browser client helpers shared by the Customer PWA, Vendor PWA and CRM.
 *  - In dev the Vite server proxies /api and /socket.io to the API, so the base URL is '' (same origin, HTTPS-safe).
 *  - In production set VITE_API_URL to the Render URL.
 */
import { io } from 'socket.io-client';

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code || (status === 0 ? 'network' : 'error');
    this.details = body?.error?.details;
  }
}

/**
 * @param {{ baseUrl?: string, getToken: () => string|null, onUnauthorized?: () => void, timeoutMs?: number }} opts
 */
export function createApi({ baseUrl = '', getToken, onUnauthorized, timeoutMs = 20000 }) {
  async function request(method, path, body) {
    const token = getToken?.();
    let res;
    try {
      res = await fetch(baseUrl + path, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
      });
    } catch (e) {
      throw new ApiError(0, { error: { message: navigator.onLine === false ? "You're offline. Check your connection." : 'Could not reach the server. Try again.', code: 'network' } });
    }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 && token) onUnauthorized?.();
      throw new ApiError(res.status, data);
    }
    return data;
  }
  return {
    get: (p) => request('GET', p),
    post: (p, b = {}) => request('POST', p, b),
    patch: (p, b = {}) => request('PATCH', p, b),
    del: (p) => request('DELETE', p),
    /** Absolute URL for server-relative media paths like /api/media/<id>. */
    url: (p) => (!p ? p : /^(https?:|data:|blob:)/.test(p) ? p : baseUrl + p),
  };
}

/** Authenticated Socket.IO connection with automatic reconnect. */
export function createSocket({ baseUrl = '', token }) {
  return io(baseUrl || undefined, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000,
  });
}

/* ---------------- formatting ---------------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const toDate = (v) => (v instanceof Date ? v : new Date(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T00:00:00' : v));

/** "19 Jun 2026" */
export const fmtDate = (v) => {
  if (!v) return '';
  const d = toDate(v);
  return `${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};
/** "4:22 PM" */
export const fmtTime = (v) => (v ? toDate(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toUpperCase() : '');
/** "06 Oct 2026, 18:39" */
export const fmtDateTime = (v) => {
  if (!v) return '';
  const d = toDate(v);
  return `${fmtDate(d)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** "06-10-2026 18:39:49" (VCRF stamp) */
export const fmtStamp = (v) => {
  if (!v) return '';
  const d = toDate(v);
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
