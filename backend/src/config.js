import 'dotenv/config';

const int = (v, d) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : d;
};
const num = (v, d) => {
  const n = Number.parseFloat(v ?? '');
  return Number.isFinite(n) ? n : d;
};

const env = process.env.NODE_ENV || 'development';

export const config = Object.freeze({
  env,
  isProd: env === 'production',
  port: int(process.env.PORT, 4000),
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  ttl: {
    customer: process.env.CUSTOMER_TOKEN_TTL || '30d',
    vendor: process.env.VENDOR_TOKEN_TTL || '12h',
    crm: process.env.CRM_TOKEN_TTL || '12h',
  },
  // Exact site origins, e.g. https://rsavendorapp.vercel.app — spaces, quotes and trailing slashes are tolerated.
  corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '')).filter(Boolean),
  otpMode: process.env.OTP_MODE || 'dev',
  engine: {
    acceptMs: int(process.env.ACCEPT_SLA_SEC, 30) * 1000,
    dispatchMs: int(process.env.DISPATCH_SLA_SEC, 60) * 1000,
    notMovingWarnMs: int(process.env.NOT_MOVING_WARN_SEC, 60) * 1000,
    notMovingReassignMs: int(process.env.NOT_MOVING_REASSIGN_SEC, 120) * 1000,
    moveThresholdM: int(process.env.MOVE_THRESHOLD_M, 150),
    tickMs: int(process.env.ENGINE_TICK_MS, 2000),
    maxRadiusKm: num(process.env.MAX_ASSIGN_RADIUS_KM, 80),
    searchRetryMs: int(process.env.SEARCH_RETRY_SEC, 30) * 1000,
    delayNoticeMs: int(process.env.DELAY_NOTICE_SEC, 300) * 1000,
  },
  defaultCenter: { lat: num(process.env.DEFAULT_LAT, 28.4595), lng: num(process.env.DEFAULT_LNG, 77.0266) },
  geocoder: process.env.GEOCODER || 'nominatim',
  routing: {
    // Any OSRM-compatible server. The public demo server is fine for a pilot; self-host OSRM for production volume.
    url: (process.env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/$/, ''),
    enabled: process.env.ROUTING !== 'off',
    // OSRM durations assume free-flowing traffic; Indian city traffic is slower.
    trafficFactor: num(process.env.ROUTE_TRAFFIC_FACTOR, 1.5),
  },
});

if (config.isProd && config.jwtSecret === 'dev-only-secret-change-me') {
  throw new Error('JWT_SECRET must be set in production');
}
if (config.isProd && !config.databaseUrl) {
  throw new Error('DATABASE_URL must be set in production');
}
