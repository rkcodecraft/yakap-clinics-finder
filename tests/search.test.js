import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSearchEntry,
  highlight,
  normalize,
  searchClinics,
  tokenize,
} from '../public/js/search.js';
import { escapeHtml } from '../public/js/format.js';

/**
 * @param {Partial<import('../public/js/data.js').Clinic>} overrides
 */
function makeClinic(overrides = {}) {
  return {
    id: 'x',
    name: 'SAMPLE HEALTH CENTER',
    region: 'NATIONAL CAPITAL REGION & RIZAL',
    area: 'CALOOCAN CITY',
    municipality: 'CALOOCAN CITY',
    barangay: '',
    street: '',
    phones: [],
    emails: [],
    type: 'Government',
    expires: '2028-12-31',
    ...overrides,
  };
}

/** Entries sorted by name, as data.js provides them. */
function makeEntries(clinics) {
  return clinics
    .map((clinic, index) => buildSearchEntry({ ...makeClinic(), id: `c${index}`, ...clinic }))
    .sort((a, b) => a.clinic.name.localeCompare(b.clinic.name));
}

const names = (entries) => entries.map((entry) => entry.clinic.name);

// ------------------------------------------------------------ accent folding

test('normalize folds accents and capitals', () => {
  assert.equal(normalize('LAS PIÑAS CITY'), 'las pinas city');
  assert.equal(normalize('Parañaque'), 'paranaque');
  assert.equal(normalize('Doña Aurora St'), 'dona aurora st');
});

test('normalize drops apostrophes and turns other punctuation into spaces', () => {
  assert.equal(normalize("SAINT PIO'S MEDICAL CENTER, INC."), 'saint pios medical center inc');
  assert.equal(normalize('LYING-IN CLINIC'), 'lying in clinic');
});

test('normalize handles empty and missing input', () => {
  assert.equal(normalize(''), '');
  assert.equal(normalize(null), '');
  assert.equal(normalize(undefined), '');
  assert.deepEqual(tokenize('  ,, '), []);
});

test('searching without accents finds accented names, and the reverse', () => {
  const entries = makeEntries([
    { name: 'LAS PIÑAS DOCTORS CLINIC', municipality: 'LAS PIÑAS CITY', area: 'LAS PIÑAS CITY' },
    { name: 'UNRELATED CLINIC' },
  ]);
  assert.deepEqual(names(searchClinics(entries, 'pinas')), ['LAS PIÑAS DOCTORS CLINIC']);
  assert.deepEqual(names(searchClinics(entries, 'piñas')), ['LAS PIÑAS DOCTORS CLINIC']);
});

// ------------------------------------------------------------ synonyms

test('brgy, bgy and brg all expand to barangay', () => {
  assert.equal(normalize('BRGY. 176'), 'barangay 176');
  assert.equal(normalize('bgy 171'), 'barangay 171');
  assert.equal(normalize('Brg 5'), 'barangay 5');
});

test('sta and sto expand to santa and santo', () => {
  assert.equal(normalize('STA. MESA'), 'santa mesa');
  assert.equal(normalize('Sto. Niño'), 'santo nino');
});

test('synonyms apply to whole words only', () => {
  assert.equal(normalize('Costa Station'), 'costa station');
  assert.equal(normalize('Stamford'), 'stamford');
});

test('abbreviations and full words find each other in both directions', () => {
  const entries = makeEntries([
    { name: 'SANTA MESA HEALTH CENTER', street: '12 MAGSAYSAY BLVD' },
    { name: 'STA. ANA HEALTH CENTER', street: 'BRGY. 176 SOME ST.' },
    { name: 'SAN JUAN CLINIC', street: 'SANTO NIÑO ST.' },
  ]);
  assert.deepEqual(names(searchClinics(entries, 'sta mesa')), ['SANTA MESA HEALTH CENTER']);
  assert.deepEqual(names(searchClinics(entries, 'santa ana')), ['STA. ANA HEALTH CENTER']);
  assert.deepEqual(names(searchClinics(entries, 'sto nino')), ['SAN JUAN CLINIC']);
  assert.deepEqual(names(searchClinics(entries, 'barangay 176')), ['STA. ANA HEALTH CENTER']);
  assert.deepEqual(names(searchClinics(entries, 'brgy 176')), ['STA. ANA HEALTH CENTER']);
});

// ------------------------------------------------------------ numeric boundaries

test('a numeric token matches whole numbers only: 176 does not match 1760', () => {
  const entries = makeEntries([
    { name: 'ALPHA CLINIC', street: 'BRGY. 176' },
    { name: 'BRAVO CLINIC', street: 'BRGY. 1760' },
    { name: 'CHARLIE CLINIC', street: 'BRGY. 17' },
    { name: 'DELTA CLINIC', street: 'BRGY. 176-A' },
  ]);
  assert.deepEqual(names(searchClinics(entries, '176')), ['ALPHA CLINIC', 'DELTA CLINIC']);
  assert.deepEqual(names(searchClinics(entries, 'brgy 176')), ['ALPHA CLINIC', 'DELTA CLINIC']);
  assert.deepEqual(names(searchClinics(entries, '17')), ['CHARLIE CLINIC']);
});

test('a numeric prefix of a longer number is not treated as a name-prefix match', () => {
  const entries = makeEntries([
    { name: '1760 CLINIC', street: 'BRGY. 176' },
    { name: '176 CLINIC', street: 'ELSEWHERE' },
  ]);
  assert.deepEqual(names(searchClinics(entries, '176')), ['176 CLINIC', '1760 CLINIC']);
});

// ------------------------------------------------------------ matching and ranking

test('every word must match (AND)', () => {
  const entries = makeEntries([
    { name: 'CALOOCAN CITY CLINIC' },
    { name: 'MANILA CLINIC', municipality: 'TONDO, MANILA', area: 'CITY OF MANILA' },
  ]);
  assert.equal(searchClinics(entries, 'caloocan clinic').length, 1);
  assert.equal(searchClinics(entries, 'caloocan zzz').length, 0);
});

test('words match inside longer words', () => {
  const entries = makeEntries([{ name: 'CALOOCAN CITY CLINIC' }]);
  assert.equal(searchClinics(entries, 'calo').length, 1);
});

test('ranks name-prefix first, then name-contains, then other fields', () => {
  const entries = makeEntries([
    { name: 'ZETA HEALTH CENTER', municipality: 'CALOOCAN CITY' },
    { name: 'NORTH CALOOCAN HEALTH CENTER', municipality: 'QUEZON CITY', area: 'QUEZON CITY' },
    { name: 'CALOOCAN CITY MEDICAL CENTER', municipality: 'QUEZON CITY', area: 'QUEZON CITY' },
    { name: 'AAA DIAGNOSTIC', street: 'CALOOCAN ROAD', municipality: 'PASIG CITY', area: 'PASIG CITY' },
  ]);
  assert.deepEqual(names(searchClinics(entries, 'caloocan')), [
    'CALOOCAN CITY MEDICAL CENTER', // name starts with the query
    'NORTH CALOOCAN HEALTH CENTER', // name contains it
    'AAA DIAGNOSTIC', // street only
    'ZETA HEALTH CENTER', // municipality only
  ]);
});

test('within a rank, entries keep their alphabetical input order', () => {
  const entries = makeEntries([
    { name: 'CALOOCAN B CLINIC' },
    { name: 'CALOOCAN A CLINIC' },
    { name: 'CALOOCAN C CLINIC' },
  ]);
  assert.deepEqual(names(searchClinics(entries, 'caloocan')), [
    'CALOOCAN A CLINIC',
    'CALOOCAN B CLINIC',
    'CALOOCAN C CLINIC',
  ]);
});

test('a multi-word query that starts the name counts as a name-prefix match', () => {
  const entries = makeEntries([
    { name: 'AAA CLINIC', street: 'CALOOCAN CITY HALL' },
    { name: 'CALOOCAN CITY CLINIC' },
  ]);
  assert.deepEqual(names(searchClinics(entries, 'caloocan city')), [
    'CALOOCAN CITY CLINIC',
    'AAA CLINIC',
  ]);
});

test('an empty query returns every entry in the original order', () => {
  const entries = makeEntries([{ name: 'B CLINIC' }, { name: 'A CLINIC' }]);
  assert.deepEqual(names(searchClinics(entries, '')), ['A CLINIC', 'B CLINIC']);
  assert.deepEqual(names(searchClinics(entries, '   ')), ['A CLINIC', 'B CLINIC']);
});

// ------------------------------------------------------------ highlighting and XSS

test('highlight wraps matches in <mark> and keeps the original text', () => {
  assert.equal(highlight('LAS PIÑAS CITY', ['pinas']), 'LAS <mark>PIÑAS</mark> CITY');
  assert.equal(highlight('Caloocan City Clinic', ['calo', 'clinic']), '<mark>Calo</mark>ocan City <mark>Clinic</mark>');
});

test('highlight marks abbreviations when searching the full word', () => {
  assert.equal(highlight('BRGY. 176', ['barangay', '176']), '<mark>BRGY</mark>. <mark>176</mark>');
  assert.equal(highlight('STA. MESA', ['santa', 'mesa']), '<mark>STA</mark>. <mark>MESA</mark>');
});

test('highlight respects numeric word boundaries', () => {
  assert.equal(highlight('BLK 1760 176', ['176']), 'BLK 1760 <mark>176</mark>');
});

test('highlight returns escaped text when there is nothing to mark', () => {
  assert.equal(highlight('A&B <b>', []), 'A&amp;B &lt;b&gt;');
  assert.equal(highlight('Plain text', ['zzz']), 'Plain text');
  assert.equal(highlight('', ['a']), '');
});

test('highlight escapes HTML in clinic text so it cannot inject markup', () => {
  const html = highlight('<script>alert(1)</script> Clinic', ['script']);
  assert.equal(html, '&lt;<mark>script</mark>&gt;alert(1)&lt;/<mark>script</mark>&gt; Clinic');
  assert.ok(!html.includes('<script'));
});

test('highlight escapes quotes so attribute values cannot be broken out of', () => {
  const html = highlight('" onmouseover="alert(1)" x=\'y\'', ['alert']);
  assert.ok(!html.includes('"'));
  assert.ok(!html.includes("'"));
  assert.ok(html.includes('&quot;'));
  assert.ok(html.includes('<mark>alert</mark>'));
});

test('highlight does not break on regex special characters in tokens', () => {
  assert.doesNotThrow(() => highlight('A (B) [C] * + ? ^ $', ['(', '[c', '.*', '+']));
});

test('escapeHtml escapes the five dangerous characters', () => {
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
});
