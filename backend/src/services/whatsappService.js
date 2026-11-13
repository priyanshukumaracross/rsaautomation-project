/**
 * WhatsApp sender — Tata Tele Business "Omni" (help.omni.tatatelebusiness.com), WhatsApp Cloud API.
 *
 * Documented by Tata (Session Message API):
 *   POST {base}/whatsapp-cloud/messages
 *   Authorization: <access token from the Omni panel>        (401 → "JWT - Auth-Token not valid")
 *   { "to": "+919090909090", "type": "...", "source": "external", ..., "metaData": { "custom_callback_data": "..." } }
 *   200 → { "id": "<message id>" }
 * The OTP is sent as type "template" on the same endpoint (Meta Cloud API template object). Templates are needed
 * because session (free-text) messages only reach users who messaged the business in the last 24 hours.
 *
 *   TATA_WA_URL            full endpoint, e.g. https://<omni-host>/whatsapp-cloud/messages
 *   TATA_WA_API_KEY        the Omni access token
 *   TATA_WA_AUTH           how the token is sent: "raw" (Authorization: <token>, default — per Tata's docs),
 *                          "bearer" (Authorization: Bearer <token>), "basic", or "header:<Header-Name>"
 *   WA_OTP_KIND            "template" (default) or "session" (plain text — only works inside the 24 h window)
 *   TATA_WA_FROM           only used by a custom TATA_WA_BODY ({{from}}); the Omni token already identifies the number
 *   WA_OTP_TEMPLATE        approved template name (default "otprsa 191026" as provided)
 *   WA_OTP_LANG            template language code (default "en")
 *   WA_OTP_BUTTON          "true" if the template has a copy-code / URL button that also takes the code (default true —
 *                          Meta "authentication" templates require it)
 *   TATA_WA_BODY           optional: the exact JSON body as a string, with placeholders
 *                          {{to}} {{to_plus}} {{from}} {{template}} {{lang}} {{code}}
 *                          — use this if Tata's payload differs from the default below.
 *
 * Default body = WhatsApp Cloud API template format (what most BSPs, including Tata's, accept/mirror).
 */
import { config } from '../config.js';
import { log } from '../lib/logger.js';
import { HttpError } from '../lib/errors.js';

const env = process.env;
export const waConfig = () => ({
  url: (env.TATA_WA_URL || '').trim(),
  key: (env.TATA_WA_API_KEY || '').trim(),
  auth: (env.TATA_WA_AUTH || 'raw').trim(),
  kind: env.WA_OTP_KIND === 'session' ? 'session' : 'template',
  from: (env.TATA_WA_FROM || '').replace(/\D/g, ''),
  template: env.WA_OTP_TEMPLATE || 'otprsa 191026',
  lang: env.WA_OTP_LANG || 'en',
  button: env.WA_OTP_BUTTON !== 'false',
  bodyTemplate: env.TATA_WA_BODY || '',
});

export const whatsappConfigured = () => {
  const c = waConfig();
  return !!(c.url && c.key);
};

function authHeaders(c) {
  if (c.auth === 'basic') return { Authorization: `Basic ${c.key}` };
  if (c.auth === 'bearer') return { Authorization: `Bearer ${c.key}` };
  if (c.auth.startsWith('header:')) return { [c.auth.slice(7)]: c.key };
  return { Authorization: c.key }; // raw — as in Tata's docs
}

export function buildOtpBody(mobile10, code, c = waConfig()) {
  const to = `+91${mobile10}`; // Tata: international format with country code, e.g. +919090909090
  if (c.bodyTemplate) {
    const fill = (s) => s
      .replaceAll('{{to}}', to.slice(1)).replaceAll('{{to_plus}}', to).replaceAll('{{from}}', c.from)
      .replaceAll('{{template}}', c.template).replaceAll('{{lang}}', c.lang).replaceAll('{{code}}', code);
    try {
      return JSON.parse(fill(c.bodyTemplate));
    } catch {
      throw new Error('TATA_WA_BODY is not valid JSON after filling placeholders');
    }
  }
  const base = { to, source: 'external', metaData: { custom_callback_data: 'rsa-login-otp' } };
  if (c.kind === 'session') {
    return { ...base, type: 'text', text: { body: `${code} is your Across Assist login code. It expires in 5 minutes. Do not share it with anyone.` } };
  }
  const components = [{ type: 'body', parameters: [{ type: 'text', text: code }] }];
  if (c.button) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] });
  return { ...base, type: 'template', template: { name: c.template, language: { code: c.lang }, components } };
}

const mask = (m) => `${m.slice(0, 2)}XXXXXX${m.slice(-2)}`;

/** Sends the OTP template. Throws an HttpError(502) the app can show if the provider rejects it. */
export async function sendOtpWhatsApp(mobile10, code) {
  const c = waConfig();
  if (!c.url || !c.key) throw new HttpError(503, 'whatsapp_not_configured', 'WhatsApp OTP is not configured. Set TATA_WA_URL and TATA_WA_API_KEY.');
  const body = buildOtpBody(mobile10, code, c);
  let res;
  let text = '';
  try {
    res = await fetch(c.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...authHeaders(c) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    text = await res.text();
  } catch (e) {
    log.error(`[whatsapp] request to provider failed for ${mask(mobile10)}: ${e.message}`);
    throw new HttpError(502, 'whatsapp_failed', "We couldn't send the code on WhatsApp. Please try again.");
  }
  // Never log the code itself.
  const safe = text.replaceAll(code, '******').slice(0, 500);
  if (!res.ok) {
    const hint = res.status === 401 ? ' — check TATA_WA_API_KEY / TATA_WA_AUTH (token invalid or expired)'
      : /131047|re-engagement|24/i.test(safe) ? ' — outside the 24 h window: use WA_OTP_KIND=template' : '';
    log.error(`[whatsapp] provider rejected OTP for ${mask(mobile10)} · HTTP ${res.status} · ${safe}${hint}`);
    throw new HttpError(502, 'whatsapp_failed', "We couldn't send the code on WhatsApp. Please try again or call us.");
  }
  let id = null;
  try {
    id = JSON.parse(text).id ?? null;
  } catch {}
  log.info(`[whatsapp] OTP ${c.kind === 'session' ? 'text' : `template "${c.template}"`} accepted for ${mask(mobile10)} · message id ${id || '?'}`);
  return { ok: true, status: res.status, id };
}
