/**
 * The `OptionSelect` option shape and its few adapters onto the shared
 * selector core (`selector/core/selector-model`): filtering, partitioning and
 * the search / create rules all live there, once.
 */
import {
  SELECTOR_SEARCH_MIN_OPTIONS,
  filterSelectorOptions,
  isSearchable,
  partitionSelected as partitionSelectorOptions,
  shouldShowCreateRow,
} from '../../selector/core/selector-model'
import type { SelectorOption } from '../../selector/core/selector-types'

export type OptionSelectOption = {
  value: string
  label: string
  description?: string
  iconUrl?: string
  iconId?: string
  disabled?: boolean
  badge?: string
  /**
   * Heading this option is listed under. Options of one group are expected
   * together (the list keeps its order); a heading is drawn where the group
   * changes.
   */
  group?: string
}

/** Number of options at/above which search is enabled by default (unless creatable). */
export const OPTION_SELECT_SEARCH_MIN_OPTIONS: number = SELECTOR_SEARCH_MIN_OPTIONS

function toSelectorOption(option: OptionSelectOption): SelectorOption {
  return {
    value: option.value,
    label: option.label,
    ...(option.description !== undefined ? { detail: option.description } : {}),
    ...(option.disabled === true ? { disabled: true } : {}),
  }
}

/**
 * Filter by a free-text query (the core filter, best match first). Options under
 * headings stay under them, in the order of the headings: only the options of one
 * heading are ranked. Empty query: the same array.
 */
export function filterOptions(
  options: readonly OptionSelectOption[],
  query: string,
): readonly OptionSelectOption[] {
  if (query.trim().length === 0) return options
  const originals = new Map(options.map((o) => [toSelectorOption(o), o]))
  const ranked = filterSelectorOptions([...originals.keys()], query).flatMap((o) => {
    const original = originals.get(o)
    return original === undefined ? [] : [original]
  })
  const headings = [...new Set(options.map((o) => o.group))]
  if (headings.length < 2) return ranked
  return headings.flatMap((group) => ranked.filter((o) => o.group === group))
}

/** Selected options (selection order, unknown values surfaced with their raw value) and the rest. */
export function partitionSelected(
  options: readonly OptionSelectOption[],
  selected: readonly string[],
): {
  readonly selectedOptions: readonly OptionSelectOption[]
  readonly unselected: readonly OptionSelectOption[]
} {
  const byValue = new Map(options.map((o) => [o.value, o]))
  const { rest } = partitionSelectorOptions(options.map(toSelectorOption), selected)
  const restValues = new Set(rest.map((o) => o.value))
  return {
    selectedOptions: selected.map(
      (v): OptionSelectOption => byValue.get(v) ?? { value: v, label: v },
    ),
    unselected: options.filter((o) => restValues.has(o.value)),
  }
}

export function resolveSearchable(
  optionCount: number,
  creatable: boolean,
  searchable: boolean | undefined,
): boolean {
  return isSearchable(optionCount, searchable, { creatable })
}

/** Trimmed non-empty draft from the search box, or null when absent. */
export function draftFromQuery(query: string): string | null {
  const trimmed = query.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** True when an existing catalog option already represents this draft (value or label, case-insensitive). */
export function catalogHasDraft(options: readonly OptionSelectOption[], draft: string): boolean {
  const lower = draft.toLowerCase()
  return options.some((o) => o.value.toLowerCase() === lower || o.label.toLowerCase() === lower)
}

/**
 * The footer “Add new…” action shows only when creatable AND the caller gave
 * `onCreateRequest`; free-form create already works through the “Use «query»” row.
 */
export function shouldShowAddNewFooter(creatable: boolean, hasCreateRequest: boolean): boolean {
  return creatable && hasCreateRequest
}

/** The “Use «query»” commit row: creatable, a non-empty draft, no option already named like it. */
export function shouldShowUseQueryRow(
  creatable: boolean,
  query: string,
  options: readonly OptionSelectOption[],
): boolean {
  return shouldShowCreateRow(creatable, query, options.map(toSelectorOption))
}
