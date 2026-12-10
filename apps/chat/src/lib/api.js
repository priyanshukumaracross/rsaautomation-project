import { createApi, createSocket } from '@rsa/shared/client';

export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const CUSTOMER_APP_URL = (import.meta.env.VITE_CUSTOMER_APP_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'aa_chat_token';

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

export const api = createApi({ baseUrl: API_URL, getToken: tokenStore.get, onUnauthorized: () => onUnauthorized(), timeoutMs: 30000 });
export const connectSocket = (token) => createSocket({ baseUrl: API_URL, token });
