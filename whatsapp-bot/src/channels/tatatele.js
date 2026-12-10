// Tata Tele Business Services (TTBS / Smartflo) WhatsApp adapter.
//
// ⚠️ TTBS's exact API contract must be confirmed with your TTBS account manager. Most Indian BSPs
// (TTBS included, per their WhatsApp Business API offering) pass through Meta's Cloud API message
// format, so this adapter speaks that format. If TTBS's payload differs, change ONLY:
//   • toProviderPayload()  — outbound body
//   • parseInbound()       — inbound webhook body → normalized messages
//   • TATA_* env vars      — URL, path, auth header
//
// Ask TTBS for: send-message API (session text / interactive buttons / list / location request /
// template with quick-reply payloads), inbound webhook payload + signature, media download API.
import crypto from 'node:crypto';
import { config } from '../config.js';

const t = config.tata;

/** Normalized outbound message → Meta-style payload. */
export function toProviderPayload(to, msg) {
  // Omni: E.164 with "+", source "external"; the type-specific object is the Meta Cloud API one.
  const base =
    t.format === 'omni'
      ? { to: `+91${to}`, source: 'external', metaData: { custom_callback_data: 'rsa-bot' } }
      : { messaging_product: 'whatsapp', recipient_type: 'individual', to: `91${to}` };
  switch (msg.type) {
    case 'text':
      return { ...base, type: 'text', text: { body: msg.text, preview_url: false } };
    case 'buttons':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: msg.text },
          action: { buttons: msg.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
        },
      };
    case 'list':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: msg.text },
          action: {
            button: msg.button,
            sections: [{ title: msg.sectionTitle || 'Options', rows: msg.rows.map((r) => ({ id: r.id, title: r.title, description: r.description || undefined })) }],
          },
        },
      };
    case 'location_request':
      return { ...base, type: 'interactive', interactive: { type: 'location_request_message', body: { text: msg.text }, action: { name: 'send_location' } } };
    case 'template':
      // Template must be pre-approved on the WABA. Quick-reply buttons carry our payload (e.g. ACCEPT:<caseId>)
      // so the click comes back to the webhook with the case id.
      return {
        ...base,
        type: 'template',
        template: {
          name: msg.template.name,
          language: { code: t.templateLanguage },
          components: [
            { type: 'body', parameters: msg.template.params.map((p) => ({ type: 'text', text: String(p) })) },
            ...(msg.buttons || []).map((b, index) => ({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload: b.id }] })),
          ],
        },
      };
    default:
      throw new Error(`Unsupported message type ${msg.type}`);
  }
}

export async function send(to, msg) {
  if (!t.baseUrl || !t.apiKey) throw new Error('TATA_WA_URL / TATA_WA_API_KEY not configured');
  const res = await fetch(`${t.baseUrl}${t.sendPath}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [t.authHeader]: t.authScheme ? `${t.authScheme} ${t.apiKey}` : t.apiKey },
    body: JSON.stringify(toProviderPayload(to, msg)),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`TTBS send failed ${res.status}: ${body.slice(0, 300)}`);
  return body;
}

/** Verify the webhook came from TTBS. Confirm the real mechanism (signature header / token / IP allow-list). */
// The bot trusts the sender's number (no OTP when it matches a registered customer), so in production a webhook
// without the shared secret is refused. Register the webhook with Tata as …/webhooks/tatatele?secret=<TATA_WEBHOOK_SECRET>.
export function verifyWebhook(req) {
  if (!t.webhookSecret) return process.env.NODE_ENV !== 'production';
  const given = String(req.get('x-webhook-secret') || req.query.secret || '');
  const a = Buffer.from(given);
  const b = Buffer.from(t.webhookSecret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Inbound webhook body → normalized messages:
 *   { from, msgId, type: 'text'|'reply'|'location'|'media', text, replyId, location, media, profileName }
 * Accepts the Meta Cloud API envelope and a flat {from, text} fallback. Status callbacks are ignored.
 */
export function parseInbound(body) {
  const out = [];
  const values = body?.entry?.flatMap((e) => e.changes?.map((c) => c.value) || []) || (body?.messages ? [body] : []);
  for (const v of values) {
    const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
    for (const m of v.messages || []) {
      const base = { from: m.from, msgId: m.id, profileName: names[m.from] || null };
      if (m.type === 'text') out.push({ ...base, type: 'text', text: m.text?.body || '' });
      else if (m.type === 'interactive') {
        const r = m.interactive?.button_reply || m.interactive?.list_reply;
        out.push({ ...base, type: 'reply', replyId: r?.id, text: r?.title || '' });
      } else if (m.type === 'button') {
        // Template quick-reply click
        out.push({ ...base, type: 'reply', replyId: m.button?.payload, text: m.button?.text || '' });
      } else if (m.type === 'location') {
        out.push({ ...base, type: 'location', location: { lat: m.location.latitude, lng: m.location.longitude, address: m.location.address || m.location.name || null } });
      } else if (['image', 'document', 'audio', 'video'].includes(m.type)) {
        out.push({ ...base, type: 'media', media: { kind: m.type, id: m[m.type]?.id, caption: m[m.type]?.caption || '' }, text: m[m.type]?.caption || '' });
      }
    }
  }
  if (!out.length && body?.from && (body.text || body.payload)) {
    out.push({ from: body.from, msgId: body.id || body.messageId || null, type: body.payload ? 'reply' : 'text', text: body.text || '', replyId: body.payload || null });
  }
  return out;
}
