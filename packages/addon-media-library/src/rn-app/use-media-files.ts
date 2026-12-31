/**
 * use-media-files — the hooks of a title's files, the bin and its history. Administrators only: each
 * read is asked only for one, and the hub refuses everyone else. A read that failed or cannot be
 * understood throws, so a page never takes it for "nothing".
 */
import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useCapClient, useKitIsAdmin } from '@dominevo/viewer-kit'
import type {
  MediaBinEmpty,
  MediaBinList,
  MediaBinMove,
  MediaBinPreview,
  MediaBinRestore,
  MediaFileHistory,
  MediaTitleFiles,
} from '@dominevo/types'
import { HAS_ADMIN_KIT } from './MediaAdminSection.js'
import {
  parseBinEmpty,
  parseBinList,
  parseBinMove,
  parseBinPreview,
  parseBinRestore,
  parseFileHistory,
  parseTitleFiles,
} from './media-files-parse.js'
import { askLibrary } from './use-media-browse.js'
import { MEDIA_CAP, MEDIA_KEY } from './use-media.js'

const FILES_KEY = [...MEDIA_KEY, 'files'] as const
export const HISTORY_LIMIT = 100
/** The hub re-reads the library after a move; the pages are asked once more when it has had time. */
const SCAN_SETTLE_MS = 6_000

/** Evaluated once, so the hook behind it is either always or never called. */
export const useFilesAdmin: () => boolean = HAS_ADMIN_KIT ? () => useKitIsAdmin() : () => false

export function useTitleFiles(itemId: string): UseQueryResult<MediaTitleFiles> {
  const client = useCapClient()
  const admin = useFilesAdmin()
  return useQuery({
    queryKey: [...FILES_KEY, 'title', itemId],
    enabled: admin,
    retry: false,
    queryFn: async () => parseTitleFiles(await askLibrary(client, 'getTitleFiles', { itemId })),
  })
}

/** What moving these files (all of the title's when `null`) would do; never a kept answer. */
export function useBinPreview(
  itemId: string,
  fileIds: readonly string[] | null,
): UseQueryResult<MediaBinPreview> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...FILES_KEY, 'preview', itemId, fileIds],
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async () =>
      parseBinPreview(
        await askLibrary(client, 'previewFileBin', {
          itemId,
          ...(fileIds === null ? {} : { fileIds: [...fileIds] }),
        }),
      ),
  })
}

export function useBinList(): UseQueryResult<MediaBinList> {
  const client = useCapClient()
  const admin = useFilesAdmin()
  return useQuery({
    queryKey: [...FILES_KEY, 'bin'],
    enabled: admin,
    retry: false,
    queryFn: async () => parseBinList(await askLibrary(client, 'listBin', {})),
  })
}

export function useFileHistory(): UseQueryResult<MediaFileHistory> {
  const client = useCapClient()
  const admin = useFilesAdmin()
  return useQuery({
    queryKey: [...FILES_KEY, 'history'],
    enabled: admin,
    retry: false,
    queryFn: async () =>
      parseFileHistory(await askLibrary(client, 'listFileHistory', { limit: HISTORY_LIMIT })),
  })
}

/**
 * Everything the app holds of the library is asked again: the pages keep what they show while the
 * answers come, so nothing reloads and nobody loses their place.
 */
function useRefresh(): () => void {
  const queryClient = useQueryClient()
  return useCallback(() => {
    const again = (): void => void queryClient.invalidateQueries({ queryKey: MEDIA_KEY })
    again()
    setTimeout(again, SCAN_SETTLE_MS)
  }, [queryClient])
}

export interface BinRequest {
  readonly itemId: string
  readonly fileIds: readonly string[] | null
  readonly stopFetching: boolean
}

export function useBinFiles() {
  const client = useCapClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: async ({ itemId, fileIds, stopFetching }: BinRequest): Promise<MediaBinMove> =>
      parseBinMove(
        await client.mutate(MEDIA_CAP, 'binFiles', {
          itemId,
          stopFetching,
          ...(fileIds === null ? {} : { fileIds: [...fileIds] }),
        }),
      ),
    // Also after a failure: a move that was not answered may have happened.
    onSettled: refresh,
  })
}

export function useRestoreEntry() {
  const client = useCapClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: async (entryId: string): Promise<MediaBinRestore> =>
      parseBinRestore(await client.mutate(MEDIA_CAP, 'restoreBinEntry', { entryId })),
    onSettled: refresh,
  })
}

export function useEmptyBin() {
  const client = useCapClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: async (): Promise<MediaBinEmpty> =>
      parseBinEmpty(await client.mutate(MEDIA_CAP, 'emptyBin', {})),
    onSettled: refresh,
  })
}

export function useSetKeepDays() {
  const client = useCapClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: async (days: number): Promise<void> => {
      await client.mutate(MEDIA_CAP, 'setBinKeepDays', { days })
    },
    onSettled: refresh,
  })
}
