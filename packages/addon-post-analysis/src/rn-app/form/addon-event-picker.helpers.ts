/**
 * What the addon-event kind picker draws, and what it judges a stored id
 * against (planning#855). Same verdict rules as the node and package pickers
 * (`scope-pickers.helpers.ts`): D315 — pending and failed never claim absence;
 * D49 — a stored id stays a removable chip, and an id the registry does not
 * declare NOW is kept (the rule keeps its words and fires nothing until the
 * addon declares it again).
 */
import type { PickerItem } from './device-picker-model.js'
import type { ScopePickerState, ScopeQueryLike } from './scope-pickers.helpers.js'

/** One addon-declared event kind, as the picker lists it. */
export interface ListedAddonEventKindLike {
  readonly id: string
  readonly addonId: string
  readonly label: string
}

/** One row per declared kind, grouped under the addon that declared it. */
export function addonEventKindItems(
  kinds: readonly ListedAddonEventKindLike[],
): readonly PickerItem<string>[] {
  return kinds
    .map(
      (kind): PickerItem<string> => ({
        id: kind.id,
        name: kind.label,
        type: kind.addonId,
        detail: kind.id,
      }),
    )
    .sort((a, b) => (a.type ?? '').localeCompare(b.type ?? '') || a.name.localeCompare(b.name))
}

export function addonEventScopeState(
  query: ScopeQueryLike<readonly ListedAddonEventKindLike[]>,
): ScopePickerState<string> {
  const listState = query.data !== undefined ? 'answered' : query.isError ? 'failed' : 'pending'
  const items = query.data !== undefined ? addonEventKindItems(query.data) : []
  return {
    items,
    listState,
    fleet: { state: listState, devices: listState === 'answered' ? items : undefined },
  }
}
