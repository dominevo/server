/**
 * Whether the person of a stream may still have its film. The library is another process and the
 * only judge; its answer is used for ten seconds at most, however many requests come. The library
 * itself reads accounts and rights at most five seconds late, so those take up to fifteen.
 */
import type { MediaConversionSource, MediaTranscodePlan } from '@dominevo/types'
import type { SubtitleFiles } from './subtitle-renditions.js'

export const ANSWER_MAX_AGE_MS = 10_000
/** An answer that takes longer is no answer. */
export const ANSWER_TIMEOUT_MS = 5_000

export type AccessVerdict =
  | {
      readonly kind: 'allowed'
      readonly path: string
      /** `null`: the library could not list them; that is not "none". */
      readonly subtitleFiles: SubtitleFiles | null
    }
  | { readonly kind: 'ended'; readonly reason: 'title-hidden' | 'file-changed' }
  /** Nobody could say. Nothing is served, and nothing is ended. */
  | { readonly kind: 'unreadable'; readonly error: string }

export interface AccessDeps {
  readonly ask: () => Promise<MediaConversionSource>
  readonly version: Pick<MediaTranscodePlan, 'size' | 'mtimeMs'>
  readonly now: () => number
  readonly timeoutMs?: number
}

export function verdictOf(
  source: MediaConversionSource,
  version: AccessDeps['version'],
): AccessVerdict {
  if (source.state === 'hidden') return { kind: 'ended', reason: 'title-hidden' }
  if (
    source.state !== 'visible' ||
    source.size !== version.size ||
    source.mtimeMs !== version.mtimeMs
  )
    return { kind: 'ended', reason: 'file-changed' }
  const subtitleFiles = source.subtitleFilesUnknown === true ? null : (source.subtitleFiles ?? [])
  return { kind: 'allowed', path: source.path, subtitleFiles }
}

export function createAccess(deps: AccessDeps): () => Promise<AccessVerdict> {
  let held: { readonly at: number; readonly verdict: AccessVerdict } | null = null
  let asking: Promise<AccessVerdict> | null = null

  const ask = async (): Promise<AccessVerdict> => {
    // The age counts from the question: what changed while it travelled is not in the answer.
    const at = deps.now()
    let timer: NodeJS.Timeout | undefined
    try {
      const source = await Promise.race([
        deps.ask(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('the library did not answer in time')),
            deps.timeoutMs ?? ANSWER_TIMEOUT_MS,
          )
        }),
      ])
      const verdict = verdictOf(source, deps.version)
      // A list that failed is asked again by the next request, not served as none for ten seconds.
      if (verdict.kind !== 'allowed' || verdict.subtitleFiles !== null) held = { at, verdict }
      return verdict
    } catch (error) {
      return { kind: 'unreadable', error: error instanceof Error ? error.message : String(error) }
    } finally {
      clearTimeout(timer)
    }
  }

  return () => {
    if (held !== null && deps.now() - held.at <= ANSWER_MAX_AGE_MS)
      return Promise.resolve(held.verdict)
    asking ??= ask().finally(() => {
      asking = null
    })
    return asking
  }
}
