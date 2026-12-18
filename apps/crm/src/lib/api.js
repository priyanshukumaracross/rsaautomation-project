import { createApi, createSocket } from '@rsa/shared/client';

export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'aa_crm_token';

export const tokenStore = {
  get: () => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (t) => {
    try {
      t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY);
    } catch {}
  },
};

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);

export const api = createApi({ baseUrl: API_URL, getToken: tokenStore.get, onUnauthorized: () => onUnauthorized() });
export const connectSocket = (token) => createSocket({ baseUrl: API_URL, token });

/** Binary download with the CRM login (call recordings): an <audio src> cannot send the token itself. */
export async function fetchBlob(path) {
  const res = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${tokenStore.get()}` } }).catch(() => {
    throw new Error('No connection to the server. Please try again.');
  });
  if (res.status === 401) onUnauthorized();
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message || 'The recording could not be loaded.');
  return res.blob();
}
