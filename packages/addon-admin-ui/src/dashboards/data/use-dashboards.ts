/** The dashboards as React reads and saves them, over whichever port the app was given. */

import type { DashboardContent } from '@dominevo/types/client'
import {
  type Query,
  type QueryClient,
  type UseQueryResult,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { createContext, useCallback, useContext, useState } from 'react'
import type { DashboardDraft } from '../model/draft'
import type { EditorKey, SaveDraftOutcome } from './draft-saver'
import type {
  Dashboard,
  DashboardCreateAnswer,
  DashboardDeleteAnswer,
  DashboardDuplicate,
  DashboardDuplicateAnswer,
  DashboardReadAnswer,
  DashboardSavePort,
  DashboardSummary,
  DashboardsPort,
} from './port'
import { NOT_READY_RETRY } from './read-errors'
import { SAFETY_READ_MS } from './safety-read'
import { saverPoolOf } from './saver-pool'

export type { SaveDraftOutcome, SaveFailed, SaveFailure } from './draft-saver'

export const DashboardsPortContext = createContext<DashboardsPort | null>(null)

export function useDashboardsPort(): DashboardsPort {
  const port = useContext(DashboardsPortContext)
  if (!port) throw new Error('no DashboardsPortContext above this component')
  return port
}

/** What was read once is read again while it is on screen: a hint of a change can get lost. */
const KEPT_CURRENT = {
  refetchInterval: ({ state }: Pick<Query, 'state'>): number | false =>
    state.data === undefined ? false : SAFETY_READ_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: 'always',
} as const

/** The default waits for the browser to be online, and a hub at home answers without internet. */
const networkMode = 'always' as const

// `callerId`, here and below, is the id of the signed-in person: what one may see is not for the next.
const listKey = (callerId: string): readonly string[] => ['dashboards', callerId, 'list']
const everyDashboardKey = (callerId: string): readonly string[] => ['dashboards', callerId, 'one']
const dashboardKey = (callerId: string, id: string): readonly string[] => [
  ...everyDashboardKey(callerId),
  id,
]
const saveKey = (callerId: string): readonly string[] => ['dashboards', callerId, 'save']

/** How the list is read and kept, over whatever reads it: a hook of React and the phone app share it. */
export const dashboardListQuery = (callerId: string, reads: Pick<DashboardsPort, 'list'>) => ({
  queryKey: listKey(callerId),
  queryFn: (): Promise<readonly DashboardSummary[]> => reads.list(),
  networkMode,
  ...KEPT_CURRENT,
  ...NOT_READY_RETRY,
})

export const dashboardQuery = (
  callerId: string,
  id: string,
  reads: Pick<DashboardsPort, 'get'>,
) => ({
  queryKey: dashboardKey(callerId, id),
  queryFn: (): Promise<DashboardReadAnswer> => reads.get(id),
  networkMode,
  ...KEPT_CURRENT,
  ...NOT_READY_RETRY,
})

export function useDashboardList(callerId: string): UseQueryResult<readonly DashboardSummary[]> {
  return useQuery(dashboardListQuery(callerId, useDashboardsPort()))
}

export function useDashboard(callerId: string, id: string): UseQueryResult<DashboardReadAnswer> {
  return useQuery(dashboardQuery(callerId, id, useDashboardsPort()))
}

/** What the hub said it holds is what is read from now on, and no older read may land over it. */
async function remember(
  queries: QueryClient,
  callerId: string,
  dashboard: Dashboard,
): Promise<void> {
  const one = dashboardKey(callerId, dashboard.id)
  const list = listKey(callerId)
  await Promise.all([
    queries.cancelQueries({ queryKey: one }),
    queries.cancelQueries({ queryKey: list }),
  ])
  const read: DashboardReadAnswer = { status: 'ok', dashboard }
  queries.setQueryData(one, read)
  void queries.invalidateQueries({ queryKey: list })
}

/** What the hub holds may not be what was read: of one dashboard, or of every one, and of the list. */
export function readAgain(queries: QueryClient, callerId: string, id?: string): void {
  const queryKey = id === undefined ? everyDashboardKey(callerId) : dashboardKey(callerId, id)
  void queries.invalidateQueries({ queryKey })
  void queries.invalidateQueries({ queryKey: listKey(callerId) })
}

/** Creates a dashboard; one that was saved is read from memory and is in the list. */
export function useCreateDashboard(
  callerId: string,
): (content: DashboardContent) => Promise<DashboardCreateAnswer> {
  const port = useDashboardsPort()
  const queries = useQueryClient()
  return useCallback(
    async (content) => {
      try {
        const answer = await port.create(content)
        if (answer.status === 'saved') await remember(queries, callerId, answer.dashboard)
        return answer
      } catch (error) {
        // The hub may have made it all the same.
        void queries.invalidateQueries({ queryKey: listKey(callerId) })
        throw error
      }
    },
    [port, queries, callerId],
  )
}

/** Copies a dashboard; the copy is read from memory and is in the list. */
export function useDuplicateDashboard(
  callerId: string,
): (copy: DashboardDuplicate) => Promise<DashboardDuplicateAnswer> {
  const port = useDashboardsPort()
  const queries = useQueryClient()
  return useCallback(
    async (copy) => {
      try {
        const answer = await port.duplicate(copy)
        if (answer.status === 'saved') await remember(queries, callerId, answer.dashboard)
        return answer
      } catch (error) {
        // The hub may have made it all the same.
        void queries.invalidateQueries({ queryKey: listKey(callerId) })
        throw error
      }
    },
    [port, queries, callerId],
  )
}

/** Deletes a dashboard; one that is gone, by whoever, is off the list at once. */
export function useDeleteDashboard(
  callerId: string,
): (id: string) => Promise<DashboardDeleteAnswer> {
  const port = useDashboardsPort()
  const queries = useQueryClient()
  return useCallback(
    async (id) => {
      const list = listKey(callerId)
      try {
        const answer = await port.delete(id)
        if (answer.status !== 'refused') {
          // No older read may bring it back.
          await queries.cancelQueries({ queryKey: list })
          queries.setQueryData<readonly DashboardSummary[]>(list, (all) =>
            all?.filter((one) => one.id !== id),
          )
          queries.removeQueries({ queryKey: dashboardKey(callerId, id), type: 'inactive' })
        }
        return answer
      } finally {
        void queries.invalidateQueries({ queryKey: list })
      }
    },
    [port, queries, callerId],
  )
}

export interface SaveDraft {
  /**
   * Never rejects. Asked while a save of the same dashboard runs, it runs once after it with the newest
   * draft of this editor. It goes over what this editor saved; what another one did is a `conflict`.
   */
  readonly save: (draft: DashboardDraft) => Promise<SaveDraftOutcome>
  /** Whether any save of the caller runs, of any dashboard and from any editor. */
  readonly saving: boolean
}

const useSaving = (callerId: string): boolean =>
  useIsMutating({ mutationKey: saveKey(callerId) }) > 0

/** Each component that calls this is one editor. */
export function useSaveDraft(callerId: string): SaveDraft {
  return useSaveDraftOver(callerId, useDashboardsPort())
}

/** {@link useSaveDraft} over a port that is handed in: an app that only saves has no whole port. */
export function useSaveDraftOver(callerId: string, port: DashboardSavePort): SaveDraft {
  const queries = useQueryClient()
  const [editor] = useState<EditorKey>(() => Symbol('editor'))
  const { mutateAsync } = useMutation({
    mutationKey: saveKey(callerId),
    mutationFn: async (draft: DashboardDraft) => {
      const onCurrent = (now: Dashboard): Promise<void> => remember(queries, callerId, now)
      const request = { callerId, editor, draft, onCurrent }
      const outcome = await saverPoolOf(queries, port).save(request)
      if (outcome.status === 'failed') readAgain(queries, callerId, draft.id)
      return outcome
    },
    networkMode,
  })
  const saving = useSaving(callerId)
  const save = useCallback((draft: DashboardDraft) => mutateAsync(draft), [mutateAsync])
  return { save, saving }
}

/** `none`: there is nothing to edit, or it could not be read; the read says which. */
export type DashboardToEdit =
  | { readonly status: 'waiting' | 'none' }
  | { readonly status: 'ready'; readonly dashboard: Dashboard }

/**
 * What a new editor starts from. It waits for a save still running, from an earlier visit too, and for
 * the read after it: a draft made of older content would be a conflict with the caller's own save.
 */
export function useDashboardToEdit(callerId: string, id: string): DashboardToEdit {
  const saving = useSaving(callerId)
  const { data, isFetching } = useDashboard(callerId, id)
  if (saving || isFetching) return { status: 'waiting' }
  return data?.status === 'ok' ? { status: 'ready', dashboard: data.dashboard } : { status: 'none' }
}
