/**
 * use-media-folder — the hooks of a title's folder: where it may go, the two previews, the move and
 * how it is going. Administrators only, as every method of the files.
 */
import { useEffect, useRef } from 'react'
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useIsFocused } from '@react-navigation/native'
import { useCapClient } from '@dominevo/viewer-kit'
import type {
  MediaMovePreview,
  MediaMoveStart,
  MediaMoveStatus,
  MediaMoveTargets,
  MediaUseFolder,
  MediaUseFolderPreview,
} from '@dominevo/types'
import {
  parseMovePreview,
  parseMoveStart,
  parseMoveStatus,
  parseMoveTargets,
  parseUseFolder,
  parseUsePreview,
} from './media-folder-parse.js'
import { movePollMs } from './media-folder.js'
import { parseMyPhones } from './media-notify-phones.js'
import { useFilesAdmin, useRefresh } from './use-media-files.js'
import { askLibrary } from './use-media-browse.js'
import { MEDIA_CAP, MEDIA_KEY } from './use-media.js'
import { useForeground } from './use-title-progress.js'

const FOLDER_KEY = [...MEDIA_KEY, 'files', 'folder'] as const

export function useMoveTargets(itemId: string): UseQueryResult<MediaMoveTargets> {
  const client = useCapClient()
  const admin = useFilesAdmin()
  return useQuery({
    queryKey: [...FOLDER_KEY, 'targets', itemId],
    enabled: admin,
    retry: false,
    queryFn: async () => parseMoveTargets(await askLibrary(client, 'listMoveTargets', { itemId })),
  })
}

/**
 * The running move, or the last one. Asked again only while it runs and this page is in front of the
 * person; when it ends, everything the library shows is read again.
 */
export function useMoveStatus(): UseQueryResult<MediaMoveStatus | null> {
  const client = useCapClient()
  const admin = useFilesAdmin()
  const focused = useIsFocused()
  const foreground = useForeground()
  const looking = focused && foreground
  const refresh = useRefresh()
  const status = useQuery({
    queryKey: [...FOLDER_KEY, 'status'],
    enabled: admin && looking,
    staleTime: 0,
    retry: false,
    refetchInterval: (query) =>
      movePollMs(
        query.state.data,
        looking,
        query.state.status === 'error' || query.state.errorUpdatedAt > query.state.dataUpdatedAt,
      ),
    queryFn: async () => parseMoveStatus(await askLibrary(client, 'getMoveStatus', {})),
  })
  const state = status.data?.state
  const before = useRef(state)
  useEffect(() => {
    if (before.current === 'running' && state !== undefined && state !== 'running') refresh()
    before.current = state
  }, [state, refresh])
  return status
}

/** Whether the person has a phone a notification could reach; `false` while it is not known. */
export function useHasPhone(): boolean {
  const client = useCapClient()
  const phones = useQuery({
    queryKey: [...FOLDER_KEY, 'phones'],
    retry: false,
    queryFn: async () => {
      const held = parseMyPhones(await client.query('personalDeviceApp', 'listMine', {}))
      if (held === null) throw new Error('unreadable answer to listMine')
      return held.size > 0
    },
  })
  return phones.data === true
}

export interface FolderChoice {
  readonly itemId: string
  readonly folderId: string
  readonly folderName: string
}

const inputOf = ({ itemId, folderId, folderName }: FolderChoice) => ({
  itemId,
  folderId,
  folderName,
})

/** Never a kept answer: what it says is about the disk as it is now. */
export function useMovePreview(
  choice: FolderChoice,
  enabled: boolean,
): UseQueryResult<MediaMovePreview> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...FOLDER_KEY, 'preview', 'move', inputOf(choice)],
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async () => parseMovePreview(await askLibrary(client, 'previewMove', inputOf(choice))),
  })
}

export function useUsePreview(
  choice: FolderChoice,
  enabled: boolean,
): UseQueryResult<MediaUseFolderPreview> {
  const client = useCapClient()
  return useQuery({
    queryKey: [...FOLDER_KEY, 'preview', 'use', inputOf(choice)],
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async () =>
      parseUsePreview(await askLibrary(client, 'previewUseFolder', inputOf(choice))),
  })
}

export function useStartMove() {
  const client = useCapClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: async (choice: FolderChoice): Promise<MediaMoveStart> =>
      parseMoveStart(await client.mutate(MEDIA_CAP, 'startMove', inputOf(choice))),
    onSettled: refresh,
  })
}

export function useUseFolder() {
  const client = useCapClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: async (choice: FolderChoice): Promise<MediaUseFolder> =>
      parseUseFolder(await client.mutate(MEDIA_CAP, 'useFolder', inputOf(choice))),
    onSettled: refresh,
  })
}

export function useStopMove() {
  const client = useCapClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: async (operationId: string): Promise<boolean> => {
      const answer: unknown = await client.mutate(MEDIA_CAP, 'stopMove', { operationId })
      if (typeof answer !== 'object' || answer === null || !('stopping' in answer)) {
        throw new Error('unreadable answer')
      }
      return answer.stopping === true
    },
    onSettled: refresh,
  })
}
