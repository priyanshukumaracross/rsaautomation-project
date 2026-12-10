// Client for YOUR CRM. The bot depends only on the functions below and on these shapes:
//
//   Customer: { id, name, phone, vehicles: [{ registration, makeModel, fuel,
//                policy: { number, plan, status: 'active'|'expired'|…, validTill } }] }
//   Case:     { caseId, status, service: { code, name }, vehicle: { registration },
//                dealer?: { name, phone, etaMinutes } }
//
// Default endpoint mapping (change paths / field mapping HERE only — map*() functions):
//   GET   {CRM_BASE_URL}/customers?phone=9876543210
//   GET   {CRM_BASE_URL}/customers/{id}
//   POST  {CRM_BASE_URL}/cases                  header Idempotency-Key  → created case
//   GET   {CRM_BASE_URL}/cases?customerId={id}&open=true
//   PATCH {CRM_BASE_URL}/cases/{caseId}         (customer rating)
import { config } from '../config.js';

export class CrmError extends Error {}

async function call(method, path, body, headers = {}) {
  if (!config.crm.baseUrl) throw new CrmError('CRM_BASE_URL is not set');
  const started = Date.now();
  const res = await fetch(`${config.crm.baseUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(config.crm.apiKey ? { authorization: `Bearer ${config.crm.apiKey}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(config.crm.timeoutMs),
  });
  const text = await res.text();
  console.log(JSON.stringify({ at: new Date().toISOString(), kind: 'crm', method, path, status: res.status, ms: Date.now() - started }));
  if (res.status === 404) return null;
  if (!res.ok) throw new CrmError(`CRM ${method} ${path} → ${res.status}: ${text.slice(0, 200)}`);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new CrmError(`CRM ${method} ${path} returned non-JSON (${text.slice(0, 40)}…). CRM base URL ${config.crm.baseUrl} must be the RSA API (set RSA_API_URL, not a website URL).`);
  }
}

// ── Field mapping: adapt your CRM's response fields to the bot's shapes ──
const mapCustomer = (c) => c && { id: c.id, name: c.name, phone: c.phone, vehicles: c.vehicles || [] };
const mapCase = (c) => c && { ...c, caseId: c.caseId ?? c.id };

export const crm = {
  findCustomerByPhone: async (phone) => mapCustomer(await call('GET', `/customers?phone=${encodeURIComponent(phone)}`)),
  getCustomer: async (id) => mapCustomer(await call('GET', `/customers/${encodeURIComponent(id)}`)),
  createCase: async (payload, { idempotencyKey }) => mapCase(await call('POST', '/cases', payload, { 'Idempotency-Key': idempotencyKey })),
  listOpenCases: async (customerId) => ((await call('GET', `/cases?customerId=${encodeURIComponent(customerId)}&open=true`)) || []).map(mapCase),
  rateCase: (caseId, rating) => call('PATCH', `/cases/${encodeURIComponent(caseId)}`, { rating, ratedVia: 'WhatsApp' }),
  // ── Automation journey (RSA API only — other CRMs: implement or leave; every caller tolerates failure) ──
  updateCase: (caseId, patch) => call('PATCH', `/cases/${encodeURIComponent(caseId)}`, patch),
  context: (phone) => call('GET', `/context?phone=${encodeURIComponent(phone)}`),
  escalate: ({ caseId, phone, trigger, reason, priority }) =>
    call('POST', '/escalations', { caseId: caseId || null, phone, trigger, reason, priority: !!priority, notify: false }),
  logInteraction: (i) => call('POST', '/interactions', i),
  submitLocation: (token, loc) => call('POST', `/location-requests/${encodeURIComponent(token)}/location`, loc),
};
