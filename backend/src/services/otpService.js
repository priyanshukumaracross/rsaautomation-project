/**
 * OTP login for customers.
 *
 * OTP_MODE decides how REAL customers get their code:
 *   whatsapp → random code, hashed at rest, sent with the approved WhatsApp template via Tata (whatsappService)
 *   sms      → random code via smsService (stub)
 *   dev      → no message; any 6 digits work (000000 = wrong, 111111 = expired) — local development only
 *
 * DEMO_OTP_MOBILES (comma-separated) always use the dev behaviour, whatever OTP_MODE is, so the seeded
 * demo accounts keep working. Everyone else — including every policy holder created in the CRM — must
 * enter the code they received. The channel is stored on each OTP row, so the demo shortcut can never
 * apply to a real customer's code.
 */
import crypto from 'node:crypto';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, tooMany } from '../lib/errors.js';
import { log } from '../lib/logger.js';

const TTL_MS = 5 * 60_000;
const MAX_ATTEMPTS = 3;
const hash = (mobile, code) => crypto.createHash('sha256').update(`${mobile}:${code}:${config.jwtSecret}`).digest('hex');

export const DEMO_MOBILES = new Set(
  (process.env.DEMO_OTP_MOBILES ?? '9999999999,9876543210,9123456780,9811166320')
    .split(',').map((m) => m.replace(/\D/g, '').slice(-10)).filter((m) => m.length === 10),
);

/** Delivery channel for this number. */
export const channelFor = (mobile) => (DEMO_MOBILES.has(mobile) ? 'dev' : config.otpMode);

export async function sendOtp(mobile) {
  const recent = await db.one(`SELECT count(*)::int AS n FROM otp_requests WHERE mobile = $1 AND created_at > now() - interval '10 minutes'`, [mobile]);
  if (recent.n >= 5) throw tooMany('Too many codes requested. Try again in 10 minutes or call us.');
  const channel = channelFor(mobile);
  const code = channel === 'dev' ? '123456' : String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const row = await db.one(
    `INSERT INTO otp_requests (mobile, code_hash, expires_at, channel) VALUES ($1, $2, now() + make_interval(secs => $3), $4) RETURNING id`,
    [mobile, hash(mobile, code), TTL_MS / 1000, channel],
  );
  try {
    if (channel === 'dev') log.info(`[otp:${DEMO_MOBILES.has(mobile) ? 'demo' : 'dev'}] ${mobile.slice(0, 2)}XXXXXX${mobile.slice(-2)} → no message sent, any 6 digits accepted`);
    else if (channel === 'whatsapp') {
      const { sendOtpWhatsApp } = await import('./whatsappService.js');
      await sendOtpWhatsApp(mobile, code);
    } else {
      const { sendSms } = await import('./smsService.js');
      await sendSms(mobile, `${code} is your Across Assist login code. It expires in 5 minutes. Do not share it.`);
    }
  } catch (e) {
    // The customer never received this code — don't let it count against them or shadow a newer one.
    await db.query('DELETE FROM otp_requests WHERE id = $1', [row.id]);
    throw e;
  }
  return { ttlSec: TTL_MS / 1000, resendSec: 30, channel };
}

/** Returns { ok } or throws a 400 with code wrong_code | expired | locked. */
export async function verifyOtp(mobile, code) {
  const req = await db.one(`SELECT * FROM otp_requests WHERE mobile = $1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`, [mobile]);
  if (!req) throw Object.assign(badRequest('This code has expired. Send a new code.'), { code: 'expired' });
  if (req.attempts >= MAX_ATTEMPTS) throw Object.assign(badRequest('Too many incorrect attempts. Try again in 10 minutes.'), { code: 'locked' });

  // The shortcut is decided by how THIS code was issued AND the number still being a demo number.
  const dev = req.channel === 'dev' && channelFor(mobile) === 'dev';
  const expired = new Date(req.expires_at).getTime() < Date.now() || (dev && code === '111111');
  if (expired) throw Object.assign(badRequest('This code has expired. Send a new code.'), { code: 'expired' });

  const ok = dev ? code !== '000000' : crypto.timingSafeEqual(Buffer.from(hash(mobile, code)), Buffer.from(req.code_hash));
  if (!ok) {
    const { attempts } = await db.one('UPDATE otp_requests SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts', [req.id]);
    const left = MAX_ATTEMPTS - attempts;
    if (left <= 0) throw Object.assign(badRequest('Too many incorrect attempts. Try again in 10 minutes.'), { code: 'locked' });
    throw Object.assign(badRequest(`That code didn't match. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`), { code: 'wrong_code', details: { left } });
  }
  await db.query('UPDATE otp_requests SET consumed_at = now() WHERE id = $1', [req.id]);
  return { ok: true };
}
