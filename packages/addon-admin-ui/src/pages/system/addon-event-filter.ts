/**
 * The addon-event kind filter of the events view (planning#855): which declared
 * kinds the stream shows once it follows `addon.event`. The selection is a list
 * of `<addonId>/<kind>` ids, kept in the URL; an empty list means every kind.
 */
import type { ListedAddonEventKind } from '@dominevo/types'
import { EventCategory, qualifyAddonEventKind, vocabTextFor, type Locale } from '@dominevo/types'
import type { OptionSelectOption } from '@dominevo/ui-library'

export const EVENTS_ADDON_KINDS_PARAM = 'addonKinds'

/** The `?addonKinds=` value as a list of qualified kind ids; empty when absent. */
export function parseAddonKindsParam(raw: string | null): readonly string[] {
  return (raw ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')
}

/**
 * One option per declared kind, listed under its addon, labelled as declared: the
 * label's catalog entry in the admin language, else its English.
 */
export function addonEventKindOptions(
  kinds: readonly ListedAddonEventKind[],
  locale: Locale,
): readonly OptionSelectOption[] {
  return kinds
    .map(
      (k): OptionSelectOption => ({
        value: qualifyAddonEventKind(k.addonId, k.kind),
        label: vocabTextFor(locale).text(k.label),
        group: k.addonId,
      }),
    )
    .toSorted(
      (a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.label.localeCompare(b.label),
    )
}

/** The slice of a stream entry the filter reads. */
export interface AddonFilterEntry {
  readonly category: string
  readonly source: { readonly type: string; readonly addonId?: string }
  readonly data: Record<string, unknown>
}

/** An addon event passes when its `<addonId>/<kind>` is selected; any other event always passes. */
export function matchesAddonEventSelection(
  entry: AddonFilterEntry,
  selected: readonly string[],
): boolean {
  if (selected.length === 0 || entry.category !== EventCategory.AddonEvent) return true
  const kind = entry.data['kind']
  const addonId = entry.source.addonId
  if (typeof kind !== 'string' || addonId === undefined) return false
  return selected.includes(qualifyAddonEventKind(addonId, kind))
}
