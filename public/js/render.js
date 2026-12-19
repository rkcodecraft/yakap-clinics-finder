// @ts-check
import { renderClinicCard } from './card.js';
import { escapeHtml, formatCount, formatDate, formatUpdatedShort } from './format.js';
import { countActiveFilters, describeScope, hasLocationFilter, optionText } from './filters.js';
import { PAGE_SIZE } from './state.js';

/** @typedef {import('./data.js').Dominant} Dominant */
/** @typedef {import('./data.js').Meta} Meta */
/** @typedef {import('./filters.js').Filters} Filters */
/** @typedef {import('./filters.js').FilterOption} FilterOption */
/** @typedef {import('./filters.js').FilterOptions} FilterOptions */
/** @typedef {import('./filters.js').OptionGroup} OptionGroup */
/** @typedef {import('./filters.js').SelectionLabels} SelectionLabels */
/** @typedef {import('./search.js').SearchEntry} SearchEntry */
/** @typedef {import('./state.js').AppState} AppState */

/**
 * @typedef {object} Refs
 * @property {HTMLElement} status
 * @property {HTMLButtonElement} shareButton
 * @property {HTMLElement} message
 * @property {HTMLElement} list
 * @property {HTMLElement} moreWrap
 * @property {HTMLButtonElement} showMore
 * @property {HTMLElement} updatedPill
 * @property {HTMLElement} footerSource
 * @property {HTMLElement} expiryNotice
 * @property {HTMLElement} expiryNoticeText
 * @property {HTMLInputElement} searchInput
 * @property {HTMLFieldSetElement} filterControls
 * @property {HTMLSelectElement} areaSelect
 * @property {HTMLSelectElement} regionSelect
 * @property {HTMLElement} municipalityField
 * @property {HTMLSelectElement} municipalitySelect
 * @property {HTMLElement} typeGroup
 * @property {HTMLInputElement} expiredCheckbox
 * @property {HTMLButtonElement} resetButton
 * @property {HTMLElement} filtersBadge Visible count on the mobile Filters button.
 * @property {HTMLElement} filtersBadgeText Screen-reader version of the count.
 */

/**
 * What the current search and filters produced.
 * @typedef {object} View
 * @property {readonly SearchEntry[]} results Stable array per query and filter set (used to detect "same results").
 * @property {readonly string[]} tokens
 * @property {string} today YYYY-MM-DD in Manila
 * @property {FilterOptions} options Stable object per filter set.
 * @property {SelectionLabels} labels
 * @property {string} placeholder Search-box hint.
 * @property {string} standardExpiryDate Shared active expiry date already announced in the banner.
 */

/** Only mention a shared expiry date when at least this share of clinics have it. */
const NOTICE_MIN_SHARE = 0.25;

/**
 * Shared active expiry date highlighted by the top banner, or '' when the banner does not
 * announce one (so cards keep showing their individual dates).
 * @param {Dominant | null} dominant
 * @param {string} today YYYY-MM-DD in Manila
 * @returns {string}
 */
export function getStandardExpiryDate(dominant, today) {
  return dominant !== null && dominant.share >= NOTICE_MIN_SHARE && dominant.date >= today
    ? dominant.date
    : '';
}

/**
 * @param {Dominant | null} dominant
 * @param {string} today YYYY-MM-DD in Manila
 * @returns {string}
 */
export function expiryNoticeText(dominant, today) {
  const shared = dominant !== null && dominant.share >= NOTICE_MIN_SHARE;
  if (!shared) {
    return 'Listings can change between PhilHealth updates. Please call ahead or check with PhilHealth to confirm their status before visiting.';
  }
  const date = formatDate(dominant.date);
  return dominant.date >= today
    ? `Most facilities are accredited through ${date}. Please call ahead or check with PhilHealth to confirm their status before visiting.`
    : `Most facilities show accreditation ending ${date}, which has passed. PhilHealth may have published a newer list, so check the source below.`;
}

// ---------------------------------------------------------------- text

/**
 * @param {object} details
 * @param {string} details.query
 * @param {number} details.total
 * @param {number} details.shown
 * @param {string} details.scope e.g. "Caloocan City", or '' for everywhere
 * @param {Filters['type']} details.type
 * @returns {string}
 */
export function statusText({ query, total, shown, scope, type }) {
  const adjective = type === 'All' ? '' : `${type.toLowerCase()} `;
  const where = scope ? ` in ${scope}` : '';
  if (total === 0) {
    return query ? `0 results for “${query}”` : '0 results';
  }
  const noun = `${adjective}${total === 1 ? 'facility' : 'facilities'}`;
  const matching = query ? ` matching “${query}”` : '';
  return shown < total
    ? `Showing ${formatCount(shown)} of ${formatCount(total)} ${noun}${where}${matching}`
    : `Showing all ${formatCount(total)} ${noun}${where}${matching}`;
}

/**
 * @typedef {object} MessageContext
 * @property {string} query
 * @property {boolean} hasLocation
 */

/**
 * @param {'error' | 'empty-search' | 'empty-filters' | 'empty'} kind
 * @param {MessageContext} context
 * @returns {string}
 */
function messageHtml(kind, { query, hasLocation }) {
  if (kind === 'error') {
    return `<p class="message__title">Couldn’t load the facility list</p>
<p>Check your internet connection, then try again.</p>
<button class="btn btn--call" type="button" data-action="retry">Try again</button>`;
  }
  if (kind === 'empty-search') {
    const searchAll = hasLocation
      ? '<button class="btn btn--call" type="button" data-action="clear-location">Search all areas</button> '
      : '';
    const clear = '<button class="btn" type="button" data-action="clear-search">Clear search</button>';
    return `<p class="message__title">Try a broader search</p>
<p>${hasLocation ? 'Try another spelling, or search all areas.' : 'Check the spelling, use fewer words, or search by barangay or city name.'}</p>
<div class="message__actions">${searchAll}${clear}</div>`;
  }
  if (kind === 'empty-filters') {
    return `<p class="message__title">No facilities match these filters</p>
<p>Try another clinic type, show expired facilities, or reset the filters.</p>
<button class="btn btn--call" type="button" data-action="reset-filters">Reset filters</button>`;
  }
  return `<p class="message__title">The facility list is empty</p>
<p>Try again later, or read the full list in PhilHealth’s PDF.</p>`;
}

/**
 * @param {string} value
 * @param {string} label
 * @param {string} selected
 * @returns {string}
 */
function optionHtml(value, label, selected) {
  const attribute = value === selected ? ' selected' : '';
  return `<option value="${escapeHtml(value)}"${attribute}>${escapeHtml(label)}</option>`;
}

/**
 * @param {readonly FilterOption[]} options
 * @param {string} selected
 * @returns {string}
 */
function optionsHtml(options, selected) {
  return options.map((option) => optionHtml(option.value, optionText(option), selected)).join('');
}

/**
 * Show a wrapped copy of long native-select values on narrow screens.
 * @param {HTMLSelectElement} select
 */
function updateReadableSelection(select) {
  const output = select.nextElementSibling;
  if (!(output instanceof HTMLOutputElement)) return;
  const selected = select.selectedOptions[0];
  const text = selected?.textContent?.trim() ?? '';
  output.textContent = text;
  output.hidden = !selected || selected.value === '' || text.length <= 14;
}

/**
 * Areas are grouped by region so the long list is easier to scan.
 * @param {readonly OptionGroup[]} groups
 * @param {string} selected
 * @returns {string}
 */
function areaOptionsHtml(groups, selected) {
  const all = optionHtml('', 'All areas', selected);
  if (groups.length === 1) return all + optionsHtml(groups[0].options, selected);
  return (
    all +
    groups
      .map((group) => `<optgroup label="${escapeHtml(group.label)}">${optionsHtml(group.options, selected)}</optgroup>`)
      .join('')
  );
}

// ---------------------------------------------------------------- renderer

/**
 * @param {Refs} refs
 */
export function createRenderer(refs) {
  /** @type {readonly SearchEntry[] | null} */
  let renderedResults = null;
  let renderedCount = 0;
  /** @type {FilterOptions | null} */
  let renderedOptions = null;

  /** @param {string} text */
  function setStatus(text) {
    // Skip identical text so screen readers aren't re-announcing the same message.
    if (refs.status.textContent !== text) refs.status.textContent = text;
  }

  /** @param {string | null} html */
  function setMessage(html) {
    refs.message.hidden = html === null;
    refs.message.innerHTML = html ?? '';
  }

  function clearList() {
    refs.list.innerHTML = '';
    renderedResults = null;
    renderedCount = 0;
  }

  /**
   * Fill in the "Updated" pill in the header and the source line in the footer from meta.
   * @param {Meta} meta
   */
  function renderMeta(meta) {
    refs.updatedPill.hidden = !meta.updated_as_of;
    refs.updatedPill.textContent = meta.updated_as_of ? `Updated ${formatUpdatedShort(meta.updated_as_of)}` : '';

    const href = typeof meta.source === 'string' && meta.source.startsWith('https://') ? meta.source : '';
    const note = document.createDocumentFragment();
    note.append('Source: ');
    if (href) {
      const link = document.createElement('a');
      link.href = href;
      link.textContent = 'PhilHealth’s list of accredited YAKAP clinics';
      note.append(link);
    } else {
      note.append('PhilHealth’s list of accredited YAKAP clinics');
    }
    note.append(meta.updated_as_of ? ` (as of ${meta.updated_as_of}). ` : '. ');
    note.append('This is an unofficial directory—please confirm with the clinic or PhilHealth before you go.');
    refs.footerSource.replaceChildren(note);
  }

  /**
   * The reminder above the results. When most listings share one expiry date it says so
   * once (instead of badging every card); otherwise it falls back to a general reminder,
   * so the "confirm before you go" message is always near the top.
   * @param {Dominant | null} dominant
   * @param {string} today
   */
  function renderExpiryNotice(dominant, today) {
     const text = expiryNoticeText(dominant, today);
     if (refs.expiryNoticeText.textContent !== text) refs.expiryNoticeText.textContent = text;
    refs.expiryNotice.hidden = false;
  }

  /**
   * Keep the filter controls in step with the state.
   * @param {Filters} filters
   * @param {FilterOptions} options
   */
  function renderFilters(filters, options) {
    if (options !== renderedOptions) {
      refs.areaSelect.innerHTML = areaOptionsHtml(options.areaGroups, filters.area);
      refs.regionSelect.innerHTML =
        optionHtml('', 'All regions', filters.region) + optionsHtml(options.regions, filters.region);
      refs.municipalitySelect.innerHTML =
        optionHtml('', 'All towns', filters.municipality) +
        optionsHtml(options.municipalities, filters.municipality);
      refs.municipalityField.hidden = !options.showMunicipality;
      renderedOptions = options;
    }
    refs.areaSelect.value = filters.area;
    refs.regionSelect.value = filters.region;
    refs.municipalitySelect.value = filters.municipality;
    updateReadableSelection(refs.areaSelect);
    updateReadableSelection(refs.regionSelect);
    updateReadableSelection(refs.municipalitySelect);
    refs.expiredCheckbox.checked = filters.includeExpired;
    for (const radio of refs.typeGroup.querySelectorAll('input[name="type"]')) {
      if (radio instanceof HTMLInputElement) radio.checked = radio.value === filters.type;
    }

    const active = countActiveFilters(filters);
    refs.resetButton.hidden = active === 0;
    refs.filtersBadge.hidden = active === 0;
    refs.filtersBadge.textContent = String(active);
    refs.filtersBadgeText.textContent = active === 0 ? '' : ` (${active} applied)`;
  }

  /**
   * Paint the current state.
   * @param {AppState} state
   * @param {View | null} view Null while loading or after an error.
   * @returns {{ firstNewItem: Element | null }} First row added by a "Show more" click, for focus.
   */
  function render(state, view) {
    const ready = state.status === 'ready' && view !== null;
    refs.moreWrap.hidden = true;
    refs.filterControls.disabled = !ready;
    refs.shareButton.hidden = !ready || view?.results.length === 0;

    if (state.status === 'loading') {
      setStatus('Loading facilities…');
      setMessage(null);
      clearList();
      refs.list.setAttribute('aria-busy', 'true');
      return { firstNewItem: null };
    }

    refs.list.setAttribute('aria-busy', 'false');

    if (!ready || !view) {
      setStatus('Couldn’t load the facility list.');
      setMessage(messageHtml('error', { query: '', hasLocation: false }));
      clearList();
      return { firstNewItem: null };
    }

    renderFilters(state.filters, view.options);
    if (refs.searchInput.placeholder !== view.placeholder) refs.searchInput.placeholder = view.placeholder;

    const query = state.query.trim();
    const scope = describeScope(view.labels);
    const hasLocation = hasLocationFilter(state.filters);
    const total = view.results.length;
    const shown = Math.min(state.visible, total);
    setStatus(statusText({ query, total, shown, scope, type: state.filters.type }));

    if (total === 0) {
      const context = { query, hasLocation };
      const kind = query ? 'empty-search' : countActiveFilters(state.filters) > 0 ? 'empty-filters' : 'empty';
      setMessage(messageHtml(kind, context));
      clearList();
      return { firstNewItem: null };
    }
    setMessage(null);

    /** @type {Element | null} */
    let firstNewItem = null;
    const rows = (/** @type {number} */ from, /** @type {number} */ to) =>
      view.results
        .slice(from, to)
        .map((entry) => renderClinicCard(entry, view.tokens, view.today, view.standardExpiryDate))
        .join('');

    if (renderedResults === view.results && shown >= renderedCount) {
      if (shown > renderedCount) {
        refs.list.insertAdjacentHTML('beforeend', rows(renderedCount, shown));
        firstNewItem = refs.list.children[renderedCount] ?? null;
      }
    } else {
      refs.list.innerHTML = rows(0, shown);
    }
    renderedResults = view.results;
    renderedCount = shown;

    const remaining = total - shown;
    refs.moreWrap.hidden = remaining <= 0;
    refs.showMore.textContent = `Show ${formatCount(Math.min(PAGE_SIZE, remaining))} more`;

    return { firstNewItem };
  }

  return { render, renderMeta, renderExpiryNotice };
}
