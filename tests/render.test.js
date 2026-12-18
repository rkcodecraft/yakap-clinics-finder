import { test } from 'node:test';
import assert from 'node:assert/strict';

import { expiryNoticeText, getStandardExpiryDate, statusText } from '../public/js/render.js';

test('getStandardExpiryDate returns the shared date only when active and dominant', () => {
  assert.equal(getStandardExpiryDate({ date: '2026-12-31', share: 0.72 }, '2026-12-16'), '2026-12-31');
  assert.equal(getStandardExpiryDate({ date: '2026-12-31', share: 0.24 }, '2026-12-16'), '');
  assert.equal(getStandardExpiryDate({ date: '2026-12-31', share: 0.72 }, '2027-01-01'), '');
  assert.equal(getStandardExpiryDate(null, '2026-12-16'), '');
});

test('expiryNoticeText formats active, past, and fallback notices using facilities', () => {
  assert.equal(
    expiryNoticeText({ date: '2026-12-31', share: 0.72 }, '2026-12-16'),
    'Most facilities are accredited through Dec 31, 2026. Please call ahead or check with PhilHealth to confirm their status before visiting.',
  );
  assert.equal(
    expiryNoticeText({ date: '2026-12-31', share: 0.72 }, '2027-01-01'),
    'Most facilities show accreditation ending Dec 31, 2026, which has passed. PhilHealth may have published a newer list, so check the source below.',
  );
  assert.equal(
    expiryNoticeText({ date: '2026-12-31', share: 0.1 }, '2026-12-16'),
    'Listings can change between PhilHealth updates. Please call ahead or check with PhilHealth to confirm their status before visiting.',
  );
});

test('statusText uses singular and plural facility wording', () => {
  assert.equal(
    statusText({ query: '', total: 4118, shown: 50, scope: '', type: 'All' }),
    'Showing 50 of 4,118 facilities',
  );
  assert.equal(
    statusText({ query: '', total: 1, shown: 1, scope: 'Caloocan City', type: 'Private' }),
    'Showing all 1 private facility in Caloocan City',
  );
  assert.equal(
    statusText({ query: 'abc', total: 0, shown: 0, scope: '', type: 'All' }),
    'No facilities match “abc”',
  );
});
