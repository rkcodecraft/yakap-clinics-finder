// @ts-check
import { buildSearchEntry } from './search.js';
import { regionLabel, regionSortIndex } from './labels.js';
import { formatArea, formatMunicipality } from './format.js';

/**
 * @typedef {object} Phone
 * @property {string} raw Phone text exactly as printed in the PDF.
 * @property {string | null} tel Dialable E.164-style number, or null when it couldn't be normalized.
 */

/**
 * @typedef {object} Clinic
 * @property {string} id
 * @property {string} name
 * @property {string | null} region
 * @property {string | null} area
 * @property {string} municipality
 * @property {string} barangay Empty string when none could be read from the street.
 * @property {string} street
 * @property {Phone[]} phones
 * @property {string[]} emails
 * @property {string | null} type "Government" or "Private".
 * @property {string | null} expires YYYY-MM-DD.
 */

/**
 * @typedef {object} Meta
 * @property {string} source
 * @property {string} updated_as_of
 * @property {string} generated
 * @property {number} count
 */

/**
 * @typedef {object} ClinicsFile
 * @property {Meta} meta
 * @property {Clinic[]} clinics
 */

/**
 * @typedef {object} MunicipalityNode
 * @property {string} key Raw value from the data.
 * @property {string} label Display label.
 * @property {number} count
 */

/**
 * @typedef {object} AreaNode
 * @property {string} key
 * @property {string} label
 * @property {number} count
 * @property {MunicipalityNode[]} municipalities
 */

/**
 * @typedef {object} RegionNode
 * @property {string} key
 * @property {string} label
 * @property {number} count
 * @property {AreaNode[]} areas
 */

/**
 * @typedef {object} Dominant
 * @property {string} date YYYY-MM-DD
 * @property {number} share Fraction of all clinics, 0 to 1.
 */

/**
 * @typedef {object} Dataset
 * @property {Meta} meta
 * @property {import('./search.js').SearchEntry[]} entries All clinics, sorted by name.
 * @property {RegionNode[]} tree Region -> area -> municipality, sorted, with counts.
 * @property {Dominant | null} dominantExpiry The expiry date shared by the most clinics.
 */

export const DATA_URL = 'data/clinics.json';
/** Stand-in key for a clinic with no region, area or municipality. */
export const UNKNOWN_KEY = 'UNKNOWN';

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/**
 * @template {{ label: string }} T
 * @param {T} a
 * @param {T} b
 */
const byLabel = (a, b) => collator.compare(a.label, b.label);

/**
 * @param {readonly Clinic[]} clinics
 * @returns {RegionNode[]}
 */
export function buildTree(clinics) {
  /** @type {Map<string, { count: number, areas: Map<string, { count: number, municipalities: Map<string, number> }> }>} */
  const regions = new Map();

  for (const clinic of clinics) {
    const regionKey = clinic.region || UNKNOWN_KEY;
    const areaKey = clinic.area || UNKNOWN_KEY;
    const municipalityKey = clinic.municipality || UNKNOWN_KEY;

    const region = regions.get(regionKey) ?? { count: 0, areas: new Map() };
    const area = region.areas.get(areaKey) ?? { count: 0, municipalities: new Map() };
    region.count += 1;
    area.count += 1;
    area.municipalities.set(municipalityKey, (area.municipalities.get(municipalityKey) ?? 0) + 1);
    region.areas.set(areaKey, area);
    regions.set(regionKey, region);
  }

  return [...regions]
    .map(([regionKey, region]) => ({
      key: regionKey,
      label: regionLabel(regionKey),
      count: region.count,
      areas: [...region.areas]
        .map(([areaKey, area]) => ({
          key: areaKey,
          label: formatArea(areaKey),
          count: area.count,
          municipalities: [...area.municipalities]
            .map(([municipalityKey, count]) => ({
              key: municipalityKey,
              label: formatMunicipality(municipalityKey),
              count,
            }))
            .sort(byLabel),
        }))
        .sort(byLabel),
    }))
    .sort((a, b) => regionSortIndex(a.key) - regionSortIndex(b.key) || byLabel(a, b));
}

/**
 * @param {readonly Clinic[]} clinics
 * @returns {Dominant | null}
 */
export function findDominantExpiry(clinics) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const clinic of clinics) {
    if (clinic.expires) counts.set(clinic.expires, (counts.get(clinic.expires) ?? 0) + 1);
  }
  let best = null;
  for (const [date, count] of counts) {
    if (best === null || count > best.count) best = { date, count };
  }
  return best ? { date: best.date, share: best.count / clinics.length } : null;
}

/**
 * Turn the parsed clinics.json into everything the UI needs. Pure, so it can be tested.
 * @param {unknown} json
 * @returns {Dataset}
 */
export function buildDataset(json) {
  const file = /** @type {Partial<ClinicsFile> | null} */ (json);
  if (!file || !Array.isArray(file.clinics)) {
    throw new Error('clinics.json is missing its "clinics" list.');
  }

  const clinics = file.clinics;
  const meta = { source: '', updated_as_of: '', generated: '', count: clinics.length, ...file.meta };

  const entries = clinics
    .map(buildSearchEntry)
    .sort(
      (a, b) =>
        collator.compare(a.clinic.name, b.clinic.name) || a.clinic.id.localeCompare(b.clinic.id),
    );

  return {
    meta,
    entries,
    tree: buildTree(clinics),
    dominantExpiry: findDominantExpiry(clinics),
  };
}

/**
 * Fetch and prepare the clinic data.
 * @param {string} [url]
 * @returns {Promise<Dataset>}
 */
export async function loadData(url = DATA_URL) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
  }
  return buildDataset(await response.json());
}
