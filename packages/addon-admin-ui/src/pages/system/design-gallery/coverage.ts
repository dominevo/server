/**
 * Which catalogue components the gallery owes a drawing (planning#1208).
 *
 * The list comes from `docs/reference/ui-components.json`, the generated
 * catalogue of the library's exports; nothing here names a component to draw.
 * A component with no entry and no line in `gallery-pending.json` fails the
 * coverage spec, naming it.
 */
export interface CatalogueEntryLike {
  readonly name: string
  readonly kind: string
  readonly area: string
}

/** Areas whose components are visible surfaces; contexts, hotkeys and theme are wiring. */
const DRAWN_AREAS: ReadonlySet<string> = new Set(['primitives', 'composites', 'selector', 'root'])

/** Why a catalogue component is not owed a drawing, or null when it is. */
// i18n-ignore-start: developer-facing reasons, never shown to an operator
export function exemptReason(entry: CatalogueEntryLike): string | null {
  if (entry.kind !== 'component' || !DRAWN_AREAS.has(entry.area)) return 'not a visible surface'
  if (entry.name.endsWith('Provider')) return 'a provider draws nothing'
  if (entry.name.startsWith('Connected')) return 'reads live device data from the hub'
  return null
}
// i18n-ignore-end

export function requiredNames(entries: readonly CatalogueEntryLike[]): readonly string[] {
  return entries
    .filter((entry) => exemptReason(entry) === null)
    .map((entry) => entry.name)
    .sort()
}
