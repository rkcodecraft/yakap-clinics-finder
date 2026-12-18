// @ts-check
import { createDefaultFilters } from './filters.js';

/** @typedef {import('./filters.js').Filters} Filters */

/** How many results appear at first and with each "Show more" click. */
export const PAGE_SIZE = 50;

/** @typedef {'loading' | 'ready' | 'error'} LoadStatus */

/**
 * @typedef {object} AppState
 * @property {LoadStatus} status
 * @property {string} error Message for the error state; empty otherwise.
 * @property {string} query Text in the search box.
 * @property {Filters} filters Location, type and expiry filters.
 * @property {number} visible How many results to show.
 */

/** @returns {AppState} */
export function createInitialState() {
  return { status: 'loading', error: '', query: '', filters: createDefaultFilters(), visible: PAGE_SIZE };
}

/**
 * A tiny store: one state object, replaced (never mutated) on every update.
 * @param {AppState} initialState
 */
export function createStore(initialState) {
  let state = initialState;
  /** @type {Set<(state: AppState, previous: AppState) => void>} */
  const listeners = new Set();

  return {
    /** @returns {AppState} */
    getState() {
      return state;
    },

    /**
     * @param {Partial<AppState> | ((previous: AppState) => Partial<AppState>)} update
     */
    setState(update) {
      const previous = state;
      const patch = typeof update === 'function' ? update(previous) : update;
      state = { ...previous, ...patch };
      for (const listener of listeners) listener(state, previous);
    },

    /**
     * @param {(state: AppState, previous: AppState) => void} listener
     * @returns {() => void} Unsubscribe function.
     */
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
