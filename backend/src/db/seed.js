/**
 * Seed data — taken from the two prototypes (policy certificate, VCRF, vendor master)
 * plus 30 days of generated history so the CRM and partner dashboards have numbers.
 *
 *   npm run db:seed            seeds only if the database is empty
 *   npm run db:reset           drops everything, re-migrates and re-seeds
 */
import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'node:url';
import { getDb, json } from './index.js';
import { migrate } from './migrate.js';
import { SERVICES, emptyVcrf, partsFor, fleetTypesFor, roadKm } from '@rsa/shared';
import { log } from '../lib/logger.js';

const hash = (p) => bcrypt.hashSync(p, 10);
const DAY = 86_400_000;
const MIN = 60_000;

/* ---------------- Reference data ---------------- */
export const DEMO = {
  customer: { mobile: '9999999999', first: 'Ankit', last: 'Sharma' },
  vendors: [
    { id: 'VND-1042', pass: 'Balaji@123' },
    { id: 'VND-2087', pass: 'Quick@123' },
    { id: 'VND-1107', pass: 'Highway@123' },
    { id: 'VND-1215', pass: 'Delhi@123' },
    { id: 'VND-3001', pass: 'Star@123', inactive: true },
  ],
  crm: [
    { email: 'admin@acrossassist.com', pass: 'Admin@123', role: 'admin' },
    { email: 'agent@acrossassist.com', pass: 'Agent@123', role: 'agent' },
  ],
};

const VENDORS = [
  { id: 'VND-1042', pass: 'Balaji@123', mobile: '9810012345', org: 'Shree Balaji Towing Services', ini: 'SB', owner: 'Rakesh Agarwal', city: 'Gurugram, Haryana', city_name: 'Gurugram', state: 'Haryana', geo: 'Plot 12, NH 48 Service Road, Sector 34, Gurugram, Haryana - 122001', zone: 'Gurugram · South Delhi', gst: '06ABCPA1234F1Z5', since: 'Mar 2021', rating: 4.8, depot: 'Sector 34 yard, NH 48 service road',
    caps: ['RSR', '2W FBT', 'UL', '4W FBT'], services: ['tow_bd', 'tow_acc', 'tyre', 'battery', 'fuel', 'key', 'repair'], base: [28.4268, 77.0350],
    fleet_loc: { RSR: '7JWV+4F, SECTOR 34, NH 48 SERVICE ROAD, GURUGRAM, HARYANA 122001', '2W FBT': '7JWV+4F, SECTOR 34, NH 48 SERVICE ROAD, GURUGRAM, HARYANA 122001', UL: '6MX2+9P, NH 48, NEAR KHERKI DAULA TOLL, MANESAR, HARYANA 122051', '4W FBT': '8J63+QW, MG ROAD, SECTOR 28, GURUGRAM, HARYANA 122002' } },
  { id: 'VND-2087', pass: 'Quick@123', mobile: '9899054321', org: 'QuickFix Roadside Services', ini: 'QF', owner: 'Neeraj Bhatia', city: 'Noida, Uttar Pradesh', city_name: 'Noida', state: 'Uttar Pradesh', geo: 'C-41, Sector 63, Noida, Uttar Pradesh - 201301', zone: 'Noida · Greater Noida', gst: '09AAKFQ5521M1Z2', since: 'Aug 2022', rating: 4.9, depot: 'Sector 63 workshop, Noida',
    caps: ['RSR', '2W FBT', '4W FBT', '4W ZeroDegree'], services: ['tow_bd', 'tyre', 'battery', 'fuel', 'repair'], base: [28.6270, 77.3780],
    fleet_loc: { RSR: 'JCG8+5R, C-41, SECTOR 63, NOIDA, UTTAR PRADESH 201301', '2W FBT': 'JCG8+5R, C-41, SECTOR 63, NOIDA, UTTAR PRADESH 201301', '4W FBT': 'FC2X+7M, NOIDA-GREATER NOIDA EXPRESSWAY, SECTOR 135, UTTAR PRADESH 201304', '4W ZeroDegree': 'FC2X+7M, NOIDA-GREATER NOIDA EXPRESSWAY, SECTOR 135, UTTAR PRADESH 201304' } },
  { id: 'VND-1107', pass: 'Highway@123', mobile: '9811177203', org: 'Gurugram Highway Recovery', ini: 'GH', owner: 'Sunil Yadav', city: 'Gurugram, Haryana', city_name: 'Gurugram', state: 'Haryana', geo: 'Sohna Road, Sector 49, Gurugram, Haryana - 122018', zone: 'Gurugram · Sohna Road', gst: '06AAGFG7720K1Z9', since: 'Jan 2023', rating: 4.7, depot: 'Sector 49 yard, Sohna Road',
    caps: ['RSR', '2W FBT', '4W FBT', 'UL'], services: ['tow_bd', 'tow_acc', 'tyre', 'battery', 'repair'], base: [28.4120, 77.0430],
    fleet_loc: { RSR: 'SOHNA ROAD, SECTOR 49, GURUGRAM 122018', '2W FBT': 'SOHNA ROAD, SECTOR 49, GURUGRAM 122018', '4W FBT': 'SOHNA ROAD, SECTOR 49, GURUGRAM 122018', UL: 'SOHNA ROAD, SECTOR 49, GURUGRAM 122018' } },
  { id: 'VND-1215', pass: 'Delhi@123', mobile: '9811215215', org: 'Delhi Quick Assist', ini: 'DQ', owner: 'Harpreet Singh', city: 'New Delhi, Delhi', city_name: 'New Delhi', state: 'Delhi', geo: 'Mehrauli–Badarpur Road, Saket, New Delhi - 110017', zone: 'South & Central Delhi', gst: '07AAJFD1215P1Z3', since: 'Jun 2022', rating: 4.6, depot: 'Saket depot',
    caps: ['RSR', '2W FBT', '4W FBT', 'Mini Truck'], services: ['tow_bd', 'tow_acc', 'tyre', 'battery', 'fuel', 'key', 'repair'], base: [28.5245, 77.2066],
    fleet_loc: { RSR: 'SAKET, NEW DELHI 110017', '2W FBT': 'SAKET, NEW DELHI 110017', '4W FBT': 'SAKET, NEW DELHI 110017', 'Mini Truck': 'SAKET, NEW DELHI 110017' } },
  { id: 'VND-3001', pass: 'Star@123', mobile: '9811130010', org: 'Star Highway Recovery', ini: 'SH', owner: 'Mahesh Gupta', city: 'Faridabad, Haryana', city_name: 'Faridabad', state: 'Haryana', geo: 'Sector 37, Faridabad', zone: 'Faridabad', gst: '06AAKFS3001Q1Z1', since: 'Feb 2020', rating: 4.2, depot: 'Sector 37 Faridabad', status: 'inactive',
    caps: ['4W FBT'], services: ['tow_bd', 'tow_acc'], base: [28.4744, 77.3036], fleet_loc: {} },
];

const WORKSHOPS = [
  ['Hyundai Service, Sector 44', 'Sector 44, Gurugram, Haryana 122003', ['Hyundai'], 28.4520, 77.0700, 'Gurugram', 'Haryana'],
  ['Prem Motors (Hyundai) workshop', 'Sector 37, Gurugram, Haryana 122004', ['Hyundai'], 28.4400, 77.0100, 'Gurugram', 'Haryana'],
  ['Maruti Suzuki Arena workshop', 'Udyog Vihar Phase 4, Gurugram 122015', ['Maruti Suzuki'], 28.5000, 77.0800, 'Gurugram', 'Haryana'],
  ['Tata Motors service centre', 'Sector 34, Gurugram, Haryana 122001', ['Tata'], 28.4300, 77.0200, 'Gurugram', 'Haryana'],
  ['Revolt service centre, Sector 14', 'Old Delhi Road, Gurugram, Haryana 122001', ['Revolt'], 28.4720, 77.0420, 'Gurugram', 'Haryana'],
  ['Aprilia & Vespa service, Sector 29', 'Sector 29, Gurugram, Haryana 122001', ['Aprilia', 'Vespa'], 28.4690, 77.0650, 'Gurugram', 'Haryana'],
  ['Honda Cars service, Sector 14', 'Sector 14, Gurugram, Haryana 122001', ['Honda'], 28.4730, 77.0480, 'Gurugram', 'Haryana'],
  ['Kia service — Sector 63', 'Noida, Uttar Pradesh 201301', ['Kia'], 28.6200, 77.3800, 'Noida', 'Uttar Pradesh'],
  ['Maruti Suzuki service, Sector 18', 'Noida, Uttar Pradesh 201301', ['Maruti Suzuki'], 28.5700, 77.3230, 'Noida', 'Uttar Pradesh'],
  ['Mahindra service, Okhla Phase 2', 'New Delhi 110020', ['Mahindra'], 28.5355, 77.2700, 'New Delhi', 'Delhi'],
  ['Toyota service, Mathura Road', 'New Delhi 110044', ['Toyota'], 28.5100, 77.2900, 'New Delhi', 'Delhi'],
  ['Multi-brand workshop, Saket', 'Saket, New Delhi 110017', [], 28.5245, 77.2100, 'New Delhi', 'Delhi'],
];

const LOCS = {
  'VND-1042': [
    ['Golf Course Road, near Sector 42 metro', 'Sector 42, Gurugram, Haryana 122002', 'Opposite Rapid Metro pillar 41', 28.4570, 77.0950],
    ['NH 48, Rajiv Chowk flyover (southbound)', 'Sector 15, Gurugram, Haryana 122001', 'Before Kherki Daula toll', 28.4421, 77.0405],
    ['MG Road, near Sahara Mall', 'Sector 28, Gurugram, Haryana 122002', 'Bus stop side', 28.4800, 77.0800],
    ['DLF Cyber City, Building 10 basement', 'DLF Phase 2, Gurugram, Haryana 122002', 'Level B2, pillar C14', 28.4950, 77.0890],
    ['Southern Peripheral Road, Sector 69', 'Gurugram, Haryana 122101', 'Near Tulip petrol pump', 28.3990, 77.0420],
  ],
  'VND-2087': [
    ['Noida–Greater Noida Expressway, Sector 135', 'Noida, Uttar Pradesh 201304', 'Near Advant Navis tower', 28.4970, 77.4010],
    ['DND Flyway exit, Sector 15A', 'Noida, Uttar Pradesh 201301', 'Exit ramp, left shoulder', 28.5830, 77.3110],
    ['Sector 18 market, Atta Road', 'Noida, Uttar Pradesh 201301', 'Opposite Wave Mall parking', 28.5700, 77.3230],
  ],
  'VND-1107': [
    ['Sohna Road, Vatika Business Park', 'Sector 49, Gurugram, Haryana 122018', 'Gate 2, service lane', 28.4120, 77.0430],
    ['Golf Course Extension Road, Sector 65', 'Gurugram, Haryana 122102', 'Near M3M Urbana', 28.4030, 77.0740],
  ],
  'VND-1215': [
    ['Press Enclave Marg, Saket', 'New Delhi 110017', 'Opposite Select Citywalk', 28.5280, 77.2190],
    ['Outer Ring Road, Nehru Place flyover', 'New Delhi 110019', 'Below flyover, near pillar 12', 28.5490, 77.2510],
  ],
};

const CUSTOMERS = ['Priya Mehta', 'Rohan Verma', 'Neha Kapoor', 'Arjun Singh', 'Kavya Iyer', 'Vikram Malhotra', 'Sneha Gupta', 'Rahul Bansal', 'Pooja Nair', 'Aditya Rao', 'Simran Kaur', 'Manish Jain', 'Divya Reddy', 'Karan Chopra', 'Jay Meena'];
const VEH = [
  ['Hyundai', 'Creta', 'car', 'Polar White', 'Petrol'], ['Maruti Suzuki', 'Swift', 'car', 'Pearl Red', 'Petrol'], ['Tata', 'Nexon EV', 'car', 'Flame Red', 'Electric'],
  ['Honda', 'City', 'car', 'Lunar Silver', 'Petrol'], ['Mahindra', 'XUV700', 'car', 'Midnight Black', 'Diesel'], ['Kia', 'Seltos', 'car', 'Gravity Grey', 'Diesel'],
  ['Toyota', 'Innova Crysta', 'car', 'Super White', 'Diesel'], ['Honda', 'Activa 6G', 'bike', 'Pearl Blue', 'Petrol'], ['Royal Enfield', 'Classic 350', 'bike', 'Gunmetal Grey', 'Petrol'],
  ['TVS', 'Apache RTR 160', 'bike', 'Racing Red', 'Petrol'],
];
const DESC = {
  tow_bd: ['Engine stalled while driving and will not restart. Check-engine light is on.', 'Gearbox stuck in neutral, vehicle will not move.', 'Overheating warning, coolant leaking under the vehicle.'],
  tow_acc: ['Front-end collision at low speed. No injuries. Radiator damaged, vehicle not drivable.', 'Rear-ended at signal. Rear wheel misaligned, cannot be driven.'],
  tyre: ['Rear tyre punctured, no spare available.', 'Front left tyre burst on the highway. Spare is flat too.'],
  battery: ['Vehicle will not start, dashboard lights flicker. Battery likely drained.', 'Left headlights on overnight, battery dead.'],
  fuel: ['Ran out of fuel, needs 5 litres of petrol.'],
  key: ['Keys locked inside the vehicle.'],
  repair: ['Clutch cable snapped; replaced on the spot.', 'Chain came off the sprocket.'],
};
const SVC_ISSUE = { tow_bd: 'breakdown', tow_acc: 'accident', tyre: 'tyre', battery: 'battery', fuel: 'fuel', key: 'key', repair: 'repair' };
const DRIVERS = ['Ramesh Kumar', 'Sunil Yadav', 'Imran Khan', 'Vikas Sharma', 'Deepak Chauhan', 'Salman Ali', 'Ajay Tomar', 'Mohit Saini'];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];
const pad = (n, w = 2) => String(n).padStart(w, '0');
const istDate = (ts) => {
  const d = new Date(ts + 330 * MIN);
  return `${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}${d.getUTCFullYear()}`;
};
const iso = (ts) => new Date(ts).toISOString();
const ini = (n) => n.split(' ').map((x) => x[0]).join('').slice(0, 2).toUpperCase();

/* ---------------- Seed ---------------- */
export async function seed(db) {
  await db.tx(async (tx) => {
    /* CRM users */
    for (const u of DEMO.crm) {
      await tx.query('INSERT INTO crm_users (email, name, role, password_hash) VALUES ($1,$2,$3,$4)', [u.email, u.role === 'admin' ? 'Ops Admin' : 'Support Agent', u.role, hash(u.pass)]);
    }
    /* Vendors */
    for (const v of VENDORS) {
      await tx.query(
        `INSERT INTO vendors (id, password_hash, org, ini, owner, mobile, city, city_name, state, vtype, geo, zone, gst, since, rating, status, depot,
                              services, caps, fleet_loc, base_lat, base_lng, online)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Network',$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19::jsonb,$20,$21,$22)`,
        [v.id, hash(v.pass), v.org, v.ini, v.owner, v.mobile, v.city, v.city_name, v.state, v.geo, v.zone, v.gst, v.since, v.rating, v.status || 'active', v.depot,
          json(v.services), json(v.caps), json(v.fleet_loc), v.base[0], v.base[1], false],
      );
    }
    /* Workshops */
    for (const [name, line2, brands, lat, lng, city, state] of WORKSHOPS) {
      await tx.query('INSERT INTO workshops (name, line2, brands, lat, lng, city, state) VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7)', [name, line2, json(brands), lat, lng, city, state]);
    }

    /* Demo customer from the policy certificate */
    const ankit = await tx.one(
      `INSERT INTO customers (mobile, first_name, last_name, email, dob, city, state, pin, address, home_lat, home_lng)
       VALUES ('9999999999','Ankit','Sharma','acrossassist@gmail.com','01/01/2002','Gurugram','Haryana','122002',
               'Plot No 91, 1st Floor, Sector 44, Gurgaon, Near Huda Metro Station, Haryana - 122002', 28.4522, 77.0723) RETURNING id`,
    );
    const creta = await tx.one(`INSERT INTO vehicles (customer_id, make, model, reg, type, kind, fuel, color, year, engine, chassis)
      VALUES ($1,'Hyundai','Creta','HR 26 DX 4821','4 Wheeler','car','Petrol','Polar White','2023','G4FLNM458217','MALC381ALNM458217') RETURNING id`, [ankit.id]);
    const aprilia = await tx.one(`INSERT INTO vehicles (customer_id, make, model, reg, type, kind, fuel, color, year, engine, chassis)
      VALUES ($1,'Aprilia','SR 125','ABC777','2 Wheeler','bike','Petrol','Matt Black','','M454M1004512','MBXSR125KPA004512') RETURNING id`, [ankit.id]);
    const p1 = await tx.one(`INSERT INTO plans (vehicle_id, product_code, certificate_no, start_date, end_date, included, amount_paise)
      VALUES ($1,'RSA_MED_ACC_1Y','RSR070726001065','2026-06-19','2027-06-18',4,32600) RETURNING id`, [creta.id]);
    const p2 = await tx.one(`INSERT INTO plans (vehicle_id, product_code, certificate_no, start_date, end_date, included, amount_paise)
      VALUES ($1,'RSA_MED_ACC_1Y','RSR071025000412','2025-10-07','2026-10-06',4,32600) RETURNING id`, [aprilia.id]);
    await tx.query('UPDATE vehicles SET current_plan_id = $1 WHERE id = $2', [p1.id, creta.id]);
    await tx.query('UPDATE vehicles SET current_plan_id = $1 WHERE id = $2', [p2.id, aprilia.id]);

    /* Ankit's past cases (SRN061020260006 is the supplied VCRF PDF) */
    const past = [
      { id: 'SRN061020260006', veh: aprilia.id, plan: p2.id, issue: 'breakdown', status: 'completed', created: '2026-10-06T13:09:49Z', done: '2026-10-06T13:25:25Z', vendor: 'VND-1107', driver: 'Sunil Yadav',
        inc: ['Sikar Railway Station - Junction Bikaner - Agra Road RailWay Colony Sakpura Mohlla Railway Quaters', 'Sikar, Rajasthan, India', 27.6094, 75.1399, 'Alwar', 'Rajasthan'],
        drop: ['india gate, Sitapura Industrial Area', 'Sitapura, Jaipur, Rajasthan, India', 26.7800, 75.8400], legacy: true },
      { id: 'SRN140820260019', veh: creta.id, plan: p1.id, issue: 'battery', status: 'completed', created: '2026-08-14T02:42:00Z', done: '2026-08-14T03:21:00Z', vendor: 'VND-1042', driver: 'Imran Khan',
        inc: ['Sector 29 Market, near Leisure Valley Park', 'Gurugram, Haryana', 28.4680, 77.0640, 'Gurugram', 'Haryana'] },
      { id: 'SRN120720260031', veh: aprilia.id, plan: p2.id, issue: 'tyre', status: 'completed', created: '2026-07-12T13:35:00Z', done: '2026-07-12T14:11:00Z', vendor: 'VND-1042', driver: 'Imran Khan',
        inc: ['NH 48, near Kherki Daula Toll Plaza', 'Gurugram, Haryana', 28.3960, 76.9890, 'Gurugram', 'Haryana'] },
      { id: 'SRN030620260008', veh: aprilia.id, plan: p2.id, issue: 'tyre', status: 'cancelled', created: '2026-06-03T15:40:00Z', reason: 'Vehicle started working',
        inc: ['MG Road, near Sikanderpur Metro', 'Gurugram', 28.4810, 77.0930, 'Gurugram', 'Haryana'] },
    ];
    for (const p of past) {
      const tow = p.issue === 'breakdown';
      const svc = { breakdown: 'tow_bd', battery: 'battery', tyre: 'tyre' }[p.issue];
      const times = { created: p.created };
      if (p.status === 'completed') Object.assign(times, { assigned: p.created, dispatched: p.created, enroute: p.created, reached: p.created, ...(tow ? { todrop: p.done, atdrop: p.done } : {}), completed: p.done });
      else times.cancelled = p.created;
      const veh = p.veh === creta.id ? { kind: 'car', fuel: 'Petrol' } : { kind: 'bike', fuel: 'Petrol' };
      const vcrf = p.status !== 'completed' ? {} : p.legacy ? { legacyPdf: true } : sampleVcrf(veh, tow, Date.parse(p.done), p.id);
      await tx.query(
        `INSERT INTO cases (id, customer_id, vehicle_id, plan_id, issue, service, tow, status, incident, drop_loc, description, vendor_id, driver, tow_vehicle,
                            times, vcrf, vcrf_status, cancel_reason, cancelled_by, created_at, updated_at, completed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$18,$19,$20,$20,$21)`,
        [p.id, ankit.id, p.veh, p.plan, p.issue, svc, tow, p.status,
          json({ line1: p.inc[0], line2: p.inc[1], lat: p.inc[2], lng: p.inc[3], city: p.inc[4], state: p.inc[5], landmark: '' }),
          p.drop ? json({ kind: 'custom', line1: p.drop[0], line2: p.drop[1], lat: p.drop[2], lng: p.drop[3] }) : null,
          SERVICES[svc].t, p.vendor || null, p.driver ? json({ name: p.driver, phone: '98111 40412', ini: ini(p.driver) }) : null,
          p.driver ? json({ plate: tow ? 'HR 55 BC 7720' : 'HR 26 CK 1187', vtype: tow ? '2W FBT' : 'RSR' }) : null,
          json(times), json(vcrf), p.status === 'completed' ? 'ready' : 'none', p.reason || null, p.reason ? 'customer' : null, p.created, p.done || null],
      );
      if (p.vendor) {
        await tx.query(
          `INSERT INTO assignments (case_id, vendor_id, status, offered_at, accept_deadline, accepted_at, dispatch_deadline, dispatched_at, ended_at, distance_km, payout)
           VALUES ($1,$2,'completed',$3,$3::timestamptz + interval '5 minutes',$3::timestamptz + interval '50 seconds',$3::timestamptz + interval '10 minutes',$3::timestamptz + interval '3 minutes',$4,5.2,$5)`,
          [p.id, p.vendor, p.created, p.done, SERVICES[svc].base + 120],
        );
      }
    }

    // Transmission / drivetrain decide the tow method (playbook vehicle master).
    await tx.query(`UPDATE vehicles SET transmission = 'manual', drivetrain = '2wd' WHERE id = $1`, [creta.id]);

    /* A few more customers with active plans, for CRM testing */
    const extra = [
      ['9876543210', 'Priya', 'Mehta', 'Maruti Suzuki', 'Swift', 'HR 26 BQ 7781', 'car', 'Petrol', 'Pearl Red', 28.4595, 77.0266],
      ['9123456780', 'Rohan', 'Verma', 'Honda', 'Activa 6G', 'DL 3S EZ 1144', 'bike', 'Petrol', 'Pearl Blue', 28.5245, 77.2066],
      ['9811166320', 'Kavya', 'Iyer', 'Tata', 'Nexon EV', 'HR 51 BX 9034', 'car', 'Electric', 'Flame Red', 28.4421, 77.0405],
    ];
    for (const [mobile, first, last, make, model, reg, kind, fuel, color, lat, lng] of extra) {
      const cu = await tx.one(`INSERT INTO customers (mobile, first_name, last_name, city, state, address, home_lat, home_lng) VALUES ($1,$2,$3,'Gurugram','Haryana',$4,$5,$6) RETURNING id`, [mobile, first, last, `House 12, near ${model} owners park`, lat, lng]);
      const v = await tx.one(`INSERT INTO vehicles (customer_id, make, model, reg, type, kind, fuel, color, engine, chassis) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [cu.id, make, model, reg, kind === 'car' ? '4 Wheeler' : '2 Wheeler', kind, fuel, color, `ENG${reg.replace(/\s/g, '')}`, `CHS${reg.replace(/\s/g, '')}00`]);
      const p = await tx.one(`INSERT INTO plans (vehicle_id, product_code, certificate_no, start_date, end_date, included, amount_paise)
        VALUES ($1,'RSA_MED_ACC_1Y', 'RSR' || $2, current_date - 60, current_date + 304, 4, 32600) RETURNING id`, [v.id, reg.replace(/\s/g, '')]);
      await tx.query('UPDATE vehicles SET current_plan_id = $1 WHERE id = $2', [p.id, v.id]);
    }

    await seedHistory(tx);
  });
}

function sampleVcrf(veh, tow, at, seedKey) {
  const v = emptyVcrf();
  const parts = partsFor(veh) || [];
  const sig = sampleSig(seedKey.length);
  v.pickup = { done: true, at: iso(at - 30 * MIN), engine: 'ON FILE', chassis: 'ON FILE', items: Object.fromEntries(parts.map((p) => [p, true])), photos: { inc: [], load: [] }, sigCust: sig, sigTech: sig, sample: true };
  if (tow) v.drop = { done: true, at: iso(at), items: Object.fromEntries(parts.map((p) => [p, true])), photos: { drop: [] }, sigCust: sig, sigDealer: sig, sample: true };
  v.signoff = { terms: true, sigCust: sig, sigTech: sig, at: iso(at) };
  return v;
}
function sampleSig(seedN) {
  const r = rng(seedN);
  let d = 'M10 40';
  for (let i = 0; i < 7; i++) d += ` Q${20 + i * 30} ${(8 + r() * 54).toFixed(1)} ${34 + i * 30} ${(22 + r() * 28).toFixed(1)}`;
  return 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 70"><path d="${d}" fill="none" stroke="#1A3FB8" stroke-width="2.4" stroke-linecap="round"/></svg>`).toString('base64');
}

/** 30 days of outcomes per partner — mirrors the prototype's history generator. */
async function seedHistory(tx) {
  const now = Date.now();
  const custIds = [];
  const r0 = rng(99);
  for (let i = 0; i < CUSTOMERS.length; i++) {
    const [first, last] = CUSTOMERS[i].split(' ');
    const cu = await tx.one(`INSERT INTO customers (mobile, first_name, last_name, city, state) VALUES ($1,$2,$3,'Gurugram','Haryana') RETURNING id`, [`97${String(10000000 + Math.floor(r0() * 89999999)).slice(0, 8)}`, first, last]);
    const [make, model, kind, color, fuel] = VEH[i % VEH.length];
    const st = ['HR 26', 'HR 55', 'DL 8C', 'UP 16'][i % 4];
    const v = await tx.one(`INSERT INTO vehicles (customer_id, make, model, reg, type, kind, fuel, color) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [cu.id, make, model, `${st} ${'ABCDEFGHJK'[i % 10]}${'LMNPRSTUVW'[(i * 3) % 10]} ${1000 + Math.floor(r0() * 8999)}`, kind === 'car' ? '4 Wheeler' : '2 Wheeler', kind, fuel, color]);
    const p = await tx.one(`INSERT INTO plans (vehicle_id, product_code, certificate_no, start_date, end_date, included, used_override) VALUES ($1,'RSA_MED_ACC_1Y',$2, current_date - 200, current_date + 165, 4, NULL) RETURNING id`, [v.id, `RSR${100000 + i}`]);
    await tx.query('UPDATE vehicles SET current_plan_id = $1 WHERE id = $2', [p.id, v.id]);
    custIds.push({ cu: cu.id, v: v.id, p: p.id, kind, fuel });
  }

  const workshops = await tx.many('SELECT * FROM workshops');
  let seq = 9000;
  for (const vend of VENDORS.filter((v) => v.status !== 'inactive')) {
    const r = rng(vend.id.charCodeAt(4) * 31 + 7);
    const n = { 'VND-1042': 28, 'VND-2087': 14, 'VND-1107': 10, 'VND-1215': 10 }[vend.id] || 8;
    const locs = LOCS[vend.id];
    for (let i = 0; i < n; i++) {
      const daysAgo = i < 4 ? 0 : 1 + Math.floor(r() * 29);
      const t0 = now - daysAgo * DAY - (60 + Math.floor(r() * 600)) * MIN;
      const svc = pick(r, vend.services);
      const tow = SERVICES[svc].tow;
      const who = pick(r, custIds);
      if (tow && !fleetTypesFor({ tow, kind: who.kind }).some((k) => vend.caps.includes(k))) continue;
      const L = pick(r, locs);
      const inc = { line1: L[0], line2: L[1], landmark: L[2], lat: L[3], lng: L[4], city: vend.city_name, state: vend.state };
      const w = tow ? workshops.reduce((b, x) => (Math.hypot(x.lat - inc.lat, x.lng - inc.lng) < Math.hypot(b.lat - inc.lat, b.lng - inc.lng) ? x : b)) : null;
      const drop = w ? { kind: 'workshop', line1: w.name, line2: w.line2, lat: w.lat, lng: w.lng } : null;
      const x = r();
      const outcome = i < 3 ? 'completed' : x < 0.78 ? 'completed' : x < 0.85 ? 'rejected' : x < 0.9 ? 'accept_timeout' : x < 0.93 ? 'dispatch_timeout' : 'customer';
      const id = `SRN${istDate(t0)}${pad(seq--, 4)}`;
      const dist = +(2 + r() * 9).toFixed(1);
      const dropKm = drop ? roadKm(inc, drop) : 0;
      const driverName = pick(r, DRIVERS);
      const acc = t0 + (25 + Math.floor(r() * 150)) * 1000;
      const dsp = acc + (90 + Math.floor(r() * 420)) * 1000;
      const times = { created: iso(t0 - 3 * MIN) };
      let status = 'cancelled';
      let aStatus = outcome;
      let ended = null;
      let completedAt = null;
      let vcrf = {};
      const extraTimes = {};
      if (outcome === 'completed') {
        status = 'completed';
        aStatus = 'completed';
        let t = dsp + (1 + Math.floor(r() * 3)) * MIN;
        extraTimes.enroute = t;
        t += Math.round(dist * 2.6 * MIN);
        extraTimes.reached = t;
        if (tow) {
          t += (12 + Math.floor(r() * 10)) * MIN;
          extraTimes.todrop = t;
          t += Math.round(dropKm * 2.8 * MIN);
          extraTimes.atdrop = t;
          t += (6 + Math.floor(r() * 8)) * MIN;
        } else t += (15 + Math.floor(r() * 20)) * MIN;
        if (t > now - 10 * MIN) t = now - 10 * MIN;
        completedAt = t;
        ended = t;
        Object.assign(times, { assigned: iso(acc), dispatched: iso(dsp), ...Object.fromEntries(Object.entries(extraTimes).map(([k, v]) => [k, iso(Math.min(v, t))])), completed: iso(t) });
        vcrf = sampleVcrf(who, tow, t, id);
      } else if (outcome === 'customer') {
        ended = dsp + 5 * MIN;
        Object.assign(times, { assigned: iso(acc), dispatched: iso(dsp), cancelled: iso(ended) });
      } else {
        ended = outcome === 'rejected' ? t0 + 60_000 : outcome === 'accept_timeout' ? t0 + 5 * MIN : acc + 10 * MIN;
        times.cancelled = iso(ended + 20 * MIN);
      }
      const cancelReason = outcome === 'customer' ? 'My vehicle started working' : status === 'cancelled' ? 'No partner could take the case' : null;
      const working = ['completed', 'customer'].includes(outcome);
      await tx.query(
        `INSERT INTO cases (id, customer_id, vehicle_id, plan_id, issue, service, tow, status, incident, drop_loc, description, vendor_id, driver, tow_vehicle,
                            times, vcrf, vcrf_status, cancel_reason, cancelled_by, created_at, updated_at, completed_at, rating)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$18,$19,$20,$21,$22,$23)`,
        [id, who.cu, who.v, who.p, SVC_ISSUE[svc], svc, tow, status, json(inc), json(drop), pick(r, DESC[svc]),
          working ? vend.id : null,
          working ? json({ name: driverName, phone: `98${Math.floor(100 + r() * 899)} ${Math.floor(10000 + r() * 89999)}`, ini: ini(driverName) }) : null,
          working ? json({ plate: `HR 55 ${'ABCD'[i % 4]}${'KLMN'[(i + 1) % 4]} ${1000 + i * 37}`, vtype: tow ? (who.kind === 'bike' ? '2W FBT' : vend.caps.find((k) => k.startsWith('4W')) || vend.caps[0]) : 'RSR' }) : null,
          json(times), json(vcrf), status === 'completed' ? 'ready' : 'none', cancelReason, status === 'cancelled' ? (outcome === 'customer' ? 'customer' : 'crm') : null,
          iso(t0 - 3 * MIN), iso(ended || t0), completedAt ? iso(completedAt) : null, status === 'completed' ? 4 + Math.round(r()) : null],
      );
      await tx.query(
        `INSERT INTO assignments (case_id, vendor_id, status, offered_at, accept_deadline, accepted_at, dispatch_deadline, dispatched_at, ended_at, distance_km, drop_km, payout, reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [id, vend.id, aStatus, iso(t0), iso(t0 + 5 * MIN),
          ['completed', 'customer', 'dispatch_timeout'].includes(outcome) ? iso(acc) : null,
          ['completed', 'customer', 'dispatch_timeout'].includes(outcome) ? iso(acc + 10 * MIN) : null,
          working ? iso(dsp) : null, ended ? iso(ended) : null, dist, dropKm, SERVICES[svc].base + Math.round((dist + dropKm) * 18 / 10) * 10,
          outcome === 'rejected' ? 'No vehicle available right now' : null],
      );
    }
  }
}

export async function seedIfEmpty() {
  const db = await getDb();
  const { n } = await db.one('SELECT count(*)::int AS n FROM vendors');
  if (n > 0) return false;
  log.info('seeding database…');
  await seed(db);
  log.info('seed complete');
  return true;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    const db = await getDb();
    if (process.argv.includes('--reset')) {
      log.warn('dropping all tables');
      await db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    }
    await migrate();
    const did = await seedIfEmpty();
    if (!did) log.info('database already has data — use `npm run db:reset` to start over');
    await db.close();
  })().catch((e) => {
    log.error(e);
    process.exit(1);
  });
}
