import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waEventFor, botStatusOf, issueForService } from '../src/services/botService.js';

test('WhatsApp events: one per meaningful status change', () => {
  assert.equal(waEventFor({ status: 'searching', wa_status: null, delayed: false }), null);
  assert.equal(waEventFor({ status: 'searching', wa_status: null, delayed: true }), 'DELAYED');
  assert.equal(waEventFor({ status: 'assigned', wa_status: null }), 'DEALER_ASSIGNED');
  assert.equal(waEventFor({ status: 'dispatched', wa_status: 'DEALER_ASSIGNED' }), 'DEALER_ASSIGNED'); // deduped by caller
  assert.equal(waEventFor({ status: 'enroute', wa_status: 'DEALER_ASSIGNED' }), 'ON_THE_WAY');
  assert.equal(waEventFor({ status: 'searching', wa_status: 'ON_THE_WAY', delayed: true }), 'REASSIGNING');
  assert.equal(waEventFor({ status: 'searching', wa_status: 'REASSIGNING', delayed: true }), null);
  assert.equal(waEventFor({ status: 'reached', wa_status: 'ON_THE_WAY' }), 'REACHED');
  assert.equal(waEventFor({ status: 'todrop', wa_status: 'REACHED' }), null);
  assert.equal(waEventFor({ status: 'completed', wa_status: 'REACHED' }), 'COMPLETED');
  assert.equal(waEventFor({ status: 'cancelled', wa_status: 'REACHED' }), null);
});

test('bot vocabulary mapping', () => {
  assert.equal(botStatusOf({ status: 'searching', needs_attention: true }), 'UNASSIGNED');
  assert.equal(botStatusOf({ status: 'todrop' }), 'TOWING');
  assert.equal(issueForService('FLAT_TYRE'), 'tyre');
  assert.equal(issueForService('TOWING'), 'breakdown');
  assert.equal(issueForService('something_new'), 'other');
});

test('typed text that is not an address is never geocoded', async () => {
  const { looksLikeAddress } = await import('../src/services/geoService.js');
  for (const bad of ['sent', 'Sent!', 'ok', 'done', 'here', 'bhej diya', 'location sent', 'abc']) assert.equal(looksLikeAddress(bad), false, bad);
  for (const good of ['Sector 44, Gurgaon', 'Near Huda City Centre metro', 'Plot 12 Udyog Vihar']) assert.equal(looksLikeAddress(good), true, good);
});
