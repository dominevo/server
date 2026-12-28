/** The native entries, and how they compare with the pictures a render run wrote. */
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { type CatalogueEntry, duplicatesIn } from './model.js'
import { NOTIFICATION_SPECS } from './native-notification.js'
import { PHONE_SPECS } from './native-phone.js'
import { entriesOfSpec } from './native-specs.js'
import { WATCH_SPECS } from './native-watch.js'

export const NATIVE_ENTRIES: readonly CatalogueEntry[] = [
  ...PHONE_SPECS,
  ...WATCH_SPECS,
  ...NOTIFICATION_SPECS,
].flatMap(entriesOfSpec)

/** Every `.png` under `dir`, as the manifest names them: `levels/device-large-dark`. */
export function picturesIn(dir: string): readonly string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.png'))
    .map((file) => file.slice(0, -'.png'.length).split(path.sep).join('/'))
    .toSorted()
}

export interface NativeDifference {
  /** Drawn by the render tests, and in no entry. */
  readonly missing: readonly string[]
  /** In an entry, and the render tests do not draw it any more. */
  readonly gone: readonly string[]
  /** In two entries. */
  readonly twice: readonly string[]
}

export function nativeDifference(
  drawn: readonly string[],
  entries: readonly CatalogueEntry[] = NATIVE_ENTRIES,
): NativeDifference {
  const named = entries.flatMap(({ pictures }) => pictures.map(({ name }) => name))
  const namedSet = new Set(named)
  const drawnSet = new Set(drawn)
  return {
    missing: drawn.filter((name) => !namedSet.has(name)),
    gone: named.filter((name) => !drawnSet.has(name)),
    twice: duplicatesIn(named),
  }
}
