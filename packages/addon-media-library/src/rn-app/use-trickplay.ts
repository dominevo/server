/**
 * use-trickplay — reads the item's scrub-thumbnail index once the hub says it is ready, and names
 * the image source of a tile. Nothing is returned (and nothing is fetched) for any other status.
 */
import { useEffect, useMemo, useState } from 'react'
import type { MediaItemDetail } from './media-model.js'
import { parseTrickplayVtt, spritePath, type TrickplayCue } from './media-trickplay.js'
import { authedSource, type MediaUrls } from './media-urls.js'
import { logger } from '@dominevo/viewer-kit'

export interface TrickplayData {
  readonly cues: readonly TrickplayCue[]
  readonly sourceOf: (cue: TrickplayCue) => ReturnType<typeof authedSource> | null
}

export function useTrickplay(
  trickplay: MediaItemDetail['trickplay'] | undefined,
  urls: MediaUrls,
): TrickplayData | null {
  const indexPath = trickplay?.status === 'ready' ? trickplay.path : null
  const indexUrl = indexPath === null ? null : urls.resolve(indexPath)
  const [cues, setCues] = useState<readonly TrickplayCue[]>([])
  const { headersFor } = urls

  useEffect(() => {
    setCues([])
    if (indexUrl === null) return
    let cancelled = false
    const headers = headersFor(indexUrl)
    fetch(indexUrl, headers === undefined ? undefined : { headers })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((text) => {
        if (!cancelled) setCues(parseTrickplayVtt(text))
      })
      .catch((err: unknown) => {
        logger.warn('media', 'trickplay index unreadable', {
          error: String(err),
        })
      })
    return () => {
      cancelled = true
    }
  }, [indexUrl, headersFor])

  return useMemo(() => {
    if (indexPath === null || cues.length === 0) return null
    return {
      cues,
      sourceOf: (cue: TrickplayCue) => {
        const url = urls.resolve(spritePath(indexPath, cue.sprite))
        return url === null ? null : authedSource(url, headersFor)
      },
    }
  }, [indexPath, cues, urls, headersFor])
}
