/** The dashboards as React reads and saves them, over whichever port the app was given. */

import type { DashboardContent } from '@dominevo/types/client'
import {
  type QueryClient,
  type UseQueryResult,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { createContext, useCallback, useContext } from 'react'
import type { DashboardDraft } from '../model/draft'
import { DraftSaver, type SaveDraftOutcome } from './draft-saver'
import type {
  Dashboard,
  DashboardCreateAnswer,
  DashboardReadAnswer,
  DashboardSummary,
  DashboardsPort,
} from './port'
import { NOT_READY_RETRY } from './read-errors'

export type { SaveDraftOutcome, SaveFailed, SaveFailure } from './draft-saver'

export const DashboardsPortContext = createContext<DashboardsPort | null>(null)

export function useDashboardsPort(): DashboardsPort {
  const port = useContext(DashboardsPortContext)
  if (!port) throw new Error('no DashboardsPortContext above this component')
  return port
}

/** The default waits for the browser to be online, and a hub at home answers without internet. */
const networkMode = 'always'

// `callerId`, here and below, is the id of the signed-in person: what one may see is not for the next.
const listKey = (callerId: string): readonly string[] => ['dashboards', callerId, 'list']
const dashboardKey = (callerId: string, id: string): readonly string[] => [
  'dashboards',
  callerId,
  'one',
  id,
]
const saveKey = (callerId: string): readonly string[] => ['dashboards', callerId, 'save']

export function useDashboardList(callerId: string): UseQueryResult<readonly DashboardSummary[]> {
  const port = useDashboardsPort()
  return useQuery({
    queryKey: listKey(callerId),
    queryFn: () => port.list(),
    networkMode,
    ...NOT_READY_RETRY,
  })
}

export function useDashboard(callerId: string, id: string): UseQueryResult<DashboardReadAnswer> {
  const port = useDashboardsPort()
  return useQuery({
    queryKey: dashboardKey(callerId, id),
    queryFn: () => port.get(id),
    networkMode,
    ...NOT_READY_RETRY,
  })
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

/** Creates a dashboard; one that was saved is read from memory and is in the list. */
export function useCreateDashboard(
  callerId: string,
): (content: DashboardContent) => Promise<DashboardCreateAnswer> {
  const port = useDashboardsPort()
  const queries = useQueryClient()
  return useCallback(
    async (content) => {
      const answer = await port.create(content)
      if (answer.status === 'saved') await remember(queries, callerId, answer.dashboard)
      return answer
    },
    [port, queries, callerId],
  )
}

type Savers = Map<string, DraftSaver>

/** The savers in use, of the whole app: a save outlives the editor that asked for it. */
const saversInUse = new WeakMap<QueryClient, WeakMap<DashboardsPort, Savers>>()

function saversOf(queries: QueryClient, port: DashboardsPort): Savers {
  const byPort = saversInUse.get(queries) ?? new WeakMap<DashboardsPort, Savers>()
  saversInUse.set(queries, byPort)
  const savers = byPort.get(port) ?? new Map<string, DraftSaver>()
  byPort.set(port, savers)
  return savers
}

async function saveShared(
  queries: QueryClient,
  port: DashboardsPort,
  callerId: string,
  draft: DashboardDraft,
): Promise<SaveDraftOutcome> {
  const savers = saversOf(queries, port)
  const key = JSON.stringify([callerId, draft.id])
  const onCurrent = (now: Dashboard): Promise<void> => remember(queries, callerId, now)
  const saver = savers.get(key) ?? new DraftSaver({ port, callerId, onCurrent })
  savers.set(key, saver)
  const outcome = await saver.save(draft)
  if (saver.idle && savers.get(key) === saver) savers.delete(key)
  return outcome
}

export interface SaveDraft {
  /**
   * Never rejects. Asked while a save of the same dashboard runs, from whichever editor, it runs once
   * after it with the newest draft; if that one does not save, it does not run and gets the same
   * answer.
   */
  readonly save: (draft: DashboardDraft) => Promise<SaveDraftOutcome>
  /** Whether any save of the caller runs, of any dashboard and from any editor. */
  readonly saving: boolean
}

export function useSaveDraft(callerId: string): SaveDraft {
  const port = useDashboardsPort()
  const queries = useQueryClient()
  const mutationKey = saveKey(callerId)
  const { mutateAsync } = useMutation({
    mutationKey,
    mutationFn: (draft: DashboardDraft) => saveShared(queries, port, callerId, draft),
    networkMode,
  })
  const saving = useIsMutating({ mutationKey }) > 0
  const save = useCallback((draft: DashboardDraft) => mutateAsync(draft), [mutateAsync])
  return { save, saving }
}
