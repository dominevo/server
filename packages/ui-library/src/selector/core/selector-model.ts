import { fuzzyMatch } from '../../composites/fuzzy-match'
import type { SelectorEmptyMeans, SelectorHeaderAction, SelectorOption } from './selector-types'

/** Number of options at/above which search is shown by default. */
export const SELECTOR_SEARCH_MIN_OPTIONS = 8

/** Lower-case and drop diacritics, so "cafe" finds "Café" (`fuzzyMatch` alone folds case only). */
function foldAccents(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

/** Does one word of the query hit the option's folded text (plain, or ignoring hyphens/spaces)? */
function tokenHits(token: string, haystack: string): boolean {
  return haystack.includes(token) || fuzzyMatch(token, haystack)
}

function optionMatches(option: SelectorOption, tokens: readonly string[]): boolean {
  const haystack = foldAccents(
    [option.value, option.label, option.detail]
      .filter((t): t is string => typeof t === 'string' && t.length > 0)
      .join(' '),
  ).toLowerCase()
  return tokens.every((t) => tokenHits(t, haystack))
}

/**
 * Filter by a free-text query (fuzzy, accent-insensitive). Every word of the
 * query must hit the option's value, label or detail (AND, any order), as the
 * old OptionSelect filter did. An empty query returns the same array. A parent stays when it or a child matches; it then
 * carries only the matching children, unless the parent itself matched.
 */
export function filterSelectorOptions(
  options: readonly SelectorOption[],
  query: string,
): readonly SelectorOption[] {
  const tokens = foldAccents(query).toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return options
  const out: SelectorOption[] = []
  for (const option of options) {
    if (optionMatches(option, tokens)) {
      out.push(option)
      continue
    }
    const children = option.children?.filter((child) => optionMatches(child, tokens))
    if (children !== undefined && children.length > 0) out.push({ ...option, children })
  }
  return out
}

export interface SearchableFlags {
  /** A creatable selector needs the box to type the new value into. */
  readonly creatable?: boolean
  /** An async source is searched on the server, so the box is always there. */
  readonly asyncSource?: boolean
}

/**
 * Search shows at 8 options or more, for a creatable or async selector; an
 * explicit flag wins (the superset of the old `resolveSearchable`).
 */
export function isSearchable(
  optionCount: number,
  override: boolean | 'auto' | undefined,
  flags: SearchableFlags = {},
): boolean {
  if (typeof override === 'boolean') return override
  return (
    flags.asyncSource === true ||
    flags.creatable === true ||
    optionCount >= SELECTOR_SEARCH_MIN_OPTIONS
  )
}

/** Toggle a value in a multi selection; adding past `maxItems` is refused, removing never is. */
export function toggleSelectorValue(
  selected: readonly string[],
  value: string,
  maxItems?: number,
): readonly string[] {
  if (selected.includes(value)) return selected.filter((v) => v !== value)
  if (maxItems !== undefined && selected.length >= maxItems) return selected
  return [...selected, value]
}

/** The trigger text: the label, with the count once something is ticked ("Cameras · 3"). */
export function selectorSummary(label: string, selectedCount: number): string {
  return selectedCount > 0 ? `${label} · ${selectedCount}` : label
}

/**
 * The one header action, named for what an empty selection means: All
 * (pressed while nothing is ticked) for a filter, Clear (only when something
 * is ticked) for a pick list.
 */
export function selectorHeaderAction(
  emptyMeans: SelectorEmptyMeans,
  selectedCount: number,
): SelectorHeaderAction | null {
  if (emptyMeans === 'all') return { kind: 'all', pressed: selectedCount === 0 }
  return selectedCount > 0 ? { kind: 'clear' } : null
}

/**
 * Selected rows first, in selection order, then the rest. A selected value
 * with no option is surfaced with its raw value as label.
 */
export function partitionSelected(
  options: readonly SelectorOption[],
  selected: readonly string[],
): {
  readonly selectedOptions: readonly SelectorOption[]
  readonly rest: readonly SelectorOption[]
} {
  const byValue = new Map(options.map((o) => [o.value, o]))
  const selectedSet = new Set(selected)
  return {
    selectedOptions: selected.map((v): SelectorOption => byValue.get(v) ?? { value: v, label: v }),
    rest: options.filter((o) => !selectedSet.has(o.value)),
  }
}

/** A selector with fewer than two options is not rendered. */
export function shouldRenderSelector(optionCount: number): boolean {
  return optionCount > 1
}

/** The "Use «query»" row: creatable, a non-empty draft, and no option already named like it. */
export function shouldShowCreateRow(
  creatable: boolean,
  query: string,
  options: readonly SelectorOption[],
): boolean {
  const draft = query.trim().toLowerCase()
  if (!creatable || draft.length === 0) return false
  return !options.some((o) => o.value.toLowerCase() === draft || o.label.toLowerCase() === draft)
}
