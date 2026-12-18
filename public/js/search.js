// @ts-check
import { escapeHtml } from './format.js';

/** @typedef {import('./data.js').Clinic} Clinic */

/**
 * One searchable clinic. Built once at load time so each keystroke is just string matching.
 * @typedef {object} SearchEntry
 * @property {Clinic} clinic
 * @property {string} nameNorm Normalized name.
 * @property {string} nameHay Normalized name with a space on each side (for whole-word checks).
 * @property {string} hay Normalized name + street + barangay + municipality + area, space-padded.
 */

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const APOSTROPHES = /['\u2018\u2019`]/g;
const NON_ALPHANUMERIC = /[^a-z0-9]+/g;
const NUMERIC_TOKEN = /^\d+$/;
const MIN_HIGHLIGHT_LENGTH = 2;

/**
 * Whole-word abbreviations, expanded the same way in the query and in the data.
 * @type {ReadonlyMap<string, string>}
 */
const SYNONYMS = new Map([
  ['brgy', 'barangay'],
  ['bgy', 'barangay'],
  ['brg', 'barangay'],
  ['sta', 'santa'],
  ['sto', 'santo'],
]);

/**
 * Reverse of SYNONYMS: canonical word -> the abbreviations that should also be highlighted.
 * @type {ReadonlyMap<string, readonly string[]>}
 */
const ALIASES = (() => {
  /** @type {Map<string, string[]>} */
  const aliases = new Map();
  for (const [abbreviation, canonical] of SYNONYMS) {
    aliases.set(canonical, [...(aliases.get(canonical) ?? []), abbreviation]);
  }
  return aliases;
})();

// ---------------------------------------------------------------- normalizing

/**
 * Fold text for matching: strip accents, lowercase, drop apostrophes, turn all other
 * punctuation into single spaces, and expand whole-word abbreviations.
 * "Las Piñas" -> "las pinas", "BRGY. 176" -> "barangay 176", "STA. MESA" -> "santa mesa".
 * @param {unknown} input
 * @returns {string}
 */
export function normalize(input) {
  const folded = String(input ?? '')
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(APOSTROPHES, '')
    .replace(NON_ALPHANUMERIC, ' ')
    .trim();
  if (!folded) return '';
  return folded
    .split(' ')
    .map((word) => SYNONYMS.get(word) ?? word)
    .join(' ');
}

/**
 * @param {unknown} query
 * @returns {string[]} Normalized words; empty when the query has nothing searchable.
 */
export function tokenize(query) {
  const normalized = normalize(query);
  return normalized ? normalized.split(' ') : [];
}

/**
 * @param {Clinic} clinic
 * @returns {SearchEntry}
 */
export function buildSearchEntry(clinic) {
  const nameNorm = normalize(clinic.name);
  const otherNorm = normalize(
    [clinic.street, clinic.barangay, clinic.municipality, clinic.area].filter(Boolean).join(' '),
  );
  return {
    clinic,
    nameNorm,
    nameHay: ` ${nameNorm} `,
    hay: ` ${nameNorm} ${otherNorm} `,
  };
}

// ---------------------------------------------------------------- matching

/**
 * Numbers match whole words only, so "176" never matches "1760". Words match anywhere
 * inside a longer word, so "calo" finds "Caloocan".
 * @param {string} paddedHaystack
 * @param {string} token
 * @returns {boolean}
 */
function containsToken(paddedHaystack, token) {
  return NUMERIC_TOKEN.test(token)
    ? paddedHaystack.includes(` ${token} `)
    : paddedHaystack.includes(token);
}

/**
 * @param {string} nameNorm
 * @param {string} normalizedQuery
 * @param {string} lastToken
 * @returns {boolean}
 */
function nameStartsWithQuery(nameNorm, normalizedQuery, lastToken) {
  if (!nameNorm.startsWith(normalizedQuery)) return false;
  if (!NUMERIC_TOKEN.test(lastToken)) return true;
  const next = nameNorm.charAt(normalizedQuery.length);
  return next === '' || next === ' ';
}

/**
 * Filter and rank clinics. Every word in the query must match somewhere (AND).
 * Ranking: name starts with the query, then name contains every word, then the words
 * only match elsewhere (street, barangay, municipality, area). Within a rank, the input
 * order is kept, so pass entries already sorted by name.
 * An empty query returns the entries unchanged.
 * @param {readonly SearchEntry[]} entries
 * @param {string} query
 * @returns {readonly SearchEntry[]}
 */
export function searchClinics(entries, query) {
  const tokens = tokenize(query);
  if (tokens.length === 0) return entries;

  const normalizedQuery = tokens.join(' ');
  const lastToken = tokens[tokens.length - 1];

  /** @type {SearchEntry[]} */
  const namePrefix = [];
  /** @type {SearchEntry[]} */
  const nameContains = [];
  /** @type {SearchEntry[]} */
  const elsewhere = [];

  for (const entry of entries) {
    if (!tokens.every((token) => containsToken(entry.hay, token))) continue;
    if (nameStartsWithQuery(entry.nameNorm, normalizedQuery, lastToken)) {
      namePrefix.push(entry);
    } else if (tokens.every((token) => containsToken(entry.nameHay, token))) {
      nameContains.push(entry);
    } else {
      elsewhere.push(entry);
    }
  }
  return [...namePrefix, ...nameContains, ...elsewhere];
}

// ---------------------------------------------------------------- highlighting

/**
 * Fold text one character at a time so a match found in the folded text can be mapped
 * back to the original characters (accents and capitals intact).
 * @param {string} text
 * @returns {{ folded: string, map: number[] }} map[i] is the original index of folded[i].
 */
function foldWithMap(text) {
  let folded = '';
  /** @type {number[]} */
  const map = [];
  for (let index = 0; index < text.length; index += 1) {
    const piece = text.charAt(index).normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase();
    for (let offset = 0; offset < piece.length; offset += 1) map.push(index);
    folded += piece;
  }
  return { folded, map };
}

/** @param {string} value */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Both patterns capture a prefix in group 1 and the match in group 2, so the match start
 * is index + group1.length. This avoids lookbehind, which older Safari versions reject.
 * @param {string} word
 */
function wholeWordPattern(word) {
  return new RegExp(`(^|[^a-z0-9])(${escapeRegExp(word)})(?![a-z0-9])`, 'g');
}

/** @param {string} word */
function anywherePattern(word) {
  return new RegExp(`()(${escapeRegExp(word)})`, 'g');
}

/**
 * @param {string} folded
 * @param {string} token
 * @param {Array<[number, number]>} ranges Receives [start, end) pairs in folded coordinates.
 */
function collectRanges(folded, token, ranges) {
  const patterns = NUMERIC_TOKEN.test(token)
    ? [wholeWordPattern(token)]
    : [anywherePattern(token), ...(ALIASES.get(token) ?? []).map(wholeWordPattern)];

  for (const pattern of patterns) {
    let match = pattern.exec(folded);
    while (match !== null) {
      const start = match.index + match[1].length;
      ranges.push([start, start + match[2].length]);
      match = pattern.exec(folded);
    }
  }
}

/**
 * @param {Array<[number, number]>} ranges
 * @returns {Array<[number, number]>}
 */
function mergeRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  /** @type {Array<[number, number]>} */
  const merged = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/**
 * Return `text` as safe HTML with each match wrapped in <mark>. All text is escaped,
 * so clinic data can never inject markup. Matching ignores accents and capitals, and
 * "brgy"/"sta"/"sto" in the data are highlighted when you search "barangay"/"santa"/"santo".
 * @param {string} text Original display text.
 * @param {readonly string[]} tokens From tokenize().
 * @returns {string}
 */
export function highlight(text, tokens) {
  const source = String(text ?? '');
  const usable = tokens
    .map((token) => token.toLowerCase())
    .filter((token) => token.length >= MIN_HIGHLIGHT_LENGTH || NUMERIC_TOKEN.test(token));
  if (!source || usable.length === 0) return escapeHtml(source);

  const { folded, map } = foldWithMap(source);
  /** @type {Array<[number, number]>} */
  const foldedRanges = [];
  for (const token of usable) collectRanges(folded, token, foldedRanges);
  if (foldedRanges.length === 0) return escapeHtml(source);

  const merged = mergeRanges(
    foldedRanges.map(([start, end]) => /** @type {[number, number]} */ ([map[start], map[end - 1] + 1])),
  );

  let html = '';
  let cursor = 0;
  for (const [start, end] of merged) {
    html += escapeHtml(source.slice(cursor, start));
    html += `<mark>${escapeHtml(source.slice(start, end))}</mark>`;
    cursor = end;
  }
  return html + escapeHtml(source.slice(cursor));
}
