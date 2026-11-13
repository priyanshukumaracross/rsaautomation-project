import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { unauthorized, forbidden } from './errors.js';

/**
 * Tokens carry { sub, role } where role ∈ customer | vendor | crm.
 * CRM tokens additionally carry `perm` (agent | admin).
 */
export function signToken(payload, ttl) {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: ttl });
}

export function verifyToken(token) {
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

export function tokenFromReq(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return null;
}

/** Express middleware: requires a valid token with one of the given roles. */
export const requireRole = (...roles) => (req, _res, next) => {
  const claims = verifyToken(tokenFromReq(req));
  if (!claims) return next(unauthorized());
  if (!roles.includes(claims.role)) return next(forbidden());
  req.auth = claims;
  next();
};

export const requireAdmin = (req, _res, next) => {
  if (req.auth?.role !== 'crm' || req.auth?.perm !== 'admin') return next(forbidden('Admin access required.'));
  next();
};
