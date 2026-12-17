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
    // Acceptance countdown. OFF for now (ACCEPT_TIMER=on brings back the ACCEPT_SLA_SEC window): an offer then
    // stays with the partner until they accept or reject, or the CRM reassigns it (kept as a 12-hour backstop).
    acceptTimer: process.env.ACCEPT_TIMER === 'on',
    acceptMs: (process.env.ACCEPT_TIMER === 'on' ? int(process.env.ACCEPT_SLA_SEC, 30) : 12 * 3600) * 1000,
    dispatchMs: int(process.env.DISPATCH_SLA_SEC, 120) * 1000,
    // "Vehicle not moving" after dispatch (alarm + countdown + reassign). OFF by default so a partner's missed ETA
    // reaches the arrival-check call instead of being reassigned first. NOT_MOVING_CHECK=on brings it back.
    notMovingCheck: process.env.NOT_MOVING_CHECK === 'on',
    notMovingWarnMs: int(process.env.NOT_MOVING_WARN_SEC, 60) * 1000,
    notMovingReassignMs: int(process.env.NOT_MOVING_REASSIGN_SEC, 120) * 1000,
    moveThresholdM: int(process.env.MOVE_THRESHOLD_M, 150),
    tickMs: int(process.env.ENGINE_TICK_MS, 2000),
    maxRadiusKm: num(process.env.MAX_ASSIGN_RADIUS_KM, 80),
    searchRetryMs: int(process.env.SEARCH_RETRY_SEC, 30) * 1000,
    delayNoticeMs: int(process.env.DELAY_NOTICE_SEC, 300) * 1000,
  },
  // WhatsApp bot (whatsapp-bot/). BOT_API_KEY is the shared secret in BOTH directions:
  //   bot → API: Authorization: Bearer <key> or x-api-key: <key>   (/api/bot/*)
  //   API → bot: x-api-key: <key>                                  (BOT_URL/api/*)
  bot: {
    url: (process.env.BOT_URL || '').trim().replace(/\/+$/, '').replace(/^(?!https?:\/\/)(.+)$/, 'https://$1'),
    apiKey: (process.env.BOT_API_KEY || '').trim(),
    // Free-text WhatsApp messages only reach people who wrote to the bot in the last 24 h, so by default only
    // cases booked on WhatsApp get status updates there. true = also app / call-centre cases (needs templates for reliability).
    notifyAllCases: process.env.BOT_NOTIFY_ALL_CASES === 'true',
  },
  // Automation journey (Build Summary): promised ETA, breach → reassignment → escalation, human queue.
  journey: {
    enabled: process.env.JOURNEY !== 'off',
    // Customer-facing ETA = system ETA + buffer (internal only; the customer hears one ETA).
    bufferOnSpotMin: int(process.env.ETA_BUFFER_ONSPOT_MIN, 10),
    bufferTowMin: int(process.env.ETA_BUFFER_TOW_MIN, 15),
    // Vendor-led ETA: the partner gives an ETA on acceptance; the customer is told that ETA + this buffer.
    customerBufferMin: int(process.env.ETA_CUSTOMER_BUFFER_MIN, 10),
    // Partner misses their ETA → arrival-check call (revised ETA → customer call). After this many checks → human.
    vendorEtaChecks: int(process.env.VENDOR_ETA_CHECKS, 1),
    // How long an in-app call keeps ringing before it counts as missed.
    ringSec: int(process.env.VOICE_RING_SEC, 45),
    // Status calls to the customer (partner confirmed / on the way / arrived / done): 'voice' = only for cases booked
    // on a voice call (chat-booked cases get chat messages), 'all', or 'off'.
    statusCalls: ['all', 'off'].includes(process.env.STATUS_CALLS) ? process.env.STATUS_CALLS : 'voice',
    // Time to get a partner to accept and set off, added to the drive time when no partner is assigned yet.
    assignAllowanceMin: int(process.env.ETA_ASSIGN_ALLOWANCE_MIN, 5),
    // Used when no partner is in range to estimate from.
    defaultBaseEtaMin: int(process.env.ETA_DEFAULT_BASE_MIN, 40),
    // At breach #1, a partner who is driving and this close is kept (new ETA) instead of being replaced.
    keepIfEtaWithinMin: int(process.env.BREACH_KEEP_IF_ETA_MIN, 10),
    // Escalate to a human at this many breaches / post-acceptance reassignments.
    escalateAtBreach: int(process.env.ESCALATE_AT_BREACH, 2),
    escalateAtReassign: int(process.env.ESCALATE_AT_REASSIGN, 2),
    // Human queue SLA (minutes) for normal and priority tasks.
    taskSlaMin: int(process.env.TASK_SLA_MIN, 15),
    prioritySlaMin: int(process.env.PRIORITY_TASK_SLA_MIN, 5),
    csatFollowUpMax: int(process.env.CSAT_FOLLOWUP_MAX, 3), // rating ≤ this opens a follow-up task
    // Outbound event webhooks (case.created, eta.breached, case.escalated…), signed with EVENT_WEBHOOK_SECRET.
    webhookUrls: (process.env.EVENT_WEBHOOK_URLS || '').split(',').map((s) => s.trim()).filter(Boolean),
    webhookSecret: (process.env.EVENT_WEBHOOK_SECRET || '').trim(),
    // Public pages served by this API (location share link, live tracking link).
    publicUrl: (process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${int(process.env.PORT, 4000)}`).trim().replace(/\/+$/, ''),
    locationLinkTtlMin: int(process.env.LOCATION_LINK_TTL_MIN, 60),
  },
  // Voice bot (ElevenLabs Agents + telephony). Everything here is optional until the voice pilot.
  voice: {
    toolSecret: (process.env.VOICE_TOOL_SECRET || '').trim(), // header x-voice-secret on tools + initiation webhook
    webhookSecret: (process.env.ELEVENLABS_WEBHOOK_SECRET || '').trim(), // post-call webhook HMAC
    apiKey: (process.env.ELEVENLABS_API_KEY || '').trim(),
    apiBase: (process.env.ELEVENLABS_API_BASE || 'https://api.elevenlabs.io').replace(/\/+$/, ''),
    agentId: (process.env.ELEVENLABS_AGENT_ID || '').trim(),
    phoneNumberId: (process.env.ELEVENLABS_PHONE_NUMBER_ID || '').trim(),
    telephony: process.env.ELEVENLABS_TELEPHONY === 'sip' ? 'sip' : 'twilio',
    vendorAgentId: (process.env.ELEVENLABS_VENDOR_AGENT_ID || '').trim(), // vendor acceptance calls (off when empty)
    callbackDelaySec: int(process.env.DROP_CALLBACK_DELAY_SEC, 45),
    personaName: process.env.VOICE_PERSONA_NAME || 'Neha',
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
