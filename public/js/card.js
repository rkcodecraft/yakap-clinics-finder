// @ts-check
import { highlight, normalize } from './search.js';
import {
  buildMapsUrl,
  escapeHtml,
  formatArea,
  formatBarangay,
  formatDate,
  formatMunicipality,
  formatName,
  formatPhoneDisplay,
  formatStreet,
  getExpiryStatus,
  isDialable,
  namesOverlap,
} from './format.js';

/** @typedef {import('./data.js').Clinic} Clinic */
/** @typedef {import('./search.js').SearchEntry} SearchEntry */

/**
 * Inline SVG icons (stroke style, drawn in the surrounding text colour). They are hidden
 * from screen readers because every icon sits next to a text label.
 * @param {string} shapes
 * @returns {string}
 */
const icon = (shapes) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${shapes}</svg>`;

const PHONE_ICON = icon(
  '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
);
const PIN_ICON = icon('<path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>');
const MAIL_ICON = icon('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>');

/**
 * The street text normally already says "BRGY. 176", so only add the barangay on its own
 * when the street doesn't mention it.
 * @param {Clinic} clinic
 * @returns {boolean}
 */
function streetMentionsBarangay(clinic) {
  const barangay = normalize(clinic.barangay);
  return barangay === '' || ` ${normalize(clinic.street)} `.includes(` ${barangay} `);
}

/**
 * @param {Clinic} clinic
 * @returns {string} e.g. "Tondo, City of Manila"
 */
function buildLocality(clinic) {
  const municipality = formatMunicipality(clinic.municipality);
  const area = clinic.area ? formatArea(clinic.area) : '';
  /** @type {string[]} */
  const parts = [];
  if (clinic.barangay && !streetMentionsBarangay(clinic)) {
    parts.push(`Brgy. ${formatBarangay(clinic.barangay)}`);
  }
  if (municipality) parts.push(municipality);
  if (area && !namesOverlap(area, municipality)) parts.push(area);
  return parts.join(', ');
}

/**
 * A dialable number becomes a green "Call" button. Anything else (a typo'd or partial
 * number) is shown as plain text, never as a link that wouldn't work.
 * @param {Clinic} clinic
 * @returns {string}
 */
function renderPhones(clinic) {
  if (clinic.phones.length === 0) {
    return '<span class="clinic__nophone">No phone listed</span>';
  }
  const displayName = formatName(clinic.name);
  return clinic.phones
    .map((phone) => {
      const text = escapeHtml(formatPhoneDisplay(phone));
      if (!isDialable(phone.tel)) {
        return `<span class="phone-plain">${PHONE_ICON}<span><span class="sr-only">Phone: </span>${text}</span></span>`;
      }
      const label = escapeHtml(`Call ${formatPhoneDisplay(phone)} for ${displayName}`);
      return `<a class="btn btn--call" href="tel:${escapeHtml(phone.tel)}" aria-label="${label}">${PHONE_ICON}<span>Call ${text}</span></a>`;
    })
    .join('');
}

/**
 * Email addresses as clickable links. A clinic with no email gets no email row at all.
 * @param {Clinic} clinic
 * @returns {string}
 */
function renderEmails(clinic) {
  if (clinic.emails.length === 0) return '';
  const links = clinic.emails
    .map((email) => `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`)
    .join('');
  return `<p class="clinic__email">${MAIL_ICON}<span class="sr-only">Email: </span>${links}</p>`;
}

/**
 * @param {Clinic} clinic
 * @param {string} today YYYY-MM-DD in Manila
 * @param {string} [standardExpiryDate] Shared active expiry date already announced in the banner.
 * @returns {string}
 */
function renderExpiry(clinic, today, standardExpiryDate = '') {
  const status = getExpiryStatus(clinic.expires, today);
  if (status === 'unknown') return '';
  if (status === 'active' && standardExpiryDate && clinic.expires === standardExpiryDate) return '';
  const date = escapeHtml(formatDate(clinic.expires));
  return status === 'expired'
    ? `<p class="clinic__expiry clinic__expiry--ended">Accreditation ended ${date}</p>`
    : `<p class="clinic__expiry">Accredited through ${date}</p>`;
}

/**
 * One result card as an HTML string. Every piece of clinic text is escaped, and search
 * matches are wrapped in <mark>.
 * @param {SearchEntry} entry
 * @param {readonly string[]} tokens From tokenize(), used for highlighting.
 * @param {string} today YYYY-MM-DD in Manila
 * @param {string} [standardExpiryDate] Shared active expiry date already announced in the banner.
 * @returns {string}
 */
export function renderClinicCard(entry, tokens, today, standardExpiryDate = '') {
  const { clinic } = entry;
  const name = highlight(formatName(clinic.name), tokens);
  const street = clinic.street ? highlight(formatStreet(clinic.street), tokens) : '';
  const locality = highlight(buildLocality(clinic), tokens);
  const badge = clinic.type
    ? `<span class="badge badge--${clinic.type === 'Private' ? 'private' : 'government'}">${escapeHtml(clinic.type)}</span>`
    : '';
  const mapsUrl = escapeHtml(buildMapsUrl(clinic));
  const plainName = escapeHtml(formatName(clinic.name));

  return `<li class="clinic" data-id="${escapeHtml(clinic.id)}">
  <div class="clinic__head">
    <h3 class="clinic__name" tabindex="-1">${name}</h3>
    ${badge}
  </div>
  ${street ? `<p class="clinic__address">${street}</p>` : ''}
  ${locality ? `<p class="clinic__locality">${locality}</p>` : ''}
  ${renderExpiry(clinic, today, standardExpiryDate)}
  ${renderEmails(clinic)}
  <div class="clinic__actions">
    ${renderPhones(clinic)}
    <a class="btn" href="${mapsUrl}" target="_blank" rel="noopener noreferrer">${PIN_ICON}<span>View on Google Maps<span class="sr-only"> for ${plainName} (opens in a new tab)</span></span></a>
  </div>
</li>`;
}
