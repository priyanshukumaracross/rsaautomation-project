import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
// RSA platform shortcut: RSA_API_URL + BOT_API_KEY configure the CRM, live-chat, OTP and integration settings at once.
const rsaApi = (env.RSA_API_URL || '').trim().replace(/\/+$/, '').replace(/^(?!https?:\/\/)(.+)$/, 'https://$1');
const sharedKey = (env.BOT_API_KEY || '').trim();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  port: Number(env.PORT || 4100),
  root,
  dataFile: path.join(env.DATA_DIR || path.join(root, 'data'), 'db.json'),

  // Shared secret your CRM / vendor app / live-chat system sends as `x-api-key` when calling the bot.
  integrationApiKey: env.INTEGRATION_API_KEY || sharedKey,

  brand: {
    name: env.BRAND_NAME || 'Across Assist',
    botName: env.BOT_NAME || 'Saathi',
  },

  // ── AI ── claude when credentials exist, otherwise keyword rules (bot still works).
  ai: {
    mode: env.AI_MODE || (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN ? 'claude' : 'offline'),
    model: env.AI_MODEL || 'claude-opus-5-5',
    effort: env.AI_EFFORT || 'low', // chat turns are latency-sensitive
    timeoutMs: Number(env.AI_TIMEOUT_MS || 20_000),
  },

  // ── WhatsApp via Tata Tele Business Services ── ⚠️ confirm every value with TTBS.
  // Tata Omni (https://wb.omni.tatatelebusiness.com/whatsapp-cloud/messages) is the default: set TATA_WA_URL +
  // TATA_WA_API_KEY — the same values the RSA API uses for the OTP template. The TATA_API_BASE_URL/TATA_SEND_PATH
  // pair is kept for other TTBS products.
  tata: {
    baseUrl: (env.TATA_WA_URL || env.TATA_API_BASE_URL || '').trim().replace(/\/$/, ''),
    sendPath: env.TATA_WA_URL ? '' : env.TATA_SEND_PATH || '/messages',
    apiKey: (env.TATA_WA_API_KEY || env.TATA_API_KEY || '').trim(),
    authHeader: env.TATA_AUTH_HEADER || 'Authorization',
    // Omni expects the raw token in Authorization (no scheme).
    authScheme: env.TATA_AUTH_SCHEME ?? (env.TATA_WA_URL || /omni\.tatatelebusiness/.test(env.TATA_API_BASE_URL || '') ? '' : 'Bearer'),
    // omni: { to: "+91…", source: "external", type, … }   meta: Meta Cloud API envelope
    format: env.TATA_FORMAT || (env.TATA_WA_URL || /omni\.tatatelebusiness/.test(env.TATA_API_BASE_URL || '') ? 'omni' : 'meta'),
    webhookSecret: env.TATA_WEBHOOK_SECRET || '',
    verifyToken: env.TATA_VERIFY_TOKEN || '',
    templateLanguage: env.TATA_TEMPLATE_LANG || env.WA_OTP_LANG || 'en',
    // DRY_RUN=true logs outbound messages instead of sending (local testing without TTBS).
    dryRun: env.WHATSAPP_DRY_RUN === 'true' || !(env.TATA_WA_URL || env.TATA_API_BASE_URL),
  },

  // ── Your CRM ── see src/integrations/crm.js for the endpoint mapping.
  crm: {
    baseUrl: (env.CRM_BASE_URL || (rsaApi ? `${rsaApi}/api/bot` : '')).replace(/\/$/, ''),
    apiKey: env.CRM_API_KEY || sharedKey,
    timeoutMs: Number(env.CRM_TIMEOUT_MS || 10_000),
  },

  // ── OTP SMS (only when the customer chats from a number other than the registered one) ──
  sms: {
    url: env.SMS_API_URL || (rsaApi ? `${rsaApi}/api/bot/otp` : ''), // RSA API (WhatsApp OTP template) or an SMS gateway
    apiKey: env.SMS_API_KEY || sharedKey,
  },

  // ── Your live-chat system ── the bot POSTs hand-offs and customer messages here.
  // In-house chat app ("web" channel): replies are delivered through the RSA API, which pushes them to the
  // customer's browser over Socket.IO.
  web: {
    outboundUrl: env.WEB_OUTBOUND_URL || (rsaApi ? `${rsaApi}/api/bot/outbound` : ''),
    apiKey: env.WEB_API_KEY || sharedKey || env.CRM_API_KEY || '',
  },

  liveChat: {
    webhookUrl: env.LIVECHAT_WEBHOOK_URL || (rsaApi ? `${rsaApi}/api/bot/livechat` : ''), // RSA CRM WhatsApp inbox
    apiKey: env.LIVECHAT_API_KEY || sharedKey,
  },

  otp: { length: 6, ttlMs: 5 * 60_000, maxAttempts: 3 },
  sessionIdleResetMs: 30 * 60_000,
};
