import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { config } from './config.js';
import { HttpError } from './lib/errors.js';
import { log } from './lib/logger.js';
import authRoutes from './routes/auth.js';
import customerRoutes from './routes/customer.js';
import vendorRoutes from './routes/vendor.js';
import crmRoutes from './routes/crm.js';
import sharedRoutes from './routes/shared.js';

export const corsOptions = {
  origin(origin, cb) {
    // Same-origin / curl / native → no Origin header. In dev every origin is fine (LAN phones, tunnels).
    if (!origin || !config.isProd || config.corsOrigins.includes(origin)) return cb(null, true);
    log.warn(`CORS: blocked ${origin} — add it to CORS_ORIGINS (allowed: ${config.corsOrigins.join(', ') || 'none'})`);
    cb(new HttpError(403, 'cors', `Origin ${origin} is not allowed`));
  },
  credentials: false,
};

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Render / Vite proxy
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors(corsOptions));
  app.use(compression());
  app.use(express.json({ limit: '3mb' }));

  app.get('/', (_req, res) => res.json({ name: 'RSA Claim Automation API', docs: '/api/health' }));
  app.use('/api', sharedRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/customer', customerRoutes);
  app.use('/api/vendor', vendorRoutes);
  app.use('/api/crm', crmRoutes);

  app.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Route not found')));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err?.type === 'entity.too.large') err = new HttpError(413, 'too_large', 'That upload is too large.');
    if (err?.type === 'entity.parse.failed') err = new HttpError(400, 'bad_json', 'Malformed JSON body.');
    const status = err instanceof HttpError ? err.status : err?.status || 500;
    if (status >= 500) log.error(`${req.method} ${req.originalUrl}`, err);
    res.status(status).json({
      error: {
        code: err.code || 'server_error',
        message: status >= 500 && config.isProd ? 'Something went wrong. Please try again.' : err.message,
        details: err.details,
      },
    });
  });
  return app;
}
