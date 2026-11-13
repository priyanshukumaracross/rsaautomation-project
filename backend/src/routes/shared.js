import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole } from '../lib/auth.js';
import { badRequest, notFound } from '../lib/errors.js';
import { reverseGeocode, forwardGeocode } from '../services/geoService.js';

const r = Router();

r.get('/health', async (_req, res) => {
  await db.query('SELECT 1');
  res.json({ ok: true, driver: db.driver, time: new Date().toISOString() });
});

/** VCRF photos. IDs are 96-bit random capability tokens so <img> tags can load them. */
r.get('/media/:id', async (req, res) => {
  if (!/^[a-f0-9]{24}$/.test(req.params.id)) throw notFound();
  const m = await db.one('SELECT mime, data FROM media WHERE id = $1', [req.params.id]);
  if (!m) throw notFound();
  res.set('Content-Type', m.mime);
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.send(Buffer.from(m.data));
});

const geo = Router();
geo.use(requireRole('customer', 'vendor', 'crm'));
geo.get('/reverse', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw badRequest('lat and lng are required');
  res.json(await reverseGeocode(lat, lng));
});
geo.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 3) throw badRequest('Type at least 3 characters');
  res.json((await forwardGeocode(q)) || null);
});
r.use('/geo', geo);

export default r;
