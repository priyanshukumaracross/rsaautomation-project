import http from 'node:http';
import { config } from './config.js';
import { getDb } from './db/index.js';
import { migrate } from './db/migrate.js';
import { seedIfEmpty } from './db/seed.js';
import { createApp } from './app.js';
import { attachSockets } from './realtime/socket.js';
import { startEngine, stopEngine } from './services/dispatchEngine.js';
import { log } from './lib/logger.js';

async function main() {
  const db = await getDb();
  await migrate();
  if (process.env.AUTO_SEED !== 'false') await seedIfEmpty();

  if (config.isProd && config.otpMode === 'dev') {
    log.warn('OTP_MODE=dev in production: ANY 6-digit code logs a customer in. Set OTP_MODE=whatsapp (Tata) before go-live.');
  }
  if (config.otpMode === 'whatsapp') {
    const { whatsappConfigured, waConfig } = await import('./services/whatsappService.js');
    if (!whatsappConfigured()) log.warn('OTP_MODE=whatsapp but TATA_WA_URL / TATA_WA_API_KEY are not set — customer logins will fail.');
    else log.info(`WhatsApp OTP via Tata · template "${waConfig().template}" (${waConfig().lang})`);
  }

  if (config.bot.url) log.info(`WhatsApp bot connected at ${config.bot.url}${config.bot.apiKey ? '' : ' — BOT_API_KEY is NOT set, the bot cannot call the API'}`);
  else if (config.bot.apiKey) log.warn('BOT_API_KEY is set but BOT_URL is not — case updates will not reach WhatsApp.');

  if (config.isProd) {
    if (!config.corsOrigins.length) log.warn('CORS_ORIGINS is empty — browsers on the Vercel sites will be blocked. Set it to the three app URLs.');
    else log.info(`CORS allowed origins: ${config.corsOrigins.join(', ')}`);
  }

  const app = createApp();
  const server = http.createServer(app);
  attachSockets(server);
  startEngine();

  server.listen(config.port, '0.0.0.0', () => log.info(`API listening on http://localhost:${config.port} (${config.env})`));

  const shutdown = async (sig) => {
    log.info(`${sig} received, shutting down`);
    server.close();
    await stopEngine();
    await db.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (e) => log.error('unhandledRejection', e));

main().catch((e) => {
  log.error('fatal startup error', e);
  process.exit(1);
});
