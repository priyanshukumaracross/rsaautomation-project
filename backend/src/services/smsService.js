/** SMS / WhatsApp provider stub. Replace the body with your provider's API call. */
import { log } from '../lib/logger.js';

export async function sendSms(mobile, text) {
  log.info(`[sms] → ${mobile.slice(0, 2)}XXXXXX${mobile.slice(-2)}: ${text}`);
  return { queued: true };
}
