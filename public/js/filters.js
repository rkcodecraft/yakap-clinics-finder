// @ts-check
import { UNKNOWN_KEY } from './data.js';
import { formatCount, getExpiryStatus } from './format.js';

/** @typedef {import('./data.js').RegionNode} RegionNode */
/** @typedef {import('./data.js').AreaNode} AreaNode */
/** @typedef {import('./search.js').SearchEntry} SearchEntry */
/** @typedef {'All' | 'Government' | 'Private'} TypeFilter */

/**
 * @typedef {object} Filters
 * @property {string} region Region key, or '' for any region.
 * @property {string} area Area (city or province) key, or '' for any area.
 * @property {string} municipality Municipality key. Only meaningful when `area` has several.
 * @property {TypeFilter} type
 * @property {boolean} includeExpired False hides clinics whose accreditation has ended.
 */

/**
 * @typedef {object} FilterOption
 * @property {string} value Raw key from the data.
 * @property {string} label Display label without the count.
 * @property {number} count
 */

/**
 * @typedef {object} OptionGroup
 * @property {string} label Region label.
 * @property {FilterOption[]} options
 */

/**
 * @typedef {object} FilterOptions
 * @property {FilterOption[]} regions
 * @property {OptionGroup[]} areaGroups Areas grouped by region.
 * @property {FilterOption[]} municipalities
 * @property {boolean} showMunicipality
 */

/**
 * @typedef {object} LocationCounts
 * @property {Map<string, number>} regions Keyed by region.
 * @property {Map<string, number>} areas Keyed by area.
 * @property {Map<string, number>} municipalities Keyed by municipalityCountKey().
 */

/**
 * @typedef {object} SelectionLabels
 * @property {string} region
 * @property {string} area
 * @property {string} municipality
 */

export const TYPE_FILTERS = /** @type {const} */ (['All', 'Government', 'Private']);
const TYPE_SET = new Set(TYPE_FILTERS);

const MAX_EXAMPLE_LENGTH = 20;

// ---------------------------------------------------------------- basics

/** @returns {Filters} */
export function createDefaultFilters() {
  return { region: '', area: '', municipality: '', type: 'All', includeExpired: false };
}

/**
 * Clinics with a missing location share one stand-in key, matching data.js.
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function locationKey(value) {
  return value || UNKNOWN_KEY;
}

/**
 * @param {string} area
 * @param {string} municipality
 * @returns {string}
 */
export function municipalityCountKey(area, municipality) {
  return `${area}\u0000${municipality}`;
}

/**
 * @param {readonly RegionNode[]} tree
 * @param {string} areaKey
 * @returns {{ region: RegionNode, area: AreaNode } | null}
 */
export function findArea(tree, areaKey) {
  for (const region of tree) {
    const area = region.areas.find((node) => node.key === areaKey);
    if (area) return { region, area };
  }
  return null;
}

/**
 * How many filters the visitor has applied. A region that was auto-filled from an area
 * counts once together with it, not twice.
 * @param {Filters} filters
 * @returns {number}
 */
export function countActiveFilters(filters) {
  let count = 0;
  if (filters.area || filters.region) count += 1;
  if (filters.municipality) count += 1;
  if (filters.type !== 'All') count += 1;
  if (filters.includeExpired) count += 1;
  return count;
}

/**
 * @param {Filters} filters
 * @returns {boolean}
 */
export function hasLocationFilter(filters) {
  return Boolean(filters.region || filters.area || filters.municipality);
}

// ---------------------------------------------------------------- changing filters
// Each function returns the SAME object when nothing changes, so callers can skip
// re-rendering and avoid adding empty browser-history entries.

/**
 * Changing the region resets the area and municipality.
 * @param {readonly RegionNode[]} tree
 * @param {Filters} filters
 * @param {string} region '' for any region.
 * @returns {Filters}
 */
export function selectRegion(tree, filters, region) {
  if (region === filters.region) return filters;
  if (region !== '' && !tree.some((node) => node.key === region)) return filters;
  return { ...filters, region, area: '', municipality: '' };
}

/**
 * Picking an area fills in its region and resets the municipality. Clearing the area
 * keeps the region.
 * @param {readonly RegionNode[]} tree
 * @param {Filters} filters
 * @param {string} area '' for any area.
 * @returns {Filters}
 */
export function selectArea(tree, filters, area) {
  if (area === '') {
    return filters.area === '' && filters.municipality === ''
      ? filters
      : { ...filters, area: '', municipality: '' };
  }
  const hit = findArea(tree, area);
  if (!hit) return filters;
  if (area === filters.area && hit.region.key === filters.region) return filters;
  if (area === filters.area) return { ...filters, region: hit.region.key };
  return { ...filters, region: hit.region.key, area, municipality: '' };
}

/**
 * @param {readonly RegionNode[]} tree
 * @param {Filters} filters
 * @param {string} municipality '' for any municipality.
 * @returns {Filters}
 */
export function selectMunicipality(tree, filters, municipality) {
  if (municipality === filters.municipality) return filters;
  if (municipality === '') return { ...filters, municipality: '' };
  const hit = filters.area ? findArea(tree, filters.area) : null;
  if (!hit || !hit.area.municipalities.some((node) => node.key === municipality)) return filters;
  return { ...filters, municipality };
}

/**
 * @param {Filters} filters
 * @param {string} type
 * @returns {Filters}
 */
export function setType(filters, type) {
  if (type === filters.type || !TYPE_SET.has(/** @type {TypeFilter} */ (type))) return filters;
  return { ...filters, type: /** @type {TypeFilter} */ (type) };
}

/**
 * @param {Filters} filters
 * @param {boolean} includeExpired
 * @returns {Filters}
 */
export function setIncludeExpired(filters, includeExpired) {
  return filters.includeExpired === includeExpired ? filters : { ...filters, includeExpired };
}

/**
 * Drop the region, area and municipality but keep type and expiry ("Search all areas").
 * @param {Filters} filters
 * @returns {Filters}
 */
export function clearLocation(filters) {
  return hasLocationFilter(filters)
    ? { ...filters, region: '', area: '', municipality: '' }
    : filters;
}

/**
 * @param {Filters} filters
 * @returns {Filters}
 */
export function resetFilters(filters) {
  return countActiveFilters(filters) === 0 ? filters : createDefaultFilters();
}

/**
 * Make a possibly inconsistent set of filters (from a hand-edited URL, say) valid:
 * unknown values are dropped, the area decides the region, and a municipality is kept
 * only when its area has several.
 * @param {readonly RegionNode[]} tree
 * @param {Partial<Filters>} filters
 * @returns {Filters}
 */
export function reconcileFilters(tree, filters) {
  const next = createDefaultFilters();
  const hit = filters.area ? findArea(tree, filters.area) : null;

  if (hit) {
    next.area = hit.area.key;
    next.region = hit.region.key;
    const municipalityIsValid =
      hit.area.municipalities.length > 1 &&
      hit.area.municipalities.some((node) => node.key === filters.municipality);
    if (municipalityIsValid) next.municipality = filters.municipality ?? '';
  } else if (filters.region && tree.some((node) => node.key === filters.region)) {
    next.region = filters.region;
  }

  if (filters.type && TYPE_SET.has(filters.type)) next.type = filters.type;
  next.includeExpired = filters.includeExpired === true;
  return next;
}

// ---------------------------------------------------------------- applying filters

/**
 * Keep the clinics that pass every filter. "Today" is the Manila date, so a clinic
 * whose accreditation ends on Dec 31 stays listed through the end of Dec 31 in Manila.
 * @param {readonly SearchEntry[]} entries
 * @param {Filters} filters
 * @param {string} today YYYY-MM-DD from todayInManila()
 * @returns {SearchEntry[]}
 */
export function filterEntries(entries, filters, today) {
  const { region, area, municipality, type, includeExpired } = filters;
  return entries.filter(({ clinic }) => {
    if (region && locationKey(clinic.region) !== region) return false;
    if (area && locationKey(clinic.area) !== area) return false;
    if (municipality && locationKey(clinic.municipality) !== municipality) return false;
    if (type !== 'All' && clinic.type !== type) return false;
    if (!includeExpired && getExpiryStatus(clinic.expires, today) === 'expired') return false;
    return true;
  });
}

// ---------------------------------------------------------------- option lists

/**
 * @param {Map<string, number>} map
 * @param {string} key
 */
function increment(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/**
 * Count clinics per region, area and municipality. Only the type and expiry filters
 * apply, so the numbers stay put while the visitor types and always show what each
 * dropdown choice would give them.
 * @param {readonly SearchEntry[]} entries
 * @param {Filters} filters
 * @param {string} today
 * @returns {LocationCounts}
 */
export function countClinics(entries, filters, today) {
  /** @type {LocationCounts} */
  const counts = { regions: new Map(), areas: new Map(), municipalities: new Map() };
  for (const { clinic } of entries) {
    if (filters.type !== 'All' && clinic.type !== filters.type) continue;
    if (!filters.includeExpired && getExpiryStatus(clinic.expires, today) === 'expired') continue;
    const area = locationKey(clinic.area);
    increment(counts.regions, locationKey(clinic.region));
    increment(counts.areas, area);
    increment(counts.municipalities, municipalityCountKey(area, locationKey(clinic.municipality)));
  }
  return counts;
}

/**
 * Build the options for every dropdown. Choices with no clinics are left out, except
 * the one currently selected. The municipality list is only shown when the selected
 * area has more than one municipality in the data.
 * @param {readonly RegionNode[]} tree
 * @param {LocationCounts} counts
 * @param {Filters} filters
 * @returns {FilterOptions}
 */
export function getFilterOptions(tree, counts, filters) {
  /**
   * @param {string} value
   * @param {string} label
   * @param {number | undefined} count
   * @param {string} selected
   * @returns {FilterOption | null}
   */
  const option = (value, label, count, selected) =>
    (count ?? 0) > 0 || value === selected ? { value, label, count: count ?? 0 } : null;
  const present = (/** @type {FilterOption | null} */ item) => item !== null;

  const regions = /** @type {FilterOption[]} */ (
    tree.map((node) => option(node.key, node.label, counts.regions.get(node.key), filters.region)).filter(present)
  );

  const regionsShown = filters.region ? tree.filter((node) => node.key === filters.region) : tree;
  const areaGroups = regionsShown
    .map((node) => ({
      label: node.label,
      options: /** @type {FilterOption[]} */ (
        node.areas.map((area) => option(area.key, area.label, counts.areas.get(area.key), filters.area)).filter(present)
      ),
    }))
    .filter((group) => group.options.length > 0);

  const hit = filters.area ? findArea(tree, filters.area) : null;
  const showMunicipality = hit !== null && hit.area.municipalities.length > 1;
  const municipalities =
    hit !== null && showMunicipality
      ? /** @type {FilterOption[]} */ (
          hit.area.municipalities
            .map((node) =>
              option(node.key, node.label, counts.municipalities.get(municipalityCountKey(hit.area.key, node.key)), filters.municipality),
            )
            .filter(present)
        )
      : [];

  return { regions, areaGroups, municipalities, showMunicipality };
}

/**
 * "Caloocan City (50)"
 * @param {FilterOption} option
 * @returns {string}
 */
export function optionText(option) {
  return `${option.label} (${formatCount(option.count)})`;
}

// ---------------------------------------------------------------- labels and hints

/**
 * @param {readonly RegionNode[]} tree
 * @param {Filters} filters
 * @returns {SelectionLabels}
 */
export function getSelectionLabels(tree, filters) {
  const hit = filters.area ? findArea(tree, filters.area) : null;
  const region = filters.region ? tree.find((node) => node.key === filters.region) : undefined;
  const municipality = hit?.area.municipalities.find((node) => node.key === filters.municipality);
  return {
    region: region?.label ?? '',
    area: hit?.area.label ?? '',
    municipality: municipality?.label ?? '',
  };
}

/**
 * The place the results are limited to, for sentences like "in Caloocan City".
 * @param {SelectionLabels} labels
 * @returns {string} '' when no location filter is set.
 */
export function describeScope(labels) {
  if (labels.area && labels.municipality) return `${labels.municipality}, ${labels.area}`;
  return labels.area || labels.region;
}

/**
 * The most common barangays in an area, so the search hint can show real examples.
 * @param {readonly SearchEntry[]} entries
 * @param {string} areaKey
 * @param {number} [limit]
 * @returns {string[]} Raw barangay values, most common first.
 */
export function suggestBarangayExamples(entries, areaKey, limit = 2) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const { clinic } of entries) {
    if (locationKey(clinic.area) !== areaKey) continue;
    if (!clinic.barangay || clinic.barangay.length > MAX_EXAMPLE_LENGTH) continue;
    increment(counts, clinic.barangay);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en', { numeric: true }))
    .slice(0, limit)
    .map(([barangay]) => barangay);
}

/**
 * Search-box hint. With an area picked it tells people they can type just a barangay
 * or neighbourhood.
 * @param {string} areaLabel '' when no area is selected.
 * @param {readonly string[]} examples Display-ready barangay examples.
 * @param {string} fallback Placeholder to use without an area.
 * @returns {string}
 */
export function searchPlaceholder(areaLabel, examples, fallback) {
  if (!areaLabel) return fallback;
  const hint = examples.length > 0 ? ` (e.g. ${examples.join(', ')})` : '';
  return `Search clinic, barangay${hint} or street in ${areaLabel}…`;
}
