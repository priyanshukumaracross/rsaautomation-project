import { Server } from 'socket.io';
import { verifyToken } from '../lib/auth.js';
import { setIo } from './hub.js';
import { db } from '../db/index.js';
import { EVENTS } from '@rsa/shared';
import { recordVendorLocation } from '../services/trackingService.js';
import { corsOptions } from '../app.js';
import { log } from '../lib/logger.js';

export function attachSockets(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: corsOptions.origin },
    pingInterval: 20_000,
    pingTimeout: 25_000,
  });
  setIo(io);

  io.use((socket, next) => {
    const claims = verifyToken(socket.handshake.auth?.token);
    if (!claims) return next(new Error('unauthorized'));
    socket.data.auth = claims;
    next();
  });

  io.on('connection', (socket) => {
    const { role, sub } = socket.data.auth;
    if (role === 'customer') socket.join(`customer:${sub}`);
    if (role === 'vendor') socket.join(`vendor:${sub}`);
    if (role === 'crm') socket.join('crm');

    // Case rooms: CRM may watch any case; customers/vendors only their own.
    socket.on(EVENTS.SUBSCRIBE_CASE, async (caseId, ack) => {
      try {
        let ok = role === 'crm';
        if (role === 'customer') ok = !!(await db.one('SELECT 1 AS x FROM cases WHERE id = $1 AND customer_id = $2', [caseId, sub]));
        if (role === 'vendor') ok = !!(await db.one('SELECT 1 AS x FROM assignments WHERE case_id = $1 AND vendor_id = $2', [caseId, sub]));
        if (ok) socket.join(`case:${caseId}`);
        ack?.({ ok });
      } catch (e) {
        ack?.({ ok: false });
      }
    });
    socket.on(EVENTS.UNSUBSCRIBE_CASE, (caseId) => socket.leave(`case:${caseId}`));

    if (role === 'vendor') {
      let last = 0;
      socket.on(EVENTS.VENDOR_LOCATION, async (p, ack) => {
        if (Date.now() - last < 1500) return ack?.({ ok: false, throttled: true });
        last = Date.now();
        try {
          ack?.(await recordVendorLocation(sub, p || {}));
        } catch (e) {
          log.error('location ping failed', e);
          ack?.({ ok: false });
        }
      });
    }
  });
  return io;
}
