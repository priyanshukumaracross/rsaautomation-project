#!/usr/bin/env node
/**
 * Send a test WhatsApp OTP through Tata with the configured template.
 *   npm run wa:test -- 9876543210          sends a real message with a random code
 *   npm run wa:test -- 9876543210 --dry    prints the request that would be sent, sends nothing
 */
import 'dotenv/config';
import { buildOtpBody, sendOtpWhatsApp, waConfig } from '../src/services/whatsappService.js';

const mobile = (process.argv[2] || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
if (!/^[6-9]\d{9}$/.test(mobile)) {
  console.error('Usage: npm run wa:test -- <10-digit mobile> [--dry]');
  process.exit(1);
}
const code = String(Math.floor(100000 + Math.random() * 900000));
const c = waConfig();
console.log(`Endpoint : ${c.url || '(TATA_WA_URL not set)'}`);
console.log(`Auth     : ${c.auth} · key ${c.key ? `${c.key.slice(0, 4)}…(${c.key.length} chars)` : '(TATA_WA_API_KEY not set)'}`);
console.log(`Template : "${c.template}" · lang ${c.lang} · button ${c.button}`);
console.log('Body     :', JSON.stringify(buildOtpBody(mobile, code, c), null, 2));
if (process.argv.includes('--dry')) process.exit(0);
try {
  await sendOtpWhatsApp(mobile, code);
  console.log(`\nSent. The phone should receive code ${code} on WhatsApp.`);
} catch (e) {
  console.error(`\nFailed: ${e.message} — see the [whatsapp] log line above for Tata's response.`);
  process.exit(1);
}
