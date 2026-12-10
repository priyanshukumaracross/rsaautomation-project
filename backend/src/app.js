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
import botRoutes from './routes/bot.js';
import crmWhatsappRoutes from './routes/crmWhatsapp.js';
import chatRoutes from './routes/chat.js';
import voiceRoutes from './routes/voice.js';
import journeyCrmRoutes from './routes/crmJourney.js';
import publicRoutes from './routes/public.js';
import { wireJourney } from './services/journeyService.js';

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
  // rawBody: needed to verify signed webhooks (ElevenLabs post-call).
  app.use(express.json({ limit: '3mb', verify: (req, _res, buf) => { if (req.originalUrl.startsWith('/api/voice/')) req.rawBody = buf; } }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  wireJourney();

  app.get('/', (_req, res) => res.json({ name: 'RSA Claim Automation API', docs: '/api/health' }));
  app.use('/api', sharedRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/customer', customerRoutes);
  app.use('/api/vendor', vendorRoutes);
  app.use('/api/crm/whatsapp', crmWhatsappRoutes);
  app.use('/api/crm/journey', journeyCrmRoutes); // human queue, AI summary, KPIs
  app.use('/api/crm', crmRoutes);
  app.use('/api/chat', chatRoutes); // in-house AI chat app
  app.use('/api/bot', botRoutes); // WhatsApp bot (server-to-server, BOT_API_KEY)
  app.use('/api/voice', voiceRoutes); // voice bot: ElevenLabs initiation webhook, server tools, post-call webhook
  app.use(publicRoutes); // /l/:token (share location), /t/:token (live tracking) + their JSON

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
