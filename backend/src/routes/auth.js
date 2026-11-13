import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { signToken } from '../lib/auth.js';
import { parse, z } from '../lib/validate.js';
import { badRequest, unauthorized, forbidden, tooMany } from '../lib/errors.js';
import { sendOtp, verifyOtp } from '../services/otpService.js';
import { withOutbox } from '../services/outbox.js';
import { normalizeMobile, isIndianMobile } from '@rsa/shared';

const r = Router();
const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
r.use(limiter);

/* ---------------- Customer: mobile + OTP ---------------- */
const zMobile = z.object({ mobile: z.string() });

r.post('/customer/otp', async (req, res) => {
  const mobile = normalizeMobile(parse(zMobile, req.body).mobile);
  if (!isIndianMobile(mobile)) throw badRequest('Indian mobile numbers start with 6, 7, 8 or 9.');
  res.json(await sendOtp(mobile));
});

r.post('/customer/verify', async (req, res) => {
  const { mobile: raw, code } = parse(z.object({ mobile: z.string(), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
  const mobile = normalizeMobile(raw);
  await verifyOtp(mobile, code);
  // New numbers get an account (they'll see "No active plan" and can still request paid help via the helpline).
  let cu = await db.one('SELECT * FROM customers WHERE mobile = $1', [mobile]);
  if (!cu) cu = await db.one(`INSERT INTO customers (mobile) VALUES ($1) RETURNING *`, [mobile]);
  const token = signToken({ sub: cu.id, role: 'customer' }, config.ttl.customer);
  res.json({ token, customerId: cu.id });
});

/* ---------------- Vendor: ID / mobile + password ---------------- */
const MAX_FAILS = 5;
r.post('/vendor/login', async (req, res) => {
  const { id, password, remember } = parse(z.object({ id: z.string().trim().min(1, 'Enter your Vendor ID or registered mobile number.'), password: z.string().min(1, 'Enter your password.'), remember: z.boolean().optional() }), req.body);
  const norm = id.toUpperCase().replace(/\s/g, '');
  const mobile = normalizeMobile(norm);
  const v = await db.one(
    `SELECT * FROM vendors WHERE upper(id) = $1 OR replace(upper(id), '-', '') = $1 OR ($2 <> '' AND mobile = $2)`,
    [norm, isIndianMobile(mobile) ? mobile : ''],
  );
  if (v?.locked_until && new Date(v.locked_until) > new Date()) {
    const mins = Math.ceil((new Date(v.locked_until) - Date.now()) / 60000);
    throw tooMany(`Too many failed attempts. This account is locked for ${mins} more minutes. Reset your password or call partner support on 0120-4501405.`);
  }
  const ok = v && (await bcrypt.compare(password, v.password_hash));
  if (!ok) {
    if (v) {
      const { failed_logins: n } = await db.one(
        `UPDATE vendors SET failed_logins = failed_logins + 1,
                locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + interval '15 minutes' ELSE locked_until END
          WHERE id = $1 RETURNING failed_logins`,
        [v.id, MAX_FAILS],
      );
      await withOutbox((tx, ob) => ob.event(tx, { vendorId: v.id, type: n >= MAX_FAILS ? 'auth.locked' : 'auth.failed', actor: `vendor:${v.id}`, detail: v.id, tone: 'r' }));
      if (n >= MAX_FAILS) {
        await db.query('UPDATE vendors SET failed_logins = 0 WHERE id = $1', [v.id]);
        throw tooMany('Too many failed attempts. Your account is locked for 15 minutes. Reset your password or call partner support on 0120-4501405.');
      }
      const left = MAX_FAILS - n;
      throw unauthorized(`Vendor ID or password is incorrect. ${left} attempt${left === 1 ? '' : 's'} left before your account is locked.`);
    }
    throw unauthorized('Vendor ID or password is incorrect.');
  }
  if (v.status !== 'active') {
    throw forbidden(`${v.org} (${v.id}) is not active on the partner network. Contact your Across Assist partner manager to reactivate it.`);
  }
  await db.query('UPDATE vendors SET failed_logins = 0, locked_until = NULL WHERE id = $1', [v.id]);
  await withOutbox((tx, ob) => ob.event(tx, { vendorId: v.id, type: 'auth.login', actor: `vendor:${v.id}`, detail: `${v.id} · session ${config.ttl.vendor} · scope: own cases only`, tone: 'g' }));
  const token = signToken({ sub: v.id, role: 'vendor' }, config.ttl.vendor);
  res.json({ token, vendorId: v.id, remember: !!remember, expiresIn: config.ttl.vendor });
});

r.post('/vendor/forgot', async (req, res) => {
  const { id } = parse(z.object({ id: z.string().trim().min(1) }), req.body);
  const norm = id.toUpperCase().replace(/\s/g, '');
  const v = await db.one(`SELECT id, mobile FROM vendors WHERE upper(id) = $1 OR replace(upper(id),'-','') = replace($1,'-','')`, [norm]);
  if (!v) throw badRequest("We couldn't find that Vendor ID.");
  await withOutbox((tx, ob) => ob.event(tx, { vendorId: v.id, type: 'auth.reset_requested', actor: `vendor:${v.id}`, detail: v.id }));
  res.json({ sentTo: (v.mobile || '0000').slice(-4) });
});

/* ---------------- CRM: email + password ---------------- */
r.post('/crm/login', async (req, res) => {
  const { email, password } = parse(z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email'), password: z.string().min(1) }), req.body);
  const u = await db.one('SELECT * FROM crm_users WHERE email = $1', [email]);
  if (!u || !(await bcrypt.compare(password, u.password_hash))) throw unauthorized('Email or password is incorrect.');
  const token = signToken({ sub: u.id, role: 'crm', perm: u.role, name: u.name }, config.ttl.crm);
  res.json({ token, user: { id: u.id, name: u.name, email: u.email, role: u.role } });
});

export default r;
