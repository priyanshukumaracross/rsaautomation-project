// OTP delivery to the REGISTERED number (used only when the customer chats from a different number).
// With the RSA API: SMS_API_URL=<api>/api/bot/otp — it sends the code with the approved WhatsApp OTP template.
// Or point SMS_API_URL at a DLT-registered SMS gateway.
// Without it (local dev) the OTP is only logged.
import { config } from '../config.js';
import { log } from '../lib/log.js';
import { maskPhone } from '../lib/util.js';

export async function sendOtp(phone, code) {
  const text = `${code} is your ${config.brand.name} verification code. Valid for 5 minutes.`;
  if (!config.sms.url) {
    log(phone, 'otp', `DEV: SMS gateway not configured — OTP for ${maskPhone(phone)}`, { code });
    return;
  }
  const res = await fetch(config.sms.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(config.sms.apiKey ? { authorization: `Bearer ${config.sms.apiKey}` } : {}) },
    body: JSON.stringify({ to: phone, code, text, purpose: 'whatsapp_bot_otp' }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`SMS gateway ${res.status}`);
  log(phone, 'otp', `OTP sent to ${maskPhone(phone)}`);
}
