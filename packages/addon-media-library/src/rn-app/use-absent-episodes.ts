/**
 * use-absent-episodes — what a followed series lacks in the library. `null` is "not known": nobody
 * follows it, or the hub is older than the question. A failure is one too, for the page: it never
 * makes an episode missing, and it is not worth an error over a list that is there.
 */
import { useQuery } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import type { MediaAbsentEpisodes } from '@dominevo/types'
import { parseAbsent } from './media-absent.js'
import { MEDIA_KEY } from './use-media.js'
import { askLibrary } from './use-media-browse.js'

export interface AbsentEpisodes {
  readonly absent: MediaAbsentEpisodes | null
  /** Answered or failed: the rows will not move any more. */
  readonly settled: boolean
}

export function useAbsentEpisodes(seriesId: string, seasonNumber: number | null): AbsentEpisodes {
  const client = useCapClient()
  const query = useQuery({
    queryKey: [...MEDIA_KEY, 'absent-episodes', seriesId, seasonNumber],
    enabled: seasonNumber !== null,
    retry: false,
    queryFn: async () =>
      parseAbsent(await askLibrary(client, 'listAbsentEpisodes', { seriesId, seasonNumber })),
  })
  return { absent: query.data ?? null, settled: query.isSuccess || query.isError }
}
