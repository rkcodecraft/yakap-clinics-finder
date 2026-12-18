// @ts-check
import { createDefaultFilters, reconcileFilters } from './filters.js';

/** @typedef {import('./data.js').RegionNode} RegionNode */
/** @typedef {import('./filters.js').Filters} Filters */
/** @typedef {'push' | 'replace'} HistoryMode */

/**
 * @typedef {object} SlugTable
 * @property {Map<string, string>} bySlug slug -> raw key
 * @property {Map<string, string>} byKey raw key -> slug
 */

/**
 * @typedef {object} SlugIndex
 * @property {SlugTable} regions
 * @property {SlugTable} areas
 * @property {Map<string, SlugTable>} municipalities Keyed by area key; slugs only need to be unique within an area.
 */

/**
 * @typedef {object} UrlState
 * @property {string} query
 * @property {Filters} filters
 */

/** Longest search text kept from a URL or written to one. */
export const MAX_QUERY_LENGTH = 100;

// ---------------------------------------------------------------- slugs

/**
 * "NATIONAL CAPITAL REGION & RIZAL" -> "national-capital-region-and-rizal",
 * "LAS PIÑAS CITY" -> "las-pinas-city".
 * @param {unknown} text
 * @returns {string}
 */
export function slugify(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2018\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Slugs come from the raw keys (not the display labels) so shared links keep working
 * if label wording changes. Two keys that slugify the same get "-2", "-3", ...
 * @param {readonly string[]} keys
 * @returns {SlugTable}
 */
function buildSlugTable(keys) {
  /** @type {SlugTable} */
  const table = { bySlug: new Map(), byKey: new Map() };
  for (const key of keys) {
    const base = slugify(key) || 'item';
    let slug = base;
    for (let suffix = 2; table.bySlug.has(slug); suffix += 1) slug = `${base}-${suffix}`;
    table.bySlug.set(slug, key);
    table.byKey.set(key, slug);
  }
  return table;
}

/** @type {WeakMap<readonly RegionNode[], SlugIndex>} */
const slugIndexCache = new WeakMap();

/**
 * @param {readonly RegionNode[]} tree
 * @returns {SlugIndex}
 */
export function getSlugIndex(tree) {
  const cached = slugIndexCache.get(tree);
  if (cached) return cached;

  /** @type {SlugIndex} */
  const index = {
    regions: buildSlugTable(tree.map((region) => region.key)),
    areas: buildSlugTable(tree.flatMap((region) => region.areas.map((area) => area.key))),
    municipalities: new Map(),
  };
  for (const region of tree) {
    for (const area of region.areas) {
      index.municipalities.set(area.key, buildSlugTable(area.municipalities.map((node) => node.key)));
    }
  }
  slugIndexCache.set(tree, index);
  return index;
}

// ---------------------------------------------------------------- reading and writing the query string

/**
 * Read the page state from a query string. Anything unknown or invalid is ignored, so
 * a hand-edited or outdated link still opens a sensible page.
 * @param {string} search e.g. "?area=caloocan-city&type=private"
 * @param {readonly RegionNode[]} tree
 * @returns {UrlState}
 */
export function parseUrlState(search, tree) {
  const params = new URLSearchParams(search);
  const index = getSlugIndex(tree);
  const slugOf = (/** @type {string} */ name) => (params.get(name) ?? '').trim().toLowerCase();

  const query = (params.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  const area = index.areas.bySlug.get(slugOf('area')) ?? '';
  const region = index.regions.bySlug.get(slugOf('region')) ?? '';
  const municipality = area ? (index.municipalities.get(area)?.bySlug.get(slugOf('muni')) ?? '') : '';

  const type = slugOf('type');
  const typeFilter = type === 'government' ? 'Government' : type === 'private' ? 'Private' : 'All';

  const filters = reconcileFilters(tree, {
    ...createDefaultFilters(),
    region,
    area,
    municipality,
    type: typeFilter,
    includeExpired: params.get('expired') === '1',
  });
  return { query, filters };
}

/**
 * Build the query string for the current state. Defaults are left out, and the region
 * is left out when an area is set (the area already implies it).
 * @param {string} query
 * @param {Filters} filters
 * @param {readonly RegionNode[]} tree
 * @returns {string} "" or "?q=...&area=..."
 */
export function buildSearch(query, filters, tree) {
  const index = getSlugIndex(tree);
  const params = new URLSearchParams();

  const text = query.trim().slice(0, MAX_QUERY_LENGTH);
  if (text) params.set('q', text);

  if (filters.area) {
    const areaSlug = index.areas.byKey.get(filters.area);
    if (areaSlug) params.set('area', areaSlug);
    const municipalitySlug = filters.municipality
      ? index.municipalities.get(filters.area)?.byKey.get(filters.municipality)
      : undefined;
    if (municipalitySlug) params.set('muni', municipalitySlug);
  } else if (filters.region) {
    const regionSlug = index.regions.byKey.get(filters.region);
    if (regionSlug) params.set('region', regionSlug);
  }

  if (filters.type !== 'All') params.set('type', filters.type.toLowerCase());
  if (filters.includeExpired) params.set('expired', '1');

  const text2 = params.toString();
  return text2 ? `?${text2}` : '';
}

// ---------------------------------------------------------------- history

/**
 * Update the address bar. Typing in the search box uses 'replace' so it doesn't fill the
 * back button with one entry per keystroke. Picking a filter uses 'push' so Back undoes it.
 * Does nothing when the address already matches.
 * @param {Pick<History, 'pushState' | 'replaceState'>} historyApi
 * @param {Pick<Location, 'pathname' | 'search' | 'hash'>} location
 * @param {string} nextSearch From buildSearch().
 * @param {HistoryMode} mode
 * @returns {boolean} Whether the address changed.
 */
export function applyUrl(historyApi, location, nextSearch, mode) {
  const current = location.search === '?' ? '' : location.search;
  if (current === nextSearch) return false;
  const url = `${location.pathname}${nextSearch}${location.hash}`;
  if (mode === 'push') {
    historyApi.pushState(null, '', url);
  } else {
    historyApi.replaceState(null, '', url);
  }
  return true;
}
