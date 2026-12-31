/** Looks into a dashboard document nobody has parsed (planning#765). No rule lives here. */
import { type JsonWeightLimit, jsonWeightUpTo } from './json-carried.js'

export const DASHBOARD_ID_PATTERN: RegExp = /^[a-z0-9]{8,24}$/

function member(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

function listIn(value: unknown, key: string): readonly unknown[] {
  const found = member(value, key)
  return Array.isArray(found) ? found : []
}

/**
 * The page to name in a document that is too heavy; `null` when none has a legal id. All pages
 * share one count of keys: when it runs out, or a page cannot be weighed, the heaviest is not known
 * and none is named.
 */
export function heaviestRawPageId(
  content: unknown,
  mostPages: number,
  limit: JsonWeightLimit,
): string | null {
  let heaviest: { readonly id: string; readonly weight: number } | null = null
  let keys = limit.keys
  for (const page of listIn(content, 'pages').slice(0, mostPages)) {
    const id = member(page, 'id')
    if (typeof id !== 'string' || !DASHBOARD_ID_PATTERN.test(id)) continue
    const weighed = jsonWeightUpTo(page, { bytes: limit.bytes, keys })
    if (weighed.over === 'keys' || weighed.over === 'foreign') return null
    keys -= weighed.keys
    if (heaviest === null || weighed.bytes > heaviest.weight) {
      heaviest = { id, weight: weighed.bytes }
    }
  }
  return heaviest?.id ?? null
}

export interface RawCount {
  /** Pages, sections, widgets, chips, and the places of sections and widgets in the known layouts. */
  readonly entries: number
  readonly devices: number
}

/** Only for a document whose size is already bounded: it opens every list. */
export function countRaw(content: unknown, breakpoints: readonly string[]): RawCount {
  const pages = listIn(content, 'pages')
  const sections = pages.flatMap((page) => listIn(page, 'sections'))
  const widgets = sections.flatMap((section) => listIn(section, 'widgets'))
  const chips = pages.flatMap((page) => listIn(page, 'chips'))
  const placed = pages.flatMap((page) =>
    breakpoints.flatMap((name) => listIn(member(member(page, 'layouts'), name), 'sections')),
  )
  const items = placed.reduce<number>((sum, pos) => sum + listIn(pos, 'widgets').length, 0)
  return {
    entries: pages.length + sections.length + widgets.length + chips.length + placed.length + items,
    devices:
      [...widgets, ...chips].reduce<number>((sum, one) => sum + listIn(one, 'devices').length, 0) +
      widgets.filter((one) => typeof member(member(one, 'second'), 'device') === 'number').length,
  }
}
