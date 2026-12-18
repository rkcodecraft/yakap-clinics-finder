import { test } from 'node:test';
import assert from 'node:assert/strict';

import { renderClinicCard } from '../public/js/card.js';
import { buildSearchEntry } from '../public/js/search.js';

const TODAY = '2026-12-01';

function render(overrides = {}, tokens = [], standardExpiryDate = '') {
  const clinic = {
    id: 'abc123',
    name: 'URDUJA HEALTH CENTER',
    region: 'NATIONAL CAPITAL REGION & RIZAL',
    area: 'CALOOCAN CITY',
    municipality: 'CALOOCAN CITY',
    barangay: '172',
    street: 'MAGAT SALAMAT ST., URDUJA VILLAGE, BRGY. 172',
    phones: [{ raw: '09468453993', tel: '+639468453993' }],
    emails: ['urdujahealthcenter@gmail.com'],
    type: 'Government',
    expires: '2028-12-31',
    ...overrides,
  };
  return renderClinicCard(buildSearchEntry(clinic), tokens, TODAY, standardExpiryDate);
}

test('a clinic with no email shows no email row and no email label at all', () => {
  const html = render({ emails: [] });
  assert.ok(!html.includes('clinic__email'));
  assert.ok(!html.toLowerCase().includes('email'));
  assert.ok(!html.includes('mailto:'));
  assert.ok(!html.includes('<details'));
});

test('a clinic with an email shows it as a clickable mailto link, directly', () => {
  const html = render();
  assert.ok(html.includes('<a href="mailto:urdujahealthcenter@gmail.com">urdujahealthcenter@gmail.com</a>'));
  assert.ok(!html.includes('<details'));
});

test('several emails each get their own link', () => {
  const html = render({ emails: ['a@x.com', 'b@y.ph'] });
  assert.ok(html.includes('href="mailto:a@x.com"'));
  assert.ok(html.includes('href="mailto:b@y.ph"'));
});

test('a dialable phone becomes a green Call button with a formatted number and an icon', () => {
  const html = render();
  assert.ok(html.includes('class="btn btn--call" href="tel:+639468453993"'));
  assert.ok(html.includes('Call 0946-845-3993'));
  assert.ok(html.includes('<svg'));
  assert.ok(html.includes('aria-label="Call 0946-845-3993 for Urduja Health Center"'));
});

test('a phone that could not be normalized is plain text, never a tel: link', () => {
  const html = render({ phones: [{ raw: '8783-54-261', tel: null }] });
  assert.ok(!html.includes('tel:'));
  assert.ok(!html.includes('btn--call'));
  assert.ok(html.includes('8783-54-261'));
});

test('a clinic with no phone says so', () => {
  assert.ok(render({ phones: [] }).includes('No phone listed'));
});

test('type pills use the right class and text', () => {
  assert.ok(render({ type: 'Government' }).includes('class="badge badge--government">Government</span>'));
  assert.ok(render({ type: 'Private' }).includes('class="badge badge--private">Private</span>'));
  assert.ok(!render({ type: null }).includes('badge'));
});

test('the Google Maps link opens safely in a new tab and has an icon', () => {
  const html = render();
  assert.ok(html.includes('target="_blank" rel="noopener noreferrer"'));
  assert.ok(html.includes('https://www.google.com/maps/search/?api=1&amp;query='));
  assert.ok(html.includes('View on Google Maps'));
});

test('expired and active accreditation read differently, and standard active dates are hidden when announced', () => {
  assert.ok(render({ expires: '2028-12-31' }, [], '2026-12-31').includes('Accredited through Dec 31, 2028'));
  assert.ok(!render({ expires: '2026-12-31' }, [], '2026-12-31').includes('clinic__expiry'));
  assert.ok(render({ expires: '2026-12-31' }).includes('Accredited through Dec 31, 2026'));
  const expired = render({ expires: '2026-09-30' }, [], '2026-12-31');
  assert.ok(expired.includes('Accreditation ended Sep 30, 2026'));
  assert.ok(expired.includes('clinic__expiry--ended'));
  assert.ok(!render({ expires: null }).includes('clinic__expiry'));
});

test('clinic text is escaped, so data cannot inject markup', () => {
  const html = render({
    name: '<img src=x onerror=alert(1)> CLINIC',
    street: '"><script>alert(1)</script>',
    emails: ['"><b>x</b>@evil.com'],
    phones: [{ raw: '<b>1</b>', tel: null }],
  });
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<b>'));
});

test('search matches are highlighted inside the card', () => {
  assert.ok(render({}, ['urduja']).includes('<mark>Urduja</mark>'));
});
