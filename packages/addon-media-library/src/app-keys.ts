/**
 * The application keys a published build carries: `dist/app-keys.json`, written at publish time by
 * `scripts/ci/write-app-keys.mjs`. The file is never committed; a build from a checkout has none.
 */
import { readFileSync } from 'node:fs'
import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'

const AppKeysSchema = z.object({ opensubtitles: z.string().min(1) })

/** The subtitle service's key, or `null` when this build carries none. The content never reaches a log. */
export function readOpenSubtitlesKey(path: string, logger: IScopedLogger): string | null {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    logger.debug('no application keys in this build')
    return null
  }
  try {
    return AppKeysSchema.parse(JSON.parse(text)).opensubtitles
  } catch {
    logger.warn('the application keys of this build are unreadable: online subtitles are off')
    return null
  }
}
