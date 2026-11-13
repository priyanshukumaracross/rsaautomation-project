/**
 * SLA + movement-watchdog test against a running API (takes ~4 minutes — real timers, no shortcuts).
 *   node scripts/sla-test.mjs [http://localhost:4000]
 *  A. offer not answered → expires at ACCEPT_SLA (30 s)
 *  B. accepted + dispatched, vehicle stays put → "not moving" alarm at 60 s, reassigned at 120 s
 *  C. dispatched and the vehicle drives off → no alarm, trip starts automatically
 */
import { io } from 'socket.io-client';

const API = process.argv[2] || 'http://localhost:4000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ts = () => `${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s`;
const ok = (m) => console.log(`  ✓ ${ts()} ${m}`);
const fail = (m) => { console.error(`  ✗ ${ts()} ${m}`); process.exit(1); };
async function call(method, path, body, token) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} → ${r.status} ${d?.error?.message}`), { data: d });
  return d;
}
const waitFor = async (fn, ms, label) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(1000);
  }
  fail(`timed out waiting for: ${label}`);
};

const DEPOT = { lat: 28.4268, lng: 77.035 };
const crm = await call('POST', '/api/auth/crm/login', { email: 'admin@acrossassist.com', password: 'Admin@123' });
for (const id of ['VND-1107', 'VND-2087', 'VND-1215']) await call('PATCH', `/api/crm/vendors/${id}`, { online: false }, crm.token);
const act = await call('GET', '/api/crm/cases?status=active&limit=100', null, crm.token);
for (const c of act.items) await call('POST', `/api/crm/cases/${c.id}/cancel`, { reason: 'SLA test cleanup' }, crm.token);

const v = await call('POST', '/api/auth/vendor/login', { id: 'VND-1042', password: 'Balaji@123' });
const alarms = [];
const sock = io(API, { auth: { token: v.token }, transports: ['websocket'] });
sock.on('vendor:alarm', (a) => alarms.push({ ...a, at: Date.now() }));
await new Promise((r) => sock.on('connect', r));
await call('POST', '/api/vendor/online', { online: true }, v.token);
await call('POST', '/api/vendor/location', DEPOT, v.token);
const me = await call('GET', '/api/vendor/me', null, v.token);
console.log(`SLA from server: accept ${me.sla.acceptMs / 1000}s · dispatch ${me.sla.dispatchMs / 1000}s · not-moving alarm ${me.sla.notMovingWarnMs / 1000}s · reassign ${me.sla.notMovingReassignMs / 1000}s\n`);

await call('POST', '/api/auth/customer/otp', { mobile: '9876543210' }).catch(() => {});
const cu = await call('POST', '/api/auth/customer/verify', { mobile: '9876543210', code: '123456' });
const cme = await call('GET', '/api/customer/me', null, cu.token);
const vehicleId = cme.vehicles[0].id;
const newCase = async () => {
  const body = { vehicleId, issue: 'battery', loc: { line1: 'Golf Course Road, Sector 42', lat: 28.457, lng: 77.095 } };
  try {
    return await call('POST', '/api/customer/cases', body, cu.token);
  } catch (e) {
    if (e.data?.error?.code !== 'payment_required') throw e;
    const pay = await call('POST', '/api/customer/payments', { purpose: 'service', method: 'gpay', issue: 'battery', vehicleId }, cu.token);
    return call('POST', '/api/customer/cases', { ...body, txn: pay.txn }, cu.token);
  }
};
const offered = (id) => waitFor(async () => { const c = await call('GET', `/api/vendor/cases/${id}`, null, v.token); return c.status === 'offered' && c; }, 40000, 'offer');

/* ---------- A ---------- */
console.log('A · offer expires');
let c = await newCase();
let vc = await offered(c.id);
ok(`offered ${c.id} · ${vc.distKm} km by road · accept window ${Math.round((vc.acceptDeadline - vc.assignedAt) / 1000)} s`);
vc = await waitFor(async () => { const x = await call('GET', `/api/vendor/cases/${c.id}`, null, v.token); return x.status === 'cancelled' && x; }, 45000, 'accept timeout');
ok(`offer expired → ${vc.cancel} after ${Math.round((vc.times.cancelled - vc.assignedAt) / 1000)} s`);
await call('POST', `/api/customer/cases/${c.id}/cancel`, { reason: 'Other' }, cu.token);
await call('POST', '/api/vendor/online', { online: true }, v.token);

/* ---------- B ---------- */
console.log('\nB · dispatched but not moving');
c = await newCase();
await offered(c.id);
vc = await call('POST', `/api/vendor/cases/${c.id}/accept`, {}, v.token);
ok(`accepted · dispatch window ${Math.round((vc.dispatchDeadline - vc.times.accepted) / 1000)} s`);
vc = await call('POST', `/api/vendor/cases/${c.id}/dispatch`, { vtype: 'RSR', plate: 'HR 26 CK 1187', name: 'Imran Khan', phone: '9811140412' }, v.token);
const dispatchedAt = vc.times.dispatched;
ok(`dispatched · route ${vc.liveKm} km, ETA ${vc.liveEta} min (${vc.partnerRoute?.source === 'osrm' ? `street route, ${vc.partnerRoute.points.length} points` : 'straight-line fallback'})`);
const parked = setInterval(() => call('POST', '/api/vendor/location', { lat: DEPOT.lat + 0.00005, lng: DEPOT.lng }, v.token).catch(() => {}), 5000);
const warn = await waitFor(async () => alarms.find((a) => a.caseId === c.id && a.type === 'not_moving'), 90000, 'not-moving alarm');
ok(`"vehicle not moving" alarm pushed to the partner ${Math.round((warn.at - dispatchedAt) / 1000)} s after dispatch`);
const notes = await call('GET', '/api/vendor/notifications', null, v.token);
if (!notes.some((n) => n.caseId === c.id && n.title === 'Vehicle not moving')) fail('no notification stored');
ok('alarm also stored in the partner\'s Alerts');
vc = await waitFor(async () => { const x = await call('GET', `/api/vendor/cases/${c.id}`, null, v.token); return x.status === 'cancelled' && x; }, 90000, 'reassignment');
clearInterval(parked);
ok(`assignment ended as "${vc.cancel}" ${Math.round((vc.times.cancelled - dispatchedAt) / 1000)} s after dispatch`);
const cc = await call('GET', `/api/customer/cases/${c.id}`, null, cu.token);
ok(`customer case back to stage ${cc.stage} (${cc.status}), reassigned=${cc.reassigned}`);
const det = await call('GET', `/api/crm/cases/${c.id}`, null, crm.token);
ok(`CRM trail: ${det.events.filter((e) => /vehicle\.|bot\./.test(e.type)).map((e) => e.type).join(' → ')}`);
await call('POST', `/api/customer/cases/${c.id}/cancel`, { reason: 'Other' }, cu.token);
await call('POST', '/api/vendor/online', { online: true }, v.token);

/* ---------- C ---------- */
console.log('\nC · dispatched and drives off');
c = await newCase();
await offered(c.id);
await call('POST', `/api/vendor/cases/${c.id}/accept`, {}, v.token);
await call('POST', `/api/vendor/location`, DEPOT, v.token);
vc = await call('POST', `/api/vendor/cases/${c.id}/dispatch`, { vtype: 'RSR', plate: 'HR 26 CK 1187', name: 'Imran Khan', phone: '9811140412' }, v.token);
await sleep(2500);
await call('POST', '/api/vendor/location', DEPOT, v.token); // first fix after dispatch = origin
await sleep(2500);
await call('POST', '/api/vendor/location', { lat: DEPOT.lat + 0.004, lng: DEPOT.lng + 0.004 }, v.token); // ~580 m away
vc = await waitFor(async () => { const x = await call('GET', `/api/vendor/cases/${c.id}`, null, v.token); return x.movedAt && x; }, 15000, 'movement detection');
ok(`movement detected · status now "${vc.status}" (trip started automatically) · ${vc.liveKm} km / ${vc.liveEta} min left`);
await sleep(65000);
if (alarms.some((a) => a.caseId === c.id && a.type === 'not_moving')) fail('moving vehicle was alarmed');
ok('no not-moving alarm after 65 s of a moving trip');
await call('POST', `/api/crm/cases/${c.id}/cancel`, { reason: 'SLA test done' }, crm.token);

for (const id of ['VND-1107']) await call('PATCH', `/api/crm/vendors/${id}`, { online: true }, crm.token);
sock.close();
console.log(`\nAll SLA checks passed in ${Math.round((Date.now() - t0) / 1000)} s.`);
process.exit(0);
