import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextCaseStatus, customerStage, fleetTypesFor, suggestVT, haversineKm, priceFor, vcrfDone, normPlate, normalizeMobile, isIndianMobile } from '@rsa/shared';
import { dispatchErrors } from '../src/services/caseService.js';
import { payoutFor } from '../src/services/dispatchEngine.js';
import { srn } from '../src/lib/ids.js';

test('tow cases go through drop; on-spot cases skip it', () => {
  const walk = (tow) => {
    const out = [];
    for (let s = 'assigned'; s; s = nextCaseStatus(s, tow)) out.push(s);
    return out;
  };
  assert.deepEqual(walk(true), ['assigned', 'dispatched', 'enroute', 'reached', 'todrop', 'atdrop', 'completed']);
  assert.deepEqual(walk(false), ['assigned', 'dispatched', 'enroute', 'reached', 'completed']);
});

test('case status maps onto the 7 customer stages', () => {
  assert.equal(customerStage('searching'), 0);
  assert.equal(customerStage('assigned'), 1);
  assert.equal(customerStage('dispatched'), 1);
  assert.equal(customerStage('enroute'), 2);
  assert.equal(customerStage('reached'), 3);
  assert.equal(customerStage('todrop'), 4);
  assert.equal(customerStage('atdrop'), 5);
  assert.equal(customerStage('completed'), 6);
});

test('fleet matching picks a vehicle that can carry the customer vehicle', () => {
  assert.deepEqual(fleetTypesFor({ tow: false }), ['RSR']);
  assert.ok(fleetTypesFor({ tow: true, kind: 'bike' }).includes('2W FBT'));
  assert.equal(suggestVT({ tow: true, vehicle: { kind: 'car' } }, ['RSR', '2W FBT', 'UL', '4W FBT']), '4W FBT');
  assert.equal(suggestVT({ tow: false, vehicle: { kind: 'car' } }, ['RSR', '4W FBT']), 'RSR');
});

test('geo + pricing helpers', () => {
  const d = haversineKm({ lat: 28.4595, lng: 77.0266 }, { lat: 28.6139, lng: 77.209 });
  assert.ok(d > 24 && d < 26, `Gurugram → Delhi ≈ 25 km, got ${d}`);
  assert.equal(priceFor('breakdown', 'car'), 2499);
  assert.equal(priceFor('tyre', 'bike'), 399);
  assert.equal(payoutFor('tow_bd', 5, 5), 1450 + 180);
});

test('VCRF completeness depends on tow', () => {
  assert.equal(vcrfDone({ pickup: { done: true }, drop: { done: false } }, false), true);
  assert.equal(vcrfDone({ pickup: { done: true }, drop: { done: false } }, true), false);
  assert.equal(vcrfDone({ pickup: { done: true }, drop: { done: true } }, true), true);
});

test('dispatch form validation', () => {
  assert.equal(dispatchErrors({ vtype: '4W FBT', plate: 'HR55AB2291', name: 'Ramesh Kumar', phone: '9811140412' }).length, 0);
  const keys = dispatchErrors({ vtype: 'Spaceship', plate: 'X1', name: 'R2', phone: '12345' }).map((e) => e[0]);
  assert.deepEqual(keys.sort(), ['name', 'phone', 'plate', 'vtype']);
});

test('identifiers and normalisation', () => {
  assert.match(srn(14, new Date('2026-11-13T05:00:00Z')), /^SRN131120260014$/);
  assert.equal(normPlate('hr55ab2291'), 'HR 55 AB 2291');
  assert.equal(normalizeMobile('+91 98111 40412'), '9811140412');
  assert.equal(isIndianMobile('5811140412'), false);
});
