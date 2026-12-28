import type { DiscoveredChildDevice } from '@dominevo/types'

/**
 * The adopt list is paginated CLIENT-side: the whole candidate set is read in one request (the
 * large case is a flat per-entity granularity, several thousand rows; the cap allows 20000).
 */
export const ADOPT_FETCH_ALL_PAGE_SIZE = 20000

/**
 * The searchable texts of an adoption candidate.
 *
 * Emulates Home Assistant's device-table search, which matches across the
 * device name, model, manufacturer, integration, and area — not just the
 * friendly name. A device named "Robot piano terra" (no "dreame" in the
 * name) is still found by searching "dreame" / "dreametech" / "r2538z" /
 * "dreame_vacuum" because its model / manufacturer / integration metadata
 * is among these texts.
 *
 * One text per field: a serial or a model number is found by a piece of it
 * only on its own (`fieldsOfTexts`). Undefined metadata fields are skipped.
 */
export function candidateSearchTexts(candidate: DiscoveredChildDevice): readonly string[] {
  const metadata = candidate.metadata
  const parts: readonly (string | undefined)[] = [
    candidate.name,
    candidate.childNativeId,
    metadata.model,
    metadata.manufacturer,
    metadata.integration,
    metadata.externalLocation,
  ]
  return parts.filter((part): part is string => typeof part === 'string' && part.length > 0)
}
