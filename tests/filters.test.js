import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildDataset } from '../public/js/data.js';
import { todayInManila } from '../public/js/format.js';
import {
  clearLocation,
  countActiveFilters,
  countClinics,
  createDefaultFilters,
  describeScope,
  filterEntries,
  findArea,
  getFilterOptions,
  getSelectionLabels,
  hasLocationFilter,
  optionText,
  reconcileFilters,
  resetFilters,
  searchPlaceholder,
  selectArea,
  selectMunicipality,
  selectRegion,
  setIncludeExpired,
  setType,
  suggestBarangayExamples,
} from '../public/js/filters.js';
import { searchClinics } from '../public/js/search.js';
import { MAX_QUERY_LENGTH, applyUrl, buildSearch, getSlugIndex, parseUrlState, slugify } from '../public/js/url.js';

const NCR = 'NATIONAL CAPITAL REGION & RIZAL';
const REGION_III = 'REGION III';

let nextId = 0;
function clinic(overrides) {
  nextId += 1;
  return {
    id: `c${nextId}`,
    name: `CLINIC ${nextId}`,
    region: NCR,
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

const fixture = buildDataset({
  meta: { source: 'https://example.org', updated_as_of: 'September 30, 2026', generated: '2026-12-01', count: 0 },
  clinics: [
    clinic({ name: 'ALPHA HEALTH CENTER', barangay: '176' }),
    clinic({ name: 'BRAVO HEALTH CENTER', barangay: '176', type: 'Private' }),
    clinic({ name: 'CHARLIE HEALTH CENTER', barangay: '175' }),
    clinic({ name: 'EXPIRED PRIVATE CLINIC', type: 'Private', expires: '2026-09-30' }),
    clinic({ name: 'MANILA ONE', area: 'CITY OF MANILA', municipality: 'TONDO, MANILA' }),
    clinic({ name: 'MANILA TWO', area: 'CITY OF MANILA', municipality: 'STA. ANA, MANILA', type: 'Private' }),
    clinic({ name: 'RIZAL ONE', area: 'PROVINCE OF RIZAL', municipality: 'ANTIPOLO CITY' }),
    clinic({ name: 'RIZAL TWO', area: 'PROVINCE OF RIZAL', municipality: 'CAINTA' }),
    clinic({ name: 'BULACAN ONE', region: REGION_III, area: 'BULACAN', municipality: 'MALOLOS CITY' }),
    clinic({ name: 'BULACAN TWO', region: REGION_III, area: 'BULACAN', municipality: 'MEYCAUAYAN CITY', type: 'Private' }),
    clinic({ name: 'ZAMBALES ONE', region: REGION_III, area: 'ZAMBALES', municipality: 'BOTOLAN' }),
  ],
});
const { tree, entries } = fixture;
const TODAY = '2026-12-01';
const names = (list) => list.map((entry) => entry.clinic.name);

// ------------------------------------------------------------ cascading changes

test('picking an area fills in its parent region', () => {
  const next = selectArea(tree, createDefaultFilters(), 'BULACAN');
  assert.equal(next.area, 'BULACAN');
  assert.equal(next.region, REGION_III);
});

test('picking an area resets the municipality', () => {
  const start = { ...createDefaultFilters(), region: NCR, area: 'CITY OF MANILA', municipality: 'TONDO, MANILA' };
  const next = selectArea(tree, start, 'PROVINCE OF RIZAL');
  assert.equal(next.area, 'PROVINCE OF RIZAL');
  assert.equal(next.municipality, '');
});

test('picking an area in another region switches the region too', () => {
  const start = { ...createDefaultFilters(), region: NCR, area: 'CALOOCAN CITY' };
  assert.equal(selectArea(tree, start, 'ZAMBALES').region, REGION_III);
});

test('changing the region resets the area and municipality', () => {
  const start = { ...createDefaultFilters(), region: NCR, area: 'CITY OF MANILA', municipality: 'TONDO, MANILA' };
  const next = selectRegion(tree, start, REGION_III);
  assert.deepEqual([next.region, next.area, next.municipality], [REGION_III, '', '']);
});

test('clearing the area keeps the region', () => {
  const start = { ...createDefaultFilters(), region: NCR, area: 'CITY OF MANILA', municipality: 'TONDO, MANILA' };
  const next = selectArea(tree, start, '');
  assert.deepEqual([next.region, next.area, next.municipality], [NCR, '', '']);
});

test('only a municipality of the selected area can be chosen', () => {
  const manila = selectArea(tree, createDefaultFilters(), 'CITY OF MANILA');
  assert.equal(selectMunicipality(tree, manila, 'TONDO, MANILA').municipality, 'TONDO, MANILA');
  assert.equal(selectMunicipality(tree, manila, 'CAINTA'), manila);
  assert.equal(selectMunicipality(tree, createDefaultFilters(), 'TONDO, MANILA').municipality, '');
});

test('changes that do nothing return the same object', () => {
  const filters = selectArea(tree, createDefaultFilters(), 'CALOOCAN CITY');
  assert.equal(selectArea(tree, filters, 'CALOOCAN CITY'), filters);
  assert.equal(selectArea(tree, filters, 'NOT A REAL PLACE'), filters);
  assert.equal(selectRegion(tree, filters, NCR), filters); // same region: keep the area
  assert.equal(selectRegion(tree, filters, 'NOT A REGION'), filters);
  assert.equal(selectMunicipality(tree, filters, ''), filters);
  assert.equal(setType(filters, 'All'), filters);
  assert.equal(setType(filters, 'Nonsense'), filters);
  assert.equal(setIncludeExpired(filters, false), filters);

  const defaults = createDefaultFilters();
  assert.equal(selectArea(tree, defaults, ''), defaults);
  assert.equal(clearLocation(defaults), defaults);
  assert.equal(resetFilters(defaults), defaults);
});

test('changes that do something return a new object and leave the old one untouched', () => {
  const defaults = createDefaultFilters();
  const next = setType(defaults, 'Private');
  assert.notEqual(next, defaults);
  assert.equal(defaults.type, 'All');
  assert.deepEqual(resetFilters(next), defaults);
});

test('"Search all areas" clears the location but keeps type and expiry', () => {
  const start = { ...selectArea(tree, createDefaultFilters(), 'CALOOCAN CITY'), type: 'Private', includeExpired: true };
  const next = clearLocation(start);
  assert.deepEqual(next, { region: '', area: '', municipality: '', type: 'Private', includeExpired: true });
});

test('countActiveFilters counts an area and its auto-filled region once', () => {
  const filters = createDefaultFilters();
  assert.equal(countActiveFilters(filters), 0);
  const withArea = selectArea(tree, filters, 'CITY OF MANILA');
  assert.equal(countActiveFilters(withArea), 1);
  const full = { ...selectMunicipality(tree, withArea, 'TONDO, MANILA'), type: 'Private', includeExpired: true };
  assert.equal(countActiveFilters(full), 4);
  assert.equal(countActiveFilters(selectRegion(tree, filters, NCR)), 1);
  assert.equal(hasLocationFilter(withArea), true);
  assert.equal(hasLocationFilter({ ...filters, type: 'Private' }), false);
});

// ------------------------------------------------------------ municipality dropdown

test('the municipality dropdown is hidden for an area with one municipality', () => {
  const filters = selectArea(tree, createDefaultFilters(), 'CALOOCAN CITY');
  const options = getFilterOptions(tree, countClinics(entries, filters, TODAY), filters);
  assert.equal(options.showMunicipality, false);
  assert.deepEqual(options.municipalities, []);
});

test('the municipality dropdown shows for areas with several towns or districts', () => {
  for (const area of ['CITY OF MANILA', 'PROVINCE OF RIZAL', 'BULACAN']) {
    const filters = selectArea(tree, createDefaultFilters(), area);
    const options = getFilterOptions(tree, countClinics(entries, filters, TODAY), filters);
    assert.equal(options.showMunicipality, true, area);
    assert.equal(options.municipalities.length, 2, area);
  }
});

test('there is no municipality dropdown until an area is chosen', () => {
  const filters = createDefaultFilters();
  assert.equal(getFilterOptions(tree, countClinics(entries, filters, TODAY), filters).showMunicipality, false);
});

// ------------------------------------------------------------ filtering and Manila time

test('filters by region, area, municipality and type', () => {
  const all = { ...createDefaultFilters(), includeExpired: true };
  assert.equal(filterEntries(entries, { ...all, region: REGION_III }, TODAY).length, 3);
  assert.equal(filterEntries(entries, { ...all, region: NCR, area: 'CITY OF MANILA' }, TODAY).length, 2);
  assert.deepEqual(
    names(filterEntries(entries, { ...all, area: 'CITY OF MANILA', municipality: 'TONDO, MANILA' }, TODAY)),
    ['MANILA ONE'],
  );
  assert.deepEqual(
    names(filterEntries(entries, { ...all, area: 'BULACAN', type: 'Private' }, TODAY)),
    ['BULACAN TWO'],
  );
});

test('expired clinics are hidden unless includeExpired is on', () => {
  const caloocan = selectArea(tree, createDefaultFilters(), 'CALOOCAN CITY');
  assert.ok(!names(filterEntries(entries, caloocan, TODAY)).includes('EXPIRED PRIVATE CLINIC'));
  assert.ok(names(filterEntries(entries, { ...caloocan, includeExpired: true }, TODAY)).includes('EXPIRED PRIVATE CLINIC'));
});

test('expiry is judged on the Manila date: a clinic ending Dec 31 stays listed through Dec 31', () => {
  const ending = buildDataset({ clinics: [clinic({ name: 'ENDS DEC 31', expires: '2026-12-31' })] }).entries;
  const filters = createDefaultFilters();

  // 15:59 UTC on Dec 31 is 23:59 in Manila: still Dec 31, so still accredited.
  const lastMinute = todayInManila(new Date('2026-12-31T15:59:00Z'));
  assert.equal(lastMinute, '2026-12-31');
  assert.equal(filterEntries(ending, filters, lastMinute).length, 1);

  // 16:00 UTC is midnight in Manila: Jan 1, so the accreditation has ended.
  const midnight = todayInManila(new Date('2026-12-31T16:00:00Z'));
  assert.equal(midnight, '2027-01-01');
  assert.equal(filterEntries(ending, filters, midnight).length, 0);
  assert.equal(filterEntries(ending, { ...filters, includeExpired: true }, midnight).length, 1);
});

test('a clinic with no expiry date is never hidden as expired', () => {
  const unknown = buildDataset({ clinics: [clinic({ expires: null })] }).entries;
  assert.equal(filterEntries(unknown, createDefaultFilters(), '2099-01-01').length, 1);
});

test('filtering keeps order and works together with search', () => {
  const caloocan = selectArea(tree, createDefaultFilters(), 'CALOOCAN CITY');
  const filtered = filterEntries(entries, caloocan, TODAY);
  assert.deepEqual(names(filtered), ['ALPHA HEALTH CENTER', 'BRAVO HEALTH CENTER', 'CHARLIE HEALTH CENTER']);
  assert.deepEqual(names(searchClinics(filtered, 'bravo')), ['BRAVO HEALTH CENTER']);
  assert.equal(searchClinics(filtered, 'manila').length, 0);
});

// ------------------------------------------------------------ option counts

test('option labels show live counts, e.g. "Caloocan City (3)"', () => {
  const filters = createDefaultFilters();
  const options = getFilterOptions(tree, countClinics(entries, filters, TODAY), filters);
  const ncr = options.areaGroups.find((group) => group.label === 'NCR & Rizal');
  const caloocan = ncr.options.find((option) => option.value === 'CALOOCAN CITY');
  assert.equal(optionText(caloocan), 'Caloocan City (3)'); // the expired clinic is not counted
  assert.equal(optionText(options.regions.find((option) => option.value === REGION_III)), 'Central Luzon (Region III) (3)');
});

test('counts follow the type and expiry filters', () => {
  const privateOnly = { ...createDefaultFilters(), type: 'Private' };
  const options = getFilterOptions(tree, countClinics(entries, privateOnly, TODAY), privateOnly);
  const find = (area) => options.areaGroups.flatMap((group) => group.options).find((option) => option.value === area);
  assert.equal(find('CALOOCAN CITY').count, 1);
  assert.equal(find('PROVINCE OF RIZAL'), undefined); // no private clinics, so it is left out

  const withExpired = { ...privateOnly, includeExpired: true };
  const again = getFilterOptions(tree, countClinics(entries, withExpired, TODAY), withExpired);
  assert.equal(again.areaGroups.flatMap((group) => group.options).find((option) => option.value === 'CALOOCAN CITY').count, 2);
});

test('area options are limited to the selected region and grouped by region otherwise', () => {
  const none = createDefaultFilters();
  const everything = getFilterOptions(tree, countClinics(entries, none, TODAY), none);
  assert.deepEqual(everything.areaGroups.map((group) => group.label), ['Central Luzon (Region III)', 'NCR & Rizal']);

  const region = selectRegion(tree, none, REGION_III);
  const limited = getFilterOptions(tree, countClinics(entries, region, TODAY), region);
  assert.deepEqual(limited.areaGroups.map((group) => group.label), ['Central Luzon (Region III)']);
  assert.deepEqual(limited.areaGroups[0].options.map((option) => option.value), ['BULACAN', 'ZAMBALES']);
});

test('the selected option stays listed even when its count is zero', () => {
  const filters = { ...selectArea(tree, createDefaultFilters(), 'PROVINCE OF RIZAL'), type: 'Private' };
  const options = getFilterOptions(tree, countClinics(entries, filters, TODAY), filters);
  const rizal = options.areaGroups.flatMap((group) => group.options).find((option) => option.value === 'PROVINCE OF RIZAL');
  assert.equal(rizal.count, 0);
});

// ------------------------------------------------------------ labels, hints, reconcile

test('selection labels and scope text', () => {
  const filters = selectMunicipality(tree, selectArea(tree, createDefaultFilters(), 'CITY OF MANILA'), 'TONDO, MANILA');
  const labels = getSelectionLabels(tree, filters);
  assert.deepEqual(labels, { region: 'NCR & Rizal', area: 'City of Manila', municipality: 'Tondo' });
  assert.equal(describeScope(labels), 'Tondo, City of Manila');
  assert.equal(describeScope({ region: 'NCR & Rizal', area: '', municipality: '' }), 'NCR & Rizal');
  assert.equal(describeScope({ region: '', area: '', municipality: '' }), '');
});

test('barangay examples are the most common ones in the area', () => {
  assert.deepEqual(suggestBarangayExamples(entries, 'CALOOCAN CITY'), ['176', '175']);
  assert.deepEqual(suggestBarangayExamples(entries, 'CALOOCAN CITY', 1), ['176']);
  assert.deepEqual(suggestBarangayExamples(entries, 'ZAMBALES'), []);
});

test('the search placeholder names the area and shows examples when there are some', () => {
  assert.equal(searchPlaceholder('', [], 'Try “sta mesa”'), 'Try “sta mesa”');
  assert.equal(searchPlaceholder('Caloocan City', ['176', '175'], 'x'), 'Search clinic, barangay (e.g. 176, 175) or street in Caloocan City…');
  assert.equal(searchPlaceholder('Zambales', [], 'x'), 'Search clinic, barangay or street in Zambales…');
});

test('reconcileFilters repairs inconsistent filters', () => {
  const base = createDefaultFilters();
  // the area decides the region
  assert.equal(reconcileFilters(tree, { ...base, region: NCR, area: 'BULACAN' }).region, REGION_III);
  // unknown values are dropped
  assert.deepEqual(reconcileFilters(tree, { ...base, region: 'NOPE', area: 'NOPE', municipality: 'NOPE' }), base);
  // a municipality needs an area with several
  assert.equal(reconcileFilters(tree, { ...base, municipality: 'CAINTA' }).municipality, '');
  assert.equal(reconcileFilters(tree, { ...base, area: 'CALOOCAN CITY', municipality: 'CALOOCAN CITY' }).municipality, '');
  assert.equal(reconcileFilters(tree, { ...base, area: 'PROVINCE OF RIZAL', municipality: 'CAINTA' }).municipality, 'CAINTA');
  assert.equal(reconcileFilters(tree, { ...base, type: 'Nonsense' }).type, 'All');
});

// ------------------------------------------------------------ URL

test('slugify handles ampersands, accents and punctuation', () => {
  assert.equal(slugify('NATIONAL CAPITAL REGION & RIZAL'), 'national-capital-region-and-rizal');
  assert.equal(slugify('LAS PIÑAS CITY'), 'las-pinas-city');
  assert.equal(slugify('STA. ANA, MANILA'), 'sta-ana-manila');
  assert.equal(slugify("  Saint Pio's  "), 'saint-pios');
  assert.equal(slugify(''), '');
});

test('slug tables give colliding names distinct slugs', () => {
  const collide = buildDataset({
    clinics: [
      clinic({ region: 'R', area: 'A', municipality: 'TONDO, MANILA' }),
      clinic({ region: 'R', area: 'A', municipality: 'TONDO MANILA' }),
    ],
  }).tree;
  const table = getSlugIndex(collide).municipalities.get('A');
  assert.deepEqual([...table.bySlug.keys()], ['tondo-manila', 'tondo-manila-2']);
});

test('buildSearch leaves defaults out and drops the region when an area is set', () => {
  assert.equal(buildSearch('', createDefaultFilters(), tree), '');
  assert.equal(buildSearch('   ', createDefaultFilters(), tree), '');

  const caloocan = selectArea(tree, createDefaultFilters(), 'CALOOCAN CITY');
  assert.equal(buildSearch('', caloocan, tree), '?area=caloocan-city');

  const regionOnly = selectRegion(tree, createDefaultFilters(), REGION_III);
  assert.equal(buildSearch('', regionOnly, tree), '?region=region-iii');

  const full = { ...selectMunicipality(tree, selectArea(tree, createDefaultFilters(), 'CITY OF MANILA'), 'TONDO, MANILA'), type: 'Private', includeExpired: true };
  assert.equal(buildSearch('brgy 176', full, tree), '?q=brgy+176&area=city-of-manila&muni=tondo-manila&type=private&expired=1');
});

test('state survives a round trip through the URL', () => {
  const states = [
    { query: '', filters: createDefaultFilters() },
    { query: 'sta mesa', filters: createDefaultFilters() },
    { query: 'Piñas & co?', filters: { ...createDefaultFilters(), type: 'Government' } },
    { query: '', filters: selectRegion(tree, createDefaultFilters(), NCR) },
    { query: '176', filters: selectArea(tree, createDefaultFilters(), 'CALOOCAN CITY') },
    { query: 'x', filters: { ...selectMunicipality(tree, selectArea(tree, createDefaultFilters(), 'PROVINCE OF RIZAL'), 'CAINTA'), includeExpired: true } },
  ];
  for (const state of states) {
    const search = buildSearch(state.query, state.filters, tree);
    assert.deepEqual(parseUrlState(search, tree), state, search);
  }
});

test('parseUrlState ignores unknown params and invalid values', () => {
  const parsed = parseUrlState('?utm_source=x&area=atlantis&region=nowhere&muni=zzz&type=weird&expired=yes&foo=bar', tree);
  assert.deepEqual(parsed, { query: '', filters: createDefaultFilters() });
});

test('parseUrlState lets the area decide the region and ignores a stray municipality', () => {
  assert.equal(parseUrlState('?region=national-capital-region-and-rizal&area=bulacan', tree).filters.region, REGION_III);
  assert.equal(parseUrlState('?muni=cainta', tree).filters.municipality, '');
  assert.equal(parseUrlState('?area=caloocan-city&muni=caloocan-city', tree).filters.municipality, '');
  assert.equal(parseUrlState('?area=province-of-rizal&muni=cainta', tree).filters.municipality, 'CAINTA');
});

test('parseUrlState accepts any letter case and trims and caps the query', () => {
  assert.equal(parseUrlState('?AREA=Caloocan-City&TYPE=PRIVATE', tree).filters.area, '');
  assert.equal(parseUrlState('?area=Caloocan-City&type=PRIVATE', tree).filters.area, 'CALOOCAN CITY');
  assert.equal(parseUrlState('?area=Caloocan-City&type=PRIVATE', tree).filters.type, 'Private');
  assert.equal(parseUrlState('?q=%20%20hello%20%20', tree).query, 'hello');
  assert.equal(parseUrlState(`?q=${'a'.repeat(500)}`, tree).query.length, MAX_QUERY_LENGTH);
});

test('applyUrl pushes or replaces, and does nothing when the address is unchanged', () => {
  const calls = [];
  const fakeHistory = {
    pushState: (...args) => calls.push(['push', args[2]]),
    replaceState: (...args) => calls.push(['replace', args[2]]),
  };
  const location = { pathname: '/', search: '', hash: '' };

  assert.equal(applyUrl(fakeHistory, location, '?area=caloocan-city', 'push'), true);
  assert.equal(applyUrl(fakeHistory, location, '?q=176', 'replace'), true);
  assert.equal(applyUrl(fakeHistory, { ...location, search: '?q=176' }, '?q=176', 'replace'), false);
  assert.equal(applyUrl(fakeHistory, { ...location, search: '?q=176', hash: '#top' }, '', 'push'), true);
  assert.equal(applyUrl(fakeHistory, { ...location, search: '?' }, '', 'push'), false);
  assert.deepEqual(calls, [['push', '/?area=caloocan-city'], ['replace', '/?q=176'], ['push', '/#top']]);
});

// ------------------------------------------------------------ the real data

const realData = buildDataset(JSON.parse(readFileSync(new URL('../public/data/clinics.json', import.meta.url), 'utf8')));

test('real data: area names are unique, so an area can identify its own region', () => {
  const areas = realData.tree.flatMap((region) => region.areas.map((area) => area.key));
  assert.equal(areas.length, new Set(areas).size);
});

test('real data: every region, area and municipality round-trips through the URL', () => {
  let checked = 0;
  for (const region of realData.tree) {
    const regionOnly = selectRegion(realData.tree, createDefaultFilters(), region.key);
    assert.deepEqual(parseUrlState(buildSearch('', regionOnly, realData.tree), realData.tree).filters, regionOnly);
    for (const area of region.areas) {
      const withArea = selectArea(realData.tree, createDefaultFilters(), area.key);
      assert.deepEqual(parseUrlState(buildSearch('', withArea, realData.tree), realData.tree).filters, withArea, area.key);
      checked += 1;
      if (area.municipalities.length <= 1) continue;
      for (const municipality of area.municipalities) {
        const full = selectMunicipality(realData.tree, withArea, municipality.key);
        assert.deepEqual(parseUrlState(buildSearch('', full, realData.tree), realData.tree).filters, full, `${area.key} / ${municipality.key}`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 119);
});

test('real data: slugs are unique at every level', () => {
  const index = getSlugIndex(realData.tree);
  assert.equal(index.regions.bySlug.size, realData.tree.length);
  assert.equal(index.areas.bySlug.size, 119);
  for (const table of index.municipalities.values()) assert.equal(table.bySlug.size, table.byKey.size);
});

test('real data: Caloocan and Quezon City hide the municipality list, Manila and Rizal show it', () => {
  const hidden = (area) => {
    const filters = selectArea(realData.tree, createDefaultFilters(), area);
    return !getFilterOptions(realData.tree, countClinics(realData.entries, filters, TODAY), filters).showMunicipality;
  };
  assert.equal(hidden('CALOOCAN CITY'), true);
  assert.equal(hidden('QUEZON CITY'), true);
  assert.equal(hidden('CITY OF MANILA'), false);
  assert.equal(hidden('PROVINCE OF RIZAL'), false);
  assert.equal(hidden('BULACAN'), false);
});

test('real data: option counts agree with the filtered lists', () => {
  const filters = createDefaultFilters();
  const counts = countClinics(realData.entries, filters, TODAY);
  for (const area of ['CALOOCAN CITY', 'CITY OF MANILA', 'BULACAN']) {
    assert.equal(counts.areas.get(area), filterEntries(realData.entries, selectArea(realData.tree, filters, area), TODAY).length, area);
  }
  const total = [...counts.regions.values()].reduce((sum, count) => sum + count, 0);
  assert.equal(total, filterEntries(realData.entries, filters, TODAY).length);
  assert.ok(findArea(realData.tree, 'CALOOCAN CITY'));
});

test('real data: searching inside Caloocan finds barangay 176 clinics and nothing from elsewhere', () => {
  const caloocan = selectArea(realData.tree, createDefaultFilters(), 'CALOOCAN CITY');
  const inArea = filterEntries(realData.entries, caloocan, TODAY);
  const found = searchClinics(inArea, '176');
  assert.ok(found.length > 0);
  assert.ok(found.every((entry) => entry.clinic.area === 'CALOOCAN CITY'));
  assert.deepEqual(suggestBarangayExamples(realData.entries, 'CALOOCAN CITY').length, 2);
});
