/**
 * Which translations of a framework catalog (`caps`, `vocab`) may be served (D1112).
 *
 * A translation is served only when `sources[key]` is the hash of the English
 * text it was translated from. A stale one (the English moved on), one without a
 * sources entry, and one whose key the English file no longer has are all
 * dropped: English is served instead. Pure; the registry and the Node loader both call it.
 */
import type { CatalogFile } from './translation.js'
import { sourceHash } from './source-hash.js'

export type DroppedReason = 'stale' | 'no-source' | 'orphan'

export interface DroppedTranslation {
  readonly key: string
  readonly reason: DroppedReason
}

export interface FreshTranslations {
  readonly kept: CatalogFile
  readonly dropped: readonly DroppedTranslation[]
}

export function freshTranslations(
  en: CatalogFile,
  translated: CatalogFile,
  sources: CatalogFile,
): FreshTranslations {
  const kept: Record<string, string> = {}
  const dropped: DroppedTranslation[] = []
  for (const [key, text] of Object.entries(translated)) {
    const english = en[key]
    const recorded = sources[key]
    if (english === undefined) dropped.push({ key, reason: 'orphan' })
    else if (recorded === undefined) dropped.push({ key, reason: 'no-source' })
    else if (recorded !== sourceHash(english)) dropped.push({ key, reason: 'stale' })
    else kept[key] = text
  }
  return { kept, dropped }
}
