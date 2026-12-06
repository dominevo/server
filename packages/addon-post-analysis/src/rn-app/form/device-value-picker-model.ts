/**
 * The device → value picker's model: selection, grouping, labels and states.
 *
 * Pure and framework-free — no React, no DOM, no web-only import — so the
 * viewer can copy the file next to its own sheet (it joins
 * `check-device-selection-in-sync` when that copy exists). Everything the
 * component decides that is not drawing lives here and is specced here.
 *
 * Rules it carries (plan "Behaviour"):
 *  - a device with ONE matching value is picked by picking the row; a device
 *    with several opens a second level;
 *  - a picked value renders as `device › value`, the value name only when the
 *    device had several; never a location, never the node;
 *  - a query that FAILED is not an empty answer (D315);
 *  - a picked device the hub does not have stays in the value (D49).
 */
import type { DeviceSearchItem, DeviceSearchResult, DeviceValueOption } from '@dominevo/types'

/** One picked value. `cap`/`path` are absent when the field wants only a device. */
export interface PickedValue {
  readonly deviceId: number
  readonly cap?: string
  readonly path?: string
}

/** How a picked row behaves: a device (or its single value) or a drill into several values. */
export type RowMode = 'pick' | 'drill'

/** Chips shown before "+N". */
export const CHIP_LIMIT = 5

export function valueKey(v: PickedValue): string {
  return `${v.deviceId}|${v.cap ?? ''}|${v.path ?? ''}`
}

export function sameValue(a: PickedValue, b: PickedValue): boolean {
  return valueKey(a) === valueKey(b)
}

/** A device-only field: values are shown but a row picks the whole device. */
export type PickKind = 'value' | 'device'

/**
 * `drill` when the device has several matching values AND the field wants a
 * value; everything else is picked straight from the row.
 */
export function rowMode(item: DeviceSearchItem, kind: PickKind): RowMode {
  return kind === 'value' && item.values.length > 1 ? 'drill' : 'pick'
}

/** What picking the row itself selects (never called for a `drill` row). */
export function pickFromRow(item: DeviceSearchItem, kind: PickKind): PickedValue {
  const only = kind === 'value' && item.values.length === 1 ? item.values[0] : undefined
  return only === undefined
    ? { deviceId: item.id }
    : { deviceId: item.id, cap: only.cap, path: only.path }
}

export function pickFromOption(item: DeviceSearchItem, option: DeviceValueOption): PickedValue {
  return { deviceId: item.id, cap: option.cap, path: option.path }
}

export function isPicked(picked: readonly PickedValue[], candidate: PickedValue): boolean {
  return picked.some((p) => sameValue(p, candidate))
}

/** How many of a device's values are picked (the badge on a drill row in multi). */
export function pickedCountOfDevice(picked: readonly PickedValue[], deviceId: number): number {
  return picked.filter((p) => p.deviceId === deviceId).length
}

/** Add the value when absent, drop it when present; never mutates. */
export function toggleValue(
  picked: readonly PickedValue[],
  candidate: PickedValue,
  maxItems?: number,
): readonly PickedValue[] {
  if (isPicked(picked, candidate)) return picked.filter((p) => !sameValue(p, candidate))
  if (maxItems !== undefined && picked.length >= maxItems) return picked
  return [...picked, candidate]
}

export function removeValue(
  picked: readonly PickedValue[],
  candidate: PickedValue,
): readonly PickedValue[] {
  return picked.filter((p) => !sameValue(p, candidate))
}

/** Chips: the first `limit`, and how many collapse into "+N". */
export function splitChips<T>(
  chips: readonly T[],
  limit: number = CHIP_LIMIT,
): { readonly shown: readonly T[]; readonly hidden: number } {
  return chips.length <= limit
    ? { shown: chips, hidden: 0 }
    : { shown: chips.slice(0, limit), hidden: chips.length - limit }
}

// ─── picked values, described ───────────────────────────────────────────

/** `ok`; `gone`: the hub has no such device; `offline`: it has, and it is unreachable. */
export type PickedStatus = 'ok' | 'gone' | 'offline'

export interface PickedDescription {
  readonly deviceId: number
  /** The device's name, or null when it is gone. */
  readonly deviceName: string | null
  /** The value's name — only when the device offers several, else null. */
  readonly valueName: string | null
  /** The live reading; null when unknown or not read (never 0). */
  readonly reading: string | null
  readonly status: PickedStatus
}

/**
 * Describe a picked value against the resolved item. `item` is `undefined`
 * while unresolved or when the device is gone — `missing` tells which: a
 * device is `gone` only when the answered resolve listed its id as missing
 * (D315: not-yet-known never looks like deleted).
 */
export function describePicked(
  picked: PickedValue,
  item: DeviceSearchItem | undefined,
  missing: ReadonlySet<number>,
): PickedDescription {
  if (item === undefined) {
    return {
      deviceId: picked.deviceId,
      deviceName: null,
      valueName: null,
      reading: null,
      status: missing.has(picked.deviceId) ? 'gone' : 'ok',
    }
  }
  const option =
    picked.cap === undefined
      ? undefined
      : item.values.find((v) => v.cap === picked.cap && v.path === picked.path)
  const wantsValueName = option !== undefined && item.values.length > 1
  const sole = item.values.length === 1 ? item.values[0] : undefined
  return {
    deviceId: picked.deviceId,
    deviceName: item.name,
    valueName: wantsValueName ? option.label : null,
    reading: (option ?? sole)?.reading ?? null,
    status: item.online === false ? 'offline' : 'ok',
  }
}

/** Resolve-by-ids answer → lookups for {@link describePicked}. */
export function indexResolved(result: DeviceSearchResult | undefined): {
  readonly byId: ReadonlyMap<number, DeviceSearchItem>
  readonly missing: ReadonlySet<number>
} {
  return {
    byId: new Map((result?.items ?? []).map((i) => [i.id, i])),
    missing: new Set(result?.missingIds ?? []),
  }
}

/** Merge pages, dropping a device an earlier page already listed. */
export function mergePages(
  pages: readonly { readonly items: readonly DeviceSearchItem[] }[],
): readonly DeviceSearchItem[] {
  const seen = new Set<number>()
  const out: DeviceSearchItem[] = []
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      out.push(item)
    }
  }
  return out
}
