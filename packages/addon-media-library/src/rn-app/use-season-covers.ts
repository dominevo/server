/**
 * use-season-covers — the pictures a season may take, read while the sheet is open, and the write of
 * the one picked.
 */
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import type { MediaSeasonCovers } from '@dominevo/types'
import { parseSeasonCovers } from './media-season-covers.js'
import { MEDIA_CAP, MEDIA_KEY } from './use-media.js'

export function useSeasonCovers(
  seriesId: string,
  seasonNumber: number | null,
): UseQueryResult<MediaSeasonCovers> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...MEDIA_KEY, 'season-covers', seriesId, seasonNumber],
    enabled: seasonNumber !== null,
    retry: false,
    // The hub remembers what it listed: a kept list could name pictures it no longer does.
    gcTime: 0,
    queryFn: async () => {
      const covers = parseSeasonCovers(
        await client.query(MEDIA_CAP, 'listSeasonCovers', { seriesId, seasonNumber }),
      )
      if (covers === null) throw new Error('unreadable season covers')
      return covers
    },
  })
}

export interface CoverChoice {
  readonly seasonNumber: number
  /** `null`: back to the automatic one. */
  readonly coverId: string | null
}

export function useSetSeasonCover(seriesId: string): {
  readonly save: (choice: CoverChoice) => Promise<void>
  readonly saving: boolean
} {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (choice: CoverChoice) => {
      await client.mutate(MEDIA_CAP, 'setSeasonCover', { seriesId, ...choice })
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: [...MEDIA_KEY, 'seasons', seriesId] }),
  })
  return { save: mutation.mutateAsync, saving: mutation.isPending }
}
