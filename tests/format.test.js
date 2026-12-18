import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMapsQuery,
  buildMapsUrl,
  formatDate,
  formatPhoneDisplay,
  formatUpdatedShort,
  formatMunicipality,
  getExpiryStatus,
  isDialable,
  titleCase,
  todayInManila,
} from '../public/js/format.js';
import { regionLabel } from '../public/js/labels.js';
import { buildDataset } from '../public/js/data.js';

test('titleCase keeps acronyms, roman numerals and initials', () => {
  assert.equal(titleCase('BOTOLAN RURAL HEALTH UNIT I'), 'Botolan Rural Health Unit I');
  assert.equal(titleCase('STA. CRUZ RURAL HEALTH UNIT II AND BIRTHING CLINIC'), 'Sta. Cruz Rural Health Unit II and Birthing Clinic');
  assert.equal(titleCase('SAINT PIO\'S MEDICAL CENTER, INC.'), "Saint Pio's Medical Center, INC.");
  assert.equal(titleCase('M.B. LIFE-LINE MEDICAL CENTER'), 'M.B. Life-Line Medical Center');
  assert.equal(titleCase('OB-GYN AND PEDIA CLINIC OPC'), 'OB-GYN and Pedia Clinic OPC');
  assert.equal(titleCase('BGC NHA DOH CHO RHU BHS'), 'BGC NHA DOH CHO RHU BHS');
});

test('titleCase handles parentheses, initials, ordinals and floors', () => {
  assert.equal(
    titleCase('DR. FLORENTINO C. DOBLE MEMORIAL HOSPITAL (FORMERLY KAINOMAYAN PRIMARY HOSPITAL)'),
    'Dr. Florentino C. Doble Memorial Hospital (Formerly Kainomayan Primary Hospital)',
  );
  assert.equal(titleCase('2ND FLOOR, 3F BLDG, 178 B HEALTH CENTER'), '2nd Floor, 3F Bldg, 178 B Health Center');
  assert.equal(titleCase('LAS PIÑAS CITY'), 'Las Piñas City');
  assert.equal(titleCase('OSPITAL NG STA. CRUZ'), 'Ospital ng Sta. Cruz');
  assert.equal(titleCase(''), '');
  assert.equal(titleCase(null), '');
});

test('formatMunicipality strips a trailing ", MANILA"', () => {
  assert.equal(formatMunicipality('TONDO, MANILA'), 'Tondo');
  assert.equal(formatMunicipality('STA. ANA, MANILA'), 'Sta. Ana');
  assert.equal(formatMunicipality('SAN ANDRES BUKID'), 'San Andres Bukid');
  assert.equal(formatMunicipality('CALOOCAN CITY'), 'Caloocan City');
});

test('todayInManila uses Manila time (UTC+8), not the visitor\'s time zone', () => {
  assert.equal(todayInManila(new Date('2026-12-31T15:59:00Z')), '2026-12-31');
  assert.equal(todayInManila(new Date('2026-12-31T16:00:00Z')), '2027-01-01');
});

test('getExpiryStatus treats the expiry date itself as still active', () => {
  assert.equal(getExpiryStatus('2026-12-31', '2026-12-31'), 'active');
  assert.equal(getExpiryStatus('2026-12-31', '2027-01-01'), 'expired');
  assert.equal(getExpiryStatus('2028-12-31', '2026-12-01'), 'active');
  assert.equal(getExpiryStatus(null, '2026-12-01'), 'unknown');
  assert.equal(getExpiryStatus('12/31/2026', '2026-12-01'), 'unknown');
});

test('formatDate prints a short date without time-zone drift', () => {
  assert.equal(formatDate('2026-12-31'), 'Dec 31, 2026');
  assert.equal(formatDate('2028-01-01'), 'Jan 1, 2028');
  assert.equal(formatDate('nonsense'), 'nonsense');
});

test('buildMapsUrl encodes name, street, municipality and Philippines', () => {
  const clinic = { name: 'URDUJA HEALTH CENTER', street: 'MAGAT SALAMAT ST., BRGY. 172', municipality: 'CALOOCAN CITY', area: 'CALOOCAN CITY' };
  assert.equal(buildMapsQuery(clinic), 'URDUJA HEALTH CENTER, MAGAT SALAMAT ST., BRGY. 172, CALOOCAN CITY, Philippines');
  const url = new URL(buildMapsUrl(clinic));
  assert.equal(url.origin + url.pathname, 'https://www.google.com/maps/search/');
  assert.equal(url.searchParams.get('api'), '1');
  assert.equal(url.searchParams.get('query'), buildMapsQuery(clinic));
});

test('buildMapsQuery adds the province when it disambiguates, and skips an empty street', () => {
  assert.equal(
    buildMapsQuery({ name: 'PILAR RURAL HEALTH UNIT', street: '', municipality: 'PILAR', area: 'BOHOL' }),
    'PILAR RURAL HEALTH UNIT, PILAR, BOHOL, Philippines',
  );
});

test('isDialable accepts only plausible tel values', () => {
  assert.equal(isDialable('+639190772891'), true);
  assert.equal(isDialable(null), false);
  assert.equal(isDialable('javascript:alert(1)'), false);
  assert.equal(isDialable(''), false);
});

test('regionLabel gives friendly names and falls back to the raw text', () => {
  assert.equal(regionLabel('NATIONAL CAPITAL REGION & RIZAL'), 'NCR & Rizal');
  assert.equal(regionLabel('REGION IV-A'), 'CALABARZON (Region IV-A)');
  assert.equal(regionLabel('BANGSAMORO AUTONOMOUS REGION OF MUSLIM MINDANAO'), 'BARMM');
  assert.equal(regionLabel('REGION XIV'), 'REGION XIV');
});

test('buildDataset sorts entries and builds a counted region > area > municipality tree', () => {
  const base = { barangay: '', street: '', phones: [], emails: [], type: 'Government', expires: '2026-12-31' };
  const dataset = buildDataset({
    meta: { source: 'https://example.org', updated_as_of: 'September 30, 2026', generated: '2026-12-01', count: 3 },
    clinics: [
      { ...base, id: 'b', name: 'B CLINIC', region: 'REGION III', area: 'ZAMBALES', municipality: 'BOTOLAN' },
      { ...base, id: 'a', name: 'A CLINIC', region: 'NATIONAL CAPITAL REGION & RIZAL', area: 'CITY OF MANILA', municipality: 'TONDO, MANILA' },
      { ...base, id: 'c', name: 'C CLINIC', region: 'REGION III', area: 'ZAMBALES', municipality: 'BOTOLAN' },
    ],
  });
  assert.deepEqual(dataset.entries.map((entry) => entry.clinic.id), ['a', 'b', 'c']);
  assert.deepEqual(dataset.tree.map((region) => [region.label, region.count]), [['Central Luzon (Region III)', 2], ['NCR & Rizal', 1]]);
  assert.equal(dataset.tree[0].areas[0].label, 'Zambales');
  assert.deepEqual(dataset.tree[0].areas[0].municipalities, [{ key: 'BOTOLAN', label: 'Botolan', count: 2 }]);
  assert.equal(dataset.tree[1].areas[0].municipalities[0].label, 'Tondo');
  assert.equal(dataset.dominantExpiry?.date, '2026-12-31');
  assert.throws(() => buildDataset({}), /clinics/);
});

test('formatUpdatedShort abbreviates the month and leaves other text alone', () => {
  assert.equal(formatUpdatedShort('September 30, 2026'), 'Sep 30, 2026');
  assert.equal(formatUpdatedShort('May 5, 2027'), 'May 5, 2027');
  assert.equal(formatUpdatedShort('  December 1 2026 '), 'Dec 1, 2026');
  assert.equal(formatUpdatedShort('Q3 2026'), 'Q3 2026');
  assert.equal(formatUpdatedShort(''), '');
  assert.equal(formatUpdatedShort(null), '');
});

test('formatPhoneDisplay formats mobiles and Metro Manila landlines, nothing else', () => {
  assert.equal(formatPhoneDisplay({ raw: '09173015433', tel: '+639173015433' }), '0917-301-5433');
  assert.equal(formatPhoneDisplay({ raw: '0917 301 5433', tel: '+639173015433' }), '0917-301-5433');
  assert.equal(formatPhoneDisplay({ raw: '+639189637892', tel: '+639189637892' }), '0918-963-7892');
  assert.equal(formatPhoneDisplay({ raw: '8527-8116', tel: '+63285278116' }), '(02) 8527-8116');
  assert.equal(formatPhoneDisplay({ raw: '8527-8116 loc 2072', tel: '+63285278116' }), '(02) 8527-8116 loc 2072');
  assert.equal(formatPhoneDisplay({ raw: '(02) 8288 8811 loc 2279', tel: '+63282888811' }), '(02) 8288-8811 loc 2279');
  assert.equal(formatPhoneDisplay({ raw: '02-5231907', tel: '+6325231907' }), '02-5231907'); // 7 digits after 02: left as printed
});

test('formatPhoneDisplay leaves provincial and unnormalized numbers as printed', () => {
  assert.equal(formatPhoneDisplay({ raw: '(038) 412-4758', tel: '+63384124758' }), '(038) 412-4758');
  assert.equal(formatPhoneDisplay({ raw: '8277 28626', tel: null }), '8277 28626');
  assert.equal(formatPhoneDisplay({ raw: '09190772891 ', tel: undefined }), '09190772891');
  assert.equal(formatPhoneDisplay({}), '');
});
