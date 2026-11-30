/**
 * A translation the framework catalogs refuse (its recorded English is not the
 * English now) reads as English on the wire. That is a branch that drops work, so
 * the process that owns a logger says so once per language at startup, with the
 * count and the first keys; `@dominevo/types` has no logger of its own.
 */
import type { IScopedLogger } from '@dominevo/types'

/** Keys named in one line; the rest is a count. */
const KEYS_SHOWN = 5

export interface DroppedKey {
  readonly key: string
  readonly reason: string
}

/** Logs one line per language that has refused translations; silence means none. */
export function reportDroppedTranslations<Lang extends string>(
  logger: IScopedLogger,
  languages: readonly Lang[],
  droppedOf: (lang: Lang) => readonly DroppedKey[],
): void {
  for (const lang of languages) {
    const dropped = droppedOf(lang)
    if (dropped.length === 0) continue
    const first = dropped
      .slice(0, KEYS_SHOWN)
      .map((d) => `${d.key} (${d.reason})`)
      .join(', ')
    logger.warn(
      `framework catalog ${lang}: ${dropped.length} translation(s) refused and read as English: ${first}${dropped.length > KEYS_SHOWN ? ', …' : ''}`,
    )
  }
}
