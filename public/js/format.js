// @ts-check

/** @typedef {import('./data.js').Clinic} Clinic */
/** @typedef {'active' | 'expired' | 'unknown'} ExpiryStatus */

/** Words kept in capitals when title-casing the PDF's all-caps text. */
const ACRONYMS = new Set([
  'RHU', 'BHS', 'CHO', 'MHO', 'CHU', 'PHO', 'DOH', 'INC', 'OPC', 'BGC', 'NHA',
  'OB-GYN', 'LGU', 'PNP', 'PGH', 'UP',
  'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII',
]);

/** Brand spellings that are neither plain Title Case nor an acronym. */
const MIXED_CASE = new Map([['PHILHEALTH', 'PhilHealth']]);

/** Small words that stay lowercase unless they start the text. */
const SMALL_WORDS = new Set(['of', 'and', 'the', 'for', 'at', 'ng', 'sa']);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DOTTED_INITIALS = /^\(?(?:[A-Za-z]\.)+[A-Za-z]?\)?[,;]?$/;
const ORDINAL = /^\d+(?:st|nd|rd|th)$/i;
const NUMBER_WITH_LETTER = /^\d+[A-Za-z]$/;
const EDGE_PUNCTUATION = /^([^A-Za-z0-9\u00C0-\u024F]*)(.*?)([^A-Za-z0-9\u00C0-\u024F]*)$/u;
const DIALABLE = /^\+?\d{7,15}$/;
const MANILA_SUFFIX = /,\s*manila$/i;

// ---------------------------------------------------------------- text

/**
 * Escape text for safe use in HTML text and quoted attribute values.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * @param {string} word
 * @param {boolean} canBeSmallWord
 * @returns {string}
 */
function formatWord(word, canBeSmallWord) {
  const upper = word.toUpperCase();
  if (ACRONYMS.has(upper)) return upper;
  const mixed = MIXED_CASE.get(upper);
  if (mixed) return mixed;
  if (ORDINAL.test(word)) return word.toLowerCase();
  if (NUMBER_WITH_LETTER.test(word)) return upper;
  const lower = word.toLowerCase();
  if (canBeSmallWord && SMALL_WORDS.has(lower)) return lower;
  return lower.replace(/[a-z\u00e0-\u024f]/, (letter) => letter.toUpperCase());
}

/**
 * @param {string} token
 * @param {boolean} isFirstToken
 * @returns {string}
 */
function formatToken(token, isFirstToken) {
  if (DOTTED_INITIALS.test(token)) return token.toUpperCase();

  const match = EDGE_PUNCTUATION.exec(token);
  if (!match) return token;
  const [, leading, core, trailing] = match;
  if (!core) return token;

  if (ACRONYMS.has(core.toUpperCase())) return leading + core.toUpperCase() + trailing;

  const pieces = core.split(/([-/])/);
  const formatted = pieces.map((piece, index) =>
    piece === '-' || piece === '/' ? piece : formatWord(piece, !(isFirstToken && index === 0)),
  );
  return leading + formatted.join('') + trailing;
}

/**
 * Convert the PDF's ALL-CAPS text to readable Title Case, keeping acronyms such as RHU,
 * BHS, CHO, DOH, INC, OPC, BGC, NHA and OB-GYN, roman numerals, and initials like "M.B.".
 * @param {string | null | undefined} input
 * @returns {string}
 */
export function titleCase(input) {
  const text = String(input ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return '';
  return text
    .split(' ')
    .map((token, index) => formatToken(token, index === 0))
    .join(' ');
}

/** @param {string | null | undefined} name */
export function formatName(name) {
  return titleCase(name);
}

/** @param {string | null | undefined} street */
export function formatStreet(street) {
  return titleCase(street);
}

/** @param {string | null | undefined} barangay */
export function formatBarangay(barangay) {
  return titleCase(barangay);
}

/** @param {string | null | undefined} area */
export function formatArea(area) {
  return titleCase(area);
}

/**
 * Municipality for display. Manila districts are listed as "TONDO, MANILA"; the city is
 * already shown as the area, so the trailing ", MANILA" is dropped.
 * @param {string | null | undefined} municipality
 * @returns {string}
 */
export function formatMunicipality(municipality) {
  const text = String(municipality ?? '').trim().replace(MANILA_SUFFIX, '');
  return titleCase(text);
}

/**
 * @param {number} count
 * @returns {string}
 */
export function formatCount(count) {
  return count.toLocaleString('en-US');
}

/**
 * True when one place name contains the other, ignoring case and punctuation.
 * Used to avoid showing "Caloocan City, Caloocan City".
 * @param {string | null | undefined} first
 * @param {string | null | undefined} second
 * @returns {boolean}
 */
export function namesOverlap(first, second) {
  const simplify = (/** @type {string | null | undefined} */ value) =>
    String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const a = simplify(first);
  const b = simplify(second);
  return a !== '' && b !== '' && (a.includes(b) || b.includes(a));
}

// ---------------------------------------------------------------- dates

const manilaDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const displayDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

/**
 * Today's date in Manila as YYYY-MM-DD, whatever the visitor's own time zone is.
 * @param {Date} [now]
 * @returns {string}
 */
export function todayInManila(now = new Date()) {
  /** @type {Record<string, string>} */
  const parts = {};
  for (const part of manilaDateFormatter.formatToParts(now)) parts[part.type] = part.value;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Accreditation status. A clinic is active through its expiry date, inclusive.
 * @param {string | null | undefined} expires YYYY-MM-DD
 * @param {string} today YYYY-MM-DD, from todayInManila()
 * @returns {ExpiryStatus}
 */
export function getExpiryStatus(expires, today) {
  if (!expires || !ISO_DATE.test(expires)) return 'unknown';
  return expires < today ? 'expired' : 'active';
}

/**
 * "2028-12-31" -> "Dec 31, 2028". Returns the input unchanged if it isn't a valid date.
 * @param {string | null | undefined} iso
 * @returns {string}
 */
export function formatDate(iso) {
  if (!iso || !ISO_DATE.test(iso)) return String(iso ?? '');
  const [year, month, day] = iso.split('-').map(Number);
  return displayDateFormatter.format(new Date(Date.UTC(year, month - 1, day)));
}

// ---------------------------------------------------------------- links

/**
 * True when a normalized phone value is safe to put in a tel: link.
 * @param {string | null | undefined} tel
 * @returns {boolean}
 */
export function isDialable(tel) {
  return typeof tel === 'string' && DIALABLE.test(tel);
}

/**
 * Text for a Google Maps search: name, street, municipality, then the area when it adds
 * information (it disambiguates places like Pilar in Abra versus Pilar in Bohol).
 * @param {Pick<Clinic, 'name' | 'street' | 'municipality' | 'area'>} clinic
 * @returns {string}
 */
export function buildMapsQuery(clinic) {
  const parts = [clinic.name, clinic.street, clinic.municipality];
  if (clinic.area && !namesOverlap(clinic.area, clinic.municipality)) parts.push(clinic.area);
  parts.push('Philippines');
  return parts
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

/**
 * @param {Pick<Clinic, 'name' | 'street' | 'municipality' | 'area'>} clinic
 * @returns {string}
 */
export function buildMapsUrl(clinic) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(buildMapsQuery(clinic))}`;
}

// ---------------------------------------------------------------- display helpers

const MONTH_ABBREVIATIONS = new Map([
  ['jan', 'Jan'], ['feb', 'Feb'], ['mar', 'Mar'], ['apr', 'Apr'], ['may', 'May'], ['jun', 'Jun'],
  ['jul', 'Jul'], ['aug', 'Aug'], ['sep', 'Sep'], ['oct', 'Oct'], ['nov', 'Nov'], ['dec', 'Dec'],
]);

/**
 * "September 30, 2026" -> "Sep 30, 2026". Text in any other shape is returned unchanged.
 * @param {string | null | undefined} text
 * @returns {string}
 */
export function formatUpdatedShort(text) {
  const value = String(text ?? '').trim();
  const match = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(value);
  if (!match) return value;
  const month = MONTH_ABBREVIATIONS.get(match[1].slice(0, 3).toLowerCase());
  return month ? `${month} ${Number(match[2])}, ${match[3]}` : value;
}

/**
 * Phone text for display. Only numbers that were confidently normalized are reformatted:
 * Philippine mobiles become "0917-301-5433" and Metro Manila landlines "(02) 8527-8116",
 * keeping any "loc" extension. Everything else is shown exactly as printed in the PDF,
 * because provincial area codes can't be split reliably.
 * @param {{ raw?: string | null, tel?: string | null }} phone
 * @returns {string}
 */
export function formatPhoneDisplay(phone) {
  const raw = String(phone?.raw ?? '').trim();
  const tel = phone?.tel;
  if (typeof tel !== 'string') return raw;

  const mobile = /^\+63(9\d{2})(\d{3})(\d{4})$/.exec(tel);
  const manila = /^\+632(\d{4})(\d{4})$/.exec(tel);
  const formatted = mobile
    ? `0${mobile[1]}-${mobile[2]}-${mobile[3]}`
    : manila
      ? `(02) ${manila[1]}-${manila[2]}`
      : null;
  if (!formatted) return raw;

  const extension = /\bloc(?:al)?\.?\s*(\d{1,6})\b/i.exec(raw);
  return extension ? `${formatted} loc ${extension[1]}` : formatted;
}
