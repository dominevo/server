import { type ConfigOption, tolerantSearch } from '@dominevo/types'

/**
 * Pure filter/partition helpers for the searchable multi-select field.
 *
 * The searchable multi-select replaces the flat wall of chips for
 * large option sets (e.g. a list that enumerates every cluster device). A
 * device is found by its name, its numeric id (the option value) or its location
 * (folded into the label as `Name (Location)` by the server contribution).
 *
 * Everything here is pure so it can be unit-tested without rendering.
 */

/** Number of options at/above which a multiselect switches to the searchable UI. */
export const SEARCHABLE_MULTISELECT_MIN_OPTIONS = 8

/**
 * Filter options by a free-text query with the search every selection component
 * shares (`tolerantSearch`), best match first: by the label, the description or
 * the value. An empty query returns every option, in order.
 */
export function filterOptions(
  options: readonly ConfigOption[],
  query: string,
): readonly ConfigOption[] {
  return tolerantSearch(options, query, (opt) => ({
    name: opt.label,
    details: [opt.description],
    codes: [opt.value],
  }))
}

/**
 * Split options into the currently-selected set (in the SELECTION order,
 * so chips stay stable while the user searches) and the rest. Selected
 * values with no matching option are surfaced as synthetic options whose
 * label falls back to the raw value — a stale id still shows as a
 * removable chip rather than silently vanishing.
 */
export function partitionSelected(
  options: readonly ConfigOption[],
  selected: readonly string[],
): {
  readonly selectedOptions: readonly ConfigOption[]
  readonly unselected: readonly ConfigOption[]
} {
  const byValue = new Map(options.map((o) => [o.value, o]))
  const selectedSet = new Set(selected)
  const selectedOptions = selected.map(
    (v): ConfigOption => byValue.get(v) ?? { value: v, label: v },
  )
  const unselected = options.filter((o) => !selectedSet.has(o.value))
  return { selectedOptions, unselected }
}

/**
 * Does this field warrant the searchable UI? True for a `multiselect`
 * whose option count reaches the threshold — small sets keep the compact
 * flat-chip toggle rendered by the shared ui-library field.
 */
export function shouldUseSearchableMultiSelect(optionCount: number): boolean {
  return optionCount >= SEARCHABLE_MULTISELECT_MIN_OPTIONS
}
