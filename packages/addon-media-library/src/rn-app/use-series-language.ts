/**
 * use-series-language — the audio and subtitle language the signed-in person chose inside one
 * series, kept by the hub so every episode, on any device, opens the same way. A pick in the
 * player's sheet is remembered; the pick itself has already been applied, so a write that fails
 * loses only the memory.
 */
import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import type { MediaSeriesLanguage } from '@dominevo/types'
import { NO_SERIES_LANGUAGE, parseSeriesLanguage } from './media-playback-prefs.js'
import { MEDIA_CAP, MEDIA_KEY } from './use-media.js'

export type SeriesLanguagePick =
  | { readonly audioLanguage: string }
  | { readonly subtitleMode: 'off' }
  | { readonly subtitleMode: 'language'; readonly subtitleLanguage: string }

export interface SeriesLanguageHandle {
  /** What applies to this series; left out for a title that belongs to none. */
  readonly language: MediaSeriesLanguage | undefined
  /** False while the series, or what the hub remembers for it, is not known yet: the choice waits. */
  readonly settled: boolean
  readonly remember: (pick: SeriesLanguagePick) => void
}

/**
 * `seriesId`: `undefined` while the title is not loaded, `null` for a title outside any series.
 * A hub without the methods answers nothing, and then nothing is remembered and nothing is written.
 */
export function useSeriesLanguage(seriesId: string | null | undefined): SeriesLanguageHandle {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const id = seriesId ?? null
  const query = useQuery({
    queryKey: [...MEDIA_KEY, 'seriesLanguage', id],
    enabled: id !== null,
    staleTime: 60_000,
    // `null`: the hub has no such method
    queryFn: async (): Promise<MediaSeriesLanguage | null> =>
      parseSeriesLanguage(await client.query(MEDIA_CAP, 'getSeriesLanguage', { seriesId: id })),
  })
  const supported = query.data !== null && query.data !== undefined
  const remember = useCallback(
    (pick: SeriesLanguagePick): void => {
      if (id === null || !supported) return
      client.mutate(MEDIA_CAP, 'setSeriesLanguage', { seriesId: id, ...pick }).then(
        (raw) => {
          const answered = parseSeriesLanguage(raw)
          if (answered !== null) {
            queryClient.setQueryData([...MEDIA_KEY, 'seriesLanguage', id], answered)
          }
        },
        // the pick plays already; only the memory for the next episode is lost
        () => undefined,
      )
    },
    [id, supported, client, queryClient],
  )
  if (seriesId === undefined) return { language: undefined, settled: false, remember }
  if (seriesId === null) return { language: undefined, settled: true, remember }
  return {
    language: query.data ?? NO_SERIES_LANGUAGE,
    // a read that failed settles too: the preferred languages decide
    settled: !query.isPending,
    remember,
  }
}
