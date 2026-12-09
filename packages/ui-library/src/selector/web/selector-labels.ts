import type { SelectorLabels } from '../core/selector-types'

/** English defaults: this package has no i18n, a host passes `labels` to translate. */
export const DEFAULT_SELECTOR_LABELS: SelectorLabels = {
  all: 'All',
  clear: 'Clear',
  done: 'Done',
  searchPlaceholder: 'Search…',
  noMatches: 'No matches',
  loading: 'Loading…',
  failed: 'Could not load',
  retry: 'Retry',
}

/** Strings of the date and datetime bodies; month and weekday names come from `Intl`. */
export interface SelectorDateLabels {
  readonly allDates: string
  readonly back: string
  readonly previous: string
  readonly next: string
  readonly hour: string
  readonly minute: string
}

export const DEFAULT_SELECTOR_DATE_LABELS: SelectorDateLabels = {
  allDates: 'All dates',
  back: 'Back',
  previous: 'Previous',
  next: 'Next',
  hour: 'Hour',
  minute: 'Minute',
}
