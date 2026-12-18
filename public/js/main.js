// @ts-check
import { loadData } from './data.js';
import {
  clearLocation,
  countClinics,
  filterEntries,
  getFilterOptions,
  getSelectionLabels,
  resetFilters,
  searchPlaceholder,
  selectArea,
  selectMunicipality,
  selectRegion,
  setIncludeExpired,
  setType,
  suggestBarangayExamples,
} from './filters.js';
import { formatBarangay, todayInManila } from './format.js';
import { createRenderer, getStandardExpiryDate } from './render.js';
import { searchClinics, tokenize } from './search.js';
import { PAGE_SIZE, createInitialState, createStore } from './state.js';
import { applyUrl, buildSearch, parseUrlState } from './url.js';

/** @typedef {import('./data.js').Dataset} Dataset */
/** @typedef {import('./filters.js').Filters} Filters */
/** @typedef {import('./render.js').View} View */
/** @typedef {import('./state.js').AppState} AppState */
/** @typedef {import('./url.js').HistoryMode} HistoryMode */

const DEBOUNCE_MS = 100;
const SHARE_MESSAGE_MS = 4000;

/**
 * @template {typeof HTMLElement} T
 * @param {string} id
 * @param {T} type
 * @returns {InstanceType<T>}
 */
function requireElement(id, type) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`Page is missing #${id}.`);
  return /** @type {InstanceType<T>} */ (element);
}

/**
 * @param {() => void} callback
 * @param {number} delayMs
 */
function debounce(callback, delayMs) {
  /** @type {number | undefined} */
  let timer;
  return {
    run() {
      window.clearTimeout(timer);
      timer = window.setTimeout(callback, delayMs);
    },
    flush() {
      window.clearTimeout(timer);
      callback();
    },
  };
}

/**
 * Filters panel: a plain disclosure under the search bar on narrow screens. On wide
 * screens CSS shows it as a sidebar and hides the toggle.
 */
function initFiltersPanel() {
  const toggle = requireElement('filters-toggle', HTMLButtonElement);
  const panel = requireElement('filters-panel', HTMLElement);

  /** @param {boolean} open */
  const setOpen = (open) => {
    toggle.setAttribute('aria-expanded', String(open));
    panel.dataset.open = String(open);
  };

  toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      toggle.focus();
    }
  });
}

// ---------------------------------------------------------------- sharing

/**
 * Phones and tablets get the native share sheet. On a desktop the share sheet is more
 * confusing than helpful, so copy the link there instead.
 * @returns {boolean}
 */
function shouldUseNativeShare() {
  return typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * @param {string} text
 * @returns {Promise<boolean>} Whether the text was copied.
 */
async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
    }
  }
}

// ---------------------------------------------------------------- app

function boot() {
  const searchInput = requireElement('search-input', HTMLInputElement);
  const searchForm = requireElement('search-form', HTMLFormElement);
  const message = requireElement('message', HTMLElement);
  const showMore = requireElement('show-more', HTMLButtonElement);
  const areaSelect = requireElement('filter-area', HTMLSelectElement);
  const regionSelect = requireElement('filter-region', HTMLSelectElement);
  const municipalitySelect = requireElement('filter-municipality', HTMLSelectElement);
  const typeGroup = requireElement('filter-type', HTMLElement);
  const expiredCheckbox = requireElement('filter-expired', HTMLInputElement);
  const resetButton = requireElement('filters-reset', HTMLButtonElement);
  const shareButton = requireElement('share-button', HTMLButtonElement);
  const shareNote = requireElement('share-note', HTMLElement);
  const resultsHeading = requireElement('results-heading', HTMLElement);
  const defaultPlaceholder = searchInput.placeholder;

  const renderer = createRenderer({
    status: requireElement('status', HTMLElement),
    shareButton,
    message,
    list: requireElement('results', HTMLElement),
    moreWrap: requireElement('more-wrap', HTMLElement),
    showMore,
    updatedPill: requireElement('updated-pill', HTMLElement),
    footerSource: requireElement('footer-source', HTMLElement),
    expiryNotice: requireElement('expiry-notice', HTMLElement),
    expiryNoticeText: requireElement('expiry-notice-text', HTMLElement),
    searchInput,
    filterControls: requireElement('filters-controls', HTMLFieldSetElement),
    areaSelect,
    regionSelect,
    municipalityField: requireElement('filter-municipality-field', HTMLElement),
    municipalitySelect,
    typeGroup,
    expiredCheckbox,
    resetButton,
    filtersBadge: requireElement('filters-badge', HTMLElement),
    filtersBadgeText: requireElement('filters-badge-text', HTMLElement),
  });

  const store = createStore(createInitialState());

  /** @type {Dataset | null} */
  let dataset = null;
  let focusNewRowsAfterRender = false;

  // Each cache is rebuilt only when its inputs change, so typing re-runs the text search
  // but not the filters, and "Show more" re-runs nothing.
  /** @type {{ key: string, entries: import('./search.js').SearchEntry[] } | null} */
  let filteredCache = null;
  /** @type {{ key: string, results: View['results'], tokens: string[] } | null} */
  let resultsCache = null;
  /** @type {{ key: string, counts: import('./filters.js').LocationCounts } | null} */
  let countsCache = null;
  /** @type {{ key: string, options: View['options'], labels: View['labels'] } | null} */
  let optionsCache = null;
  /** @type {Map<string, string[]>} */
  const examplesCache = new Map();

  /**
   * @param {Dataset} data
   * @param {string} area
   * @returns {string[]}
   */
  function barangayExamples(data, area) {
    let examples = examplesCache.get(area);
    if (!examples) {
      examples = suggestBarangayExamples(data.entries, area).map(formatBarangay);
      examplesCache.set(area, examples);
    }
    return examples;
  }

  /**
   * @param {AppState} state
   * @returns {View | null}
   */
  function deriveView(state) {
    if (!dataset || state.status !== 'ready') return null;
    const today = todayInManila();
    const { filters } = state;
    const filterKey = `${JSON.stringify(filters)}|${today}`;

    if (!filteredCache || filteredCache.key !== filterKey) {
      filteredCache = { key: filterKey, entries: filterEntries(dataset.entries, filters, today) };
    }
    const resultsKey = `${state.query}\u0001${filterKey}`;
    if (!resultsCache || resultsCache.key !== resultsKey) {
      resultsCache = {
        key: resultsKey,
        results: searchClinics(filteredCache.entries, state.query),
        tokens: tokenize(state.query),
      };
    }

    const countsKey = `${filters.type}|${filters.includeExpired}|${today}`;
    if (!countsCache || countsCache.key !== countsKey) {
      countsCache = { key: countsKey, counts: countClinics(dataset.entries, filters, today) };
    }
    if (!optionsCache || optionsCache.key !== filterKey) {
      optionsCache = {
        key: filterKey,
        options: getFilterOptions(dataset.tree, countsCache.counts, filters),
        labels: getSelectionLabels(dataset.tree, filters),
      };
    }

    const examples = filters.area ? barangayExamples(dataset, filters.area) : [];
    return {
      results: resultsCache.results,
      tokens: resultsCache.tokens,
      today,
      options: optionsCache.options,
      labels: optionsCache.labels,
      placeholder: searchPlaceholder(optionsCache.labels.area, examples, defaultPlaceholder),
      standardExpiryDate: getStandardExpiryDate(dataset.dominantExpiry, today),
    };
  }

  function paint() {
    const state = store.getState();
    const view = deriveView(state);
    const { firstNewItem } = renderer.render(state, view);
    if (dataset && view) renderer.renderExpiryNotice(dataset.dominantExpiry, view.today);

    if (focusNewRowsAfterRender) {
      focusNewRowsAfterRender = false;
      const heading = firstNewItem?.querySelector('h3');
      if (heading instanceof HTMLElement) heading.focus();
    }
  }

  store.subscribe(paint);

  // ------------------------------------------------------------ address bar

  /** @param {HistoryMode} mode */
  function syncUrl(mode) {
    if (!dataset) return;
    const { query, filters } = store.getState();
    applyUrl(window.history, window.location, buildSearch(query, filters, dataset.tree), mode);
  }

  /**
   * Make the page match the address bar: on first load and on Back/Forward.
   * @param {Partial<AppState>} [extra]
   */
  function applyUrlState(extra = {}) {
    if (!dataset) return;
    const { query, filters } = parseUrlState(window.location.search, dataset.tree);
    searchInput.value = query;
    store.setState({ ...extra, query, filters, visible: PAGE_SIZE });
  }

  // ------------------------------------------------------------ changes

  /**
   * @param {(filters: Filters) => Filters} update
   * @param {HistoryMode} [mode]
   */
  function updateFilters(update, mode = 'push') {
    const previous = store.getState().filters;
    const next = update(previous);
    if (next === previous) return;
    store.setState({ filters: next, visible: PAGE_SIZE });
    syncUrl(mode);
  }

  const applyQuery = () => {
    if (store.getState().query === searchInput.value) return;
    store.setState({ query: searchInput.value, visible: PAGE_SIZE });
    syncUrl('replace'); // typing must not add a history entry per keystroke
  };
  const debouncedApplyQuery = debounce(applyQuery, DEBOUNCE_MS);

  async function load() {
    store.setState({ status: 'loading', error: '' });
    try {
      dataset = await loadData();
      resultsCache = null;
      filteredCache = null;
      renderer.renderMeta(dataset.meta);
      applyUrlState({ status: 'ready' });
    } catch (error) {
      console.error('Loading the clinic list failed:', error);
      store.setState({
        status: 'error',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  // ------------------------------------------------------------ sharing

  /** @type {number | undefined} */
  let shareNoteTimer;

  /** @param {string} text */
  function showShareNote(text) {
    shareNote.textContent = text;
    window.clearTimeout(shareNoteTimer);
    shareNoteTimer = window.setTimeout(() => {
      shareNote.textContent = '';
    }, SHARE_MESSAGE_MS);
  }

  async function shareCurrentSearch() {
    const url = window.location.href;
    if (shouldUseNativeShare()) {
      try {
        await navigator.share({ title: document.title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return; // closed the share sheet
        // Any other failure: fall through to copying the link.
      }
    }
    showShareNote(
      (await copyToClipboard(url))
        ? 'Link copied to the clipboard.'
        : 'Couldn’t copy automatically. Copy the link from your browser’s address bar.',
    );
  }

  // ------------------------------------------------------------ events

  searchInput.addEventListener('input', () => debouncedApplyQuery.run());
  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    debouncedApplyQuery.flush();
    searchInput.blur(); // closes the on-screen keyboard so the results are visible
  });

  showMore.addEventListener('click', () => {
    focusNewRowsAfterRender = true;
    store.setState((previous) => ({ visible: previous.visible + PAGE_SIZE }));
  });

  areaSelect.addEventListener('change', () => {
    updateFilters((filters) => selectArea(dataset?.tree ?? [], filters, areaSelect.value));
  });
  regionSelect.addEventListener('change', () => {
    updateFilters((filters) => selectRegion(dataset?.tree ?? [], filters, regionSelect.value));
  });
  municipalitySelect.addEventListener('change', () => {
    updateFilters((filters) => selectMunicipality(dataset?.tree ?? [], filters, municipalitySelect.value));
  });
  typeGroup.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.name === 'type') {
      const { value } = event.target;
      updateFilters((filters) => setType(filters, value));
    }
  });
  expiredCheckbox.addEventListener('change', () => {
    updateFilters((filters) => setIncludeExpired(filters, expiredCheckbox.checked));
  });
  resetButton.addEventListener('click', () => {
    updateFilters(resetFilters);
    areaSelect.focus(); // the Reset button hides itself, so keep keyboard focus nearby
  });

  message.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    const action = target instanceof HTMLElement ? target.dataset.action : '';
    if (action === 'retry') {
      void load();
    } else if (action === 'clear-search') {
      searchInput.value = '';
      applyQuery();
      searchInput.focus();
    } else if (action === 'clear-location') {
      updateFilters(clearLocation);
      resultsHeading.focus(); // the button that was clicked is gone after re-rendering
    } else if (action === 'reset-filters') {
      updateFilters(resetFilters);
      resultsHeading.focus();
    }
  });

  shareButton.addEventListener('click', () => void shareCurrentSearch());
  window.addEventListener('popstate', () => applyUrlState());

  initFiltersPanel();
  void load();
}

boot();
