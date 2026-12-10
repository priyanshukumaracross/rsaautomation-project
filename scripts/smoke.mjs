/**
 * End-to-end smoke test of the automated journey against a running API.
 *   node scripts/smoke.mjs [http://localhost:4000]
 * Customer requests help → engine offers nearest online partner → accept → dispatch → GPS → each status → VCRF → completed.
 */
const API = process.argv.slice(2).find((a) => !a.startsWith('--')) || 'http://localhost:4000';
const ALLOW_REAL_DB = process.argv.includes('--allow-real-db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let step = 0;
const ok = (m) => console.log(`  ✓ ${String(++step).padStart(2, '0')} ${m}`);

async function call(method, path, body, token) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(`${method} ${path} → ${res.status} ${data?.error?.code}: ${data?.error?.message}`);
    e.status = res.status;
    e.data = data;
    throw e;
  }
  return data;
}
const sig = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function main() {
  console.log(`Smoke test against ${API}`);
  const health = await call('GET', '/api/health');
  // The smoke test creates and drives a real case and toggles partners: never against a real database by accident.
  if (health.driver === 'pg' && !ALLOW_REAL_DB) {
    console.error(`✗ ${API} is connected to a real Postgres database. Run the smoke test against an in-memory API\n  (cd backend && DATABASE_URL= PGLITE_DIR=memory:// PORT=4600 node src/server.js) and pass its URL,\n  or add --allow-real-db if you really mean it.`);
    process.exit(2);
  }
  ok(`API healthy (${health.driver})`);

  // Partner online (Shree Balaji, Gurugram) — and keep other Gurugram partners offline so the offer is deterministic.
  const v = await call('POST', '/api/auth/vendor/login', { id: 'VND-1042', password: 'Balaji@123' });
  await call('POST', '/api/vendor/online', { online: true }, v.token);
  await call('POST', '/api/vendor/location', { lat: 28.4268, lng: 77.035 }, v.token);
  ok('vendor VND-1042 logged in, online, GPS at depot');

  const crm = await call('POST', '/api/auth/crm/login', { email: 'admin@acrossassist.com', password: 'Admin@123' });
  await call('PATCH', '/api/crm/vendors/VND-1107', { online: false }, crm.token);
  ok('CRM admin logged in');

  // Customer
  await call('POST', '/api/auth/customer/otp', { mobile: '9999999999' });
  const cu = await call('POST', '/api/auth/customer/verify', { mobile: '9999999999', code: '482913' });
  const me = await call('GET', '/api/customer/me', null, cu.token);
  ok(`customer logged in (${me.user.first}), ${me.vehicles.length} vehicles, ${me.cases.length} past cases`);
  if (me.active) {
    await call('POST', `/api/customer/cases/${me.active.id}/cancel`, { reason: 'Other' }, cu.token);
    ok(`cancelled leftover active case ${me.active.id}`);
  }
  const creta = me.vehicles.find((x) => x.make === 'Hyundai');
  // Covered by the plan while services remain; otherwise pay-per-use (exercises the payment path).
  const createCase = async (body) => {
    try {
      return await call('POST', '/api/customer/cases', body, cu.token);
    } catch (e) {
      if (e.data?.error?.code !== 'payment_required') throw e;
      const pay = await call('POST', '/api/customer/payments', { purpose: 'service', method: 'gpay', issue: body.issue, vehicleId: body.vehicleId }, cu.token);
      ok(`plan services used up → paid ₹${pay.amount} (${pay.txn})`);
      return call('POST', '/api/customer/cases', { ...body, txn: pay.txn }, cu.token);
    }
  };
  const created = await createCase({
    vehicleId: creta.id, issue: 'breakdown',
    loc: { line1: 'Golf Course Road, Sector 42', line2: 'Gurugram, Haryana 122002', landmark: 'Near metro pillar 112', lat: 28.457, lng: 77.095 },
    drop: { kind: 'workshop' },
  });
  const id = created.id;
  ok(`case created ${id} (stage ${created.stage}, drop: ${created.dropLabel})`);

  // Engine should offer within a couple of ticks.
  let vc;
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    try {
      vc = await call('GET', `/api/vendor/cases/${id}`, null, v.token);
      if (vc.status === 'offered') break;
    } catch {}
  }
  if (vc?.status !== 'offered') throw new Error('engine did not offer the case');
  ok(`engine offered case to VND-1042 · ${vc.distKm} km · payout ₹${vc.payout} · customer mobile masked: ${vc.customer.mobile}`);

  vc = await call('POST', `/api/vendor/cases/${id}/accept`, {}, v.token);
  ok(`accepted → ${vc.status}, full mobile now ${vc.customer.mobile}`);

  try {
    await call('POST', `/api/vendor/cases/${id}/dispatch`, { vtype: '4W FBT', plate: 'x', name: 'R', phone: '1' }, v.token);
    throw new Error('bad dispatch accepted');
  } catch (e) {
    if (e.status !== 400) throw e;
    ok('invalid dispatch form rejected (400)');
  }
  vc = await call('POST', `/api/vendor/cases/${id}/dispatch`, { vtype: '4W FBT', plate: 'hr55ab2291', name: 'Ramesh Kumar', phone: '9811140412' }, v.token);
  ok(`dispatched ${vc.assign.vehicle.plate} · ${vc.assign.driver.name}`);

  vc = await call('POST', `/api/vendor/cases/${id}/advance`, {}, v.token);
  ok(`status → ${vc.status}`);

  // Drive towards the incident.
  const from = { lat: 28.4268, lng: 77.035 };
  const to = { lat: 28.457, lng: 77.095 };
  for (let i = 1; i <= 4; i++) {
    const f = i / 5;
    await call('POST', '/api/vendor/location', { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f }, v.token);
    await sleep(300);
  }
  let cc = await call('GET', `/api/customer/cases/${id}`, null, cu.token);
  ok(`customer sees partner ${cc.partner.name} (${cc.partner.org}) · ETA ${cc.eta} min · ${cc.distanceKm} km`);

  try {
    await call('POST', `/api/vendor/cases/${id}/advance`, {}, v.token);
    throw new Error('geofence not enforced');
  } catch (e) {
    if (e.data?.error?.code !== 'geofence') throw e;
    ok(`geofence blocked early "reached": ${e.data.error.message}`);
  }
  await call('POST', '/api/vendor/location', to, v.token);
  vc = await call('POST', `/api/vendor/cases/${id}/advance`, {}, v.token);
  ok(`status → ${vc.status}`);

  // VCRF pickup with a photo.
  const photo = await call('POST', `/api/vendor/cases/${id}/media`, { dataUrl: sig, group: 'inc', t: Date.now(), gps: '28.457, 77.095' }, v.token);
  const photo2 = await call('POST', `/api/vendor/cases/${id}/media`, { dataUrl: sig, group: 'load', t: Date.now(), gps: '28.457, 77.095' }, v.token);
  vc = await call('POST', `/api/vendor/cases/${id}/vcrf/pickup`, { engine: 'G4FLNM458217', chassis: 'MALC381ALNM458217', items: { Headlights: true }, photos: { inc: [photo], load: [photo2] }, sigCust: sig, sigTech: sig }, v.token);
  ok(`VCRF pickup submitted (status ${vc.vcrfStatus})`);

  vc = await call('POST', `/api/vendor/cases/${id}/advance`, {}, v.token);
  ok(`status → ${vc.status}`);
  await call('POST', '/api/vendor/location', { lat: vc.drop.lat, lng: vc.drop.lng }, v.token);
  vc = await call('POST', `/api/vendor/cases/${id}/advance`, {}, v.token);
  ok(`status → ${vc.status}`);
  const photo3 = await call('POST', `/api/vendor/cases/${id}/media`, { dataUrl: sig, group: 'drop' }, v.token);
  vc = await call('POST', `/api/vendor/cases/${id}/vcrf/drop`, { items: { Headlights: true }, photos: { drop: [photo3] }, sigCust: sig, sigDealer: sig, signoff: { terms: true, sigCust: sig, sigTech: sig } }, v.token);
  ok(`VCRF drop + sign-off submitted (status ${vc.vcrfStatus})`);
  vc = await call('POST', `/api/vendor/cases/${id}/advance`, {}, v.token);
  ok(`status → ${vc.status}`);

  cc = await call('GET', `/api/customer/cases/${id}`, null, cu.token);
  ok(`customer view: state=${cc.state} stage=${cc.stage} vcrf=${cc.vcrf.status}`);
  await call('POST', `/api/customer/cases/${id}/rate`, { rating: 5 }, cu.token);
  ok('customer rated 5★');

  const detail = await call('GET', `/api/crm/cases/${id}`, null, crm.token);
  ok(`CRM: ${detail.events.length} audit events, ${detail.assignments.length} assignment(s), ${detail.trail.length} GPS points`);
  const dash = await call('GET', '/api/crm/dashboard', null, crm.token);
  ok(`CRM dashboard: ${dash.kpis.active} active · ${dash.kpis.completed_today} completed today · SLA ${dash.kpis.sla_pct}%`);

  // Reject → automatic reassignment path
  const c2 = await createCase({ vehicleId: creta.id, issue: 'battery', loc: { line1: 'MG Road, near Sahara Mall', lat: 28.48, lng: 77.08 } });
  for (let i = 0; i < 10; i++) {
    await sleep(1000);
    try {
      vc = await call('GET', `/api/vendor/cases/${c2.id}`, null, v.token);
      if (vc.status === 'offered') break;
    } catch {}
  }
  await call('POST', `/api/vendor/cases/${c2.id}/reject`, { reason: 'Driver not available' }, v.token);
  await sleep(2500);
  const d2 = await call('GET', `/api/crm/cases/${c2.id}`, null, crm.token);
  ok(`rejected case ${c2.id} → engine result: ${d2.needsAttention ? 'no other partner → CRM queue' : `re-offered to ${d2.assignment?.vendorId}`}`);
  await call('POST', `/api/customer/cases/${c2.id}/cancel`, { reason: 'I requested by mistake' }, cu.token);
  ok('customer cancelled second case');

  await call('PATCH', '/api/crm/vendors/VND-1107', { online: true }, crm.token);
  console.log('\nAll checks passed.');
}

main().catch((e) => {
  console.error('\n✗ FAILED:', e.message);
  process.exit(1);
});
