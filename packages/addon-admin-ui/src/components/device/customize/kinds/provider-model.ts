/**
 * The provider choice of a device's capability, as rows of the Customize table
 * (planning#815 P1b). It stores NOTHING (D62): the choice is the activation
 * `deviceManager.setWrapperActive` writes, read back through `getBindings`.
 * A row exists only where the operator has a choice: a wrapper that can serve
 * the cap. A collection source is never a row, `setWrapperActive` refuses it.
 */
import { type DeviceBindingEntry, isWrapperBinding } from '@dominevo/types'

/** The choice id of "no wrapper": the native provider, or off when the device has none. */
export const NO_WRAPPER = 'none'

export interface BindableCap {
  readonly capName: string
  readonly wrappers: readonly string[]
}

export interface ProviderChoice {
  /** `NO_WRAPPER` or the wrapper's addon id. */
  readonly id: string
}

export interface ProviderRow {
  readonly capName: string
  /** `NO_WRAPPER` while the native provider serves the cap (or nothing does), else the wrapper's addon id. */
  readonly activeId: string
  readonly nativeAddonId: string
  readonly providerAddonId: string
  readonly providerNodeId: string
  readonly choices: readonly ProviderChoice[]
}

export interface ProviderWrite {
  readonly capName: string
  readonly wrapperAddonId: string
  readonly active: boolean
}

/** The draft: capName to the choice id the operator picked. */
export type ProviderDraft = Readonly<Record<string, string>>

/** A pick and the provider it was made against. */
export interface ProviderPick {
  readonly choiceId: string
  readonly base: string
}
export type ProviderPicks = Readonly<Record<string, ProviderPick>>

/** The picks still made against the provider each row serves now; the rest were overtaken. */
export function settledPicks(rows: readonly ProviderRow[], picks: ProviderPicks): ProviderPicks {
  const activeByCap = new Map(rows.map((row) => [row.capName, row.activeId] as const))
  return Object.fromEntries(
    Object.entries(picks).filter(([cap, pick]) => activeByCap.get(cap) === pick.base),
  )
}

export function providerRows(
  entries: readonly DeviceBindingEntry[],
  bindable: readonly BindableCap[],
): readonly ProviderRow[] {
  const wrappersByCap = new Map(bindable.map((cap) => [cap.capName, cap.wrappers] as const))
  const entryByCap = new Map(entries.map((entry) => [entry.capName, entry] as const))
  const capNames = new Set([...wrappersByCap.keys(), ...entryByCap.keys()])
  const rows: ProviderRow[] = []
  for (const capName of capNames) {
    const entry = entryByCap.get(capName)
    if (entry?.collectionSource === true) continue
    const wrapped = entry !== undefined && isWrapperBinding(entry)
    const activeId = wrapped ? entry.providerAddonId : NO_WRAPPER
    const wrappers = wrappersByCap.get(capName) ?? []
    const offered = wrapped && !wrappers.includes(activeId) ? [...wrappers, activeId] : wrappers
    if (offered.length === 0) continue
    rows.push({
      capName,
      activeId,
      nativeAddonId: entry?.nativeAddonId ?? '',
      providerAddonId: entry?.providerAddonId ?? '',
      providerNodeId: entry?.providerNodeId ?? '',
      choices: [{ id: NO_WRAPPER }, ...offered.map((id) => ({ id }))],
    })
  }
  return rows.toSorted((a, b) => a.capName.localeCompare(b.capName))
}

/** The `setWrapperActive` calls Save sends: one per row whose pick differs from what is stored. */
export function planProviderWrites(
  rows: readonly ProviderRow[],
  draft: ProviderDraft,
): readonly ProviderWrite[] {
  return rows.flatMap((row): ProviderWrite[] => {
    const picked = draft[row.capName]
    if (picked === undefined || picked === row.activeId) return []
    return picked === NO_WRAPPER
      ? [{ capName: row.capName, wrapperAddonId: row.activeId, active: false }]
      : [{ capName: row.capName, wrapperAddonId: picked, active: true }]
  })
}
