// @ts-check

/**
 * The 17 region headers exactly as they appear in clinics.json, in the order PhilHealth
 * lists them in the PDF, each with a friendlier label.
 * @type {ReadonlyArray<readonly [string, string]>}
 */
const REGIONS = [
  ['CORDILLERA ADMINISTRATIVE REGION', 'Cordillera (CAR)'],
  ['REGION I', 'Ilocos Region (Region I)'],
  ['REGION II', 'Cagayan Valley (Region II)'],
  ['REGION III', 'Central Luzon (Region III)'],
  ['NATIONAL CAPITAL REGION & RIZAL', 'NCR & Rizal'],
  ['REGION IV-A', 'CALABARZON (Region IV-A)'],
  ['REGION IV-B', 'MIMAROPA (Region IV-B)'],
  ['REGION V', 'Bicol (Region V)'],
  ['REGION VI', 'Western Visayas (Region VI)'],
  ['REGION VII', 'Central Visayas (Region VII)'],
  ['REGION VIII', 'Eastern Visayas (Region VIII)'],
  ['REGION IX', 'Zamboanga Peninsula (Region IX)'],
  ['REGION X', 'Northern Mindanao (Region X)'],
  ['REGION XI', 'Davao Region (Region XI)'],
  ['REGION XII', 'SOCCSKSARGEN (Region XII)'],
  ['CARAGA REGION', 'Caraga (Region XIII)'],
  ['BANGSAMORO AUTONOMOUS REGION OF MUSLIM MINDANAO', 'BARMM'],
];

const LABELS = new Map(REGIONS);
const ORDER = new Map(REGIONS.map(([key], index) => [key, index]));

/**
 * Friendly label for a region header. Unknown regions (for example a new one in a future
 * PhilHealth list) fall back to the raw text instead of disappearing.
 * @param {string} region
 * @returns {string}
 */
export function regionLabel(region) {
  return LABELS.get(region) ?? region;
}

/**
 * Sort position that keeps regions in PhilHealth's order. Unknown regions sort last.
 * @param {string} region
 * @returns {number}
 */
export function regionSortIndex(region) {
  return ORDER.get(region) ?? REGIONS.length;
}
