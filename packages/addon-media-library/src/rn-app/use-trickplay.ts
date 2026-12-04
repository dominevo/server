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

interface LoadedCues {
  readonly url: string
  readonly cues: readonly TrickplayCue[]
}

const NO_CUES: readonly TrickplayCue[] = []

export function useTrickplay(
  trickplay: MediaItemDetail['trickplay'] | undefined,
  urls: MediaUrls,
): TrickplayData | null {
  const indexPath = trickplay?.status === 'ready' ? trickplay.path : null
  const indexUrl = indexPath === null ? null : urls.resolve(indexPath)
  // Cues are kept with the index they were read from, so a stale index is never shown and the
  // effect never has to reset state (a reset on every run looped the render when `urls` is rebuilt).
  const [loaded, setLoaded] = useState<LoadedCues | null>(null)
  const { headersFor } = urls

  useEffect(() => {
    if (indexUrl === null) return
    let cancelled = false
    const headers = headersFor(indexUrl)
    fetch(indexUrl, headers === undefined ? undefined : { headers })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((text) => {
        if (!cancelled) setLoaded({ url: indexUrl, cues: parseTrickplayVtt(text) })
      })
      .catch((err: unknown) => {
        if (!cancelled) logger.warn('media', 'trickplay index unreadable', { error: String(err) })
      })
    return () => {
      cancelled = true
    }
  }, [indexUrl, headersFor])

  const cues = loaded !== null && loaded.url === indexUrl ? loaded.cues : NO_CUES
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
