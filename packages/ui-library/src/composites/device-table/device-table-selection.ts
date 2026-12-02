/**
 * Selection over the FILTERED rows of a device table. `DataTable`'s header box
 * only acts on the page on screen; a bulk action over "everything the filter
 * leaves" needs these.
 */

export interface FilteredSelectionState {
  readonly selectedCount: number
  readonly all: boolean
}

/** How many of the filtered keys are selected, and whether that is all of them. */
export function filteredSelectionState(
  selected: ReadonlySet<string>,
  filteredKeys: readonly string[],
): FilteredSelectionState {
  const selectedCount = filteredKeys.filter((key) => selected.has(key)).length
  return { selectedCount, all: filteredKeys.length > 0 && selectedCount === filteredKeys.length }
}

/** Add every filtered key; keys the filter hides keep their state. */
export function selectFiltered(
  selected: ReadonlySet<string>,
  filteredKeys: readonly string[],
): ReadonlySet<string> {
  const next = new Set(selected)
  for (const key of filteredKeys) next.add(key)
  return next
}

/** Remove every filtered key; keys the filter hides keep their state. */
export function deselectFiltered(
  selected: ReadonlySet<string>,
  filteredKeys: readonly string[],
): ReadonlySet<string> {
  const next = new Set(selected)
  for (const key of filteredKeys) next.delete(key)
  return next
}
