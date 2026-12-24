/** The dashboards as React reads and saves them, over whichever port the app was given. */
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { createContext, useCallback, useContext, useMemo } from 'react'
import type { DashboardDraft } from '../model/draft'
import { DraftSaver, type SaveDraftOutcome } from './draft-saver'
import type { Dashboard, DashboardReadAnswer, DashboardsPort, DashboardSummary } from './port'

export type { SaveDraftOutcome, SaveFailed, SaveFailure } from './draft-saver'

export const DashboardsPortContext = createContext<DashboardsPort | null>(null)

export function useDashboardsPort(): DashboardsPort {
  const port = useContext(DashboardsPortContext)
  if (!port) throw new Error('no DashboardsPortContext above this component')
  return port
}

/** The default waits for the browser to be online, and a hub at home answers without internet. */
const networkMode = 'always'

const LIST_KEY = ['dashboards', 'list'] as const
const dashboardKey = (id: string): readonly string[] => ['dashboards', 'one', id]

export function useDashboardList(): UseQueryResult<readonly DashboardSummary[]> {
  const port = useDashboardsPort()
  return useQuery({ queryKey: LIST_KEY, queryFn: () => port.list(), networkMode })
}

export function useDashboard(id: string): UseQueryResult<DashboardReadAnswer> {
  const port = useDashboardsPort()
  return useQuery({ queryKey: dashboardKey(id), queryFn: () => port.get(id), networkMode })
}

/** What the hub said it holds is what is read from now on, and no older read may land over it. */
async function remember(queries: QueryClient, dashboard: Dashboard): Promise<void> {
  const queryKey = dashboardKey(dashboard.id)
  await Promise.all([
    queries.cancelQueries({ queryKey }),
    queries.cancelQueries({ queryKey: LIST_KEY }),
  ])
  const read: DashboardReadAnswer = { status: 'ok', dashboard }
  queries.setQueryData(queryKey, read)
  void queries.invalidateQueries({ queryKey: LIST_KEY })
}

export interface SaveDraft {
  /**
   * Never rejects. Asked while a save of the same dashboard runs, it runs once after it with the
   * newest draft; if that one does not save, it does not run and gets the same answer.
   */
  readonly save: (draft: DashboardDraft) => Promise<SaveDraftOutcome>
  readonly saving: boolean
}

/** `callerId` is the id of the signed-in person. */
export function useSaveDraft(callerId: string): SaveDraft {
  const port = useDashboardsPort()
  const queries = useQueryClient()
  const saverOf = useMemo(() => {
    const savers = new Map<string, DraftSaver>()
    return (id: string): DraftSaver => {
      const saver =
        savers.get(id) ??
        new DraftSaver({ port, callerId, onCurrent: (current) => remember(queries, current) })
      savers.set(id, saver)
      return saver
    }
  }, [port, callerId, queries])
  const { mutateAsync, isPending } = useMutation({
    mutationFn: (draft: DashboardDraft) => saverOf(draft.id).save(draft),
    networkMode,
  })
  const save = useCallback((draft: DashboardDraft) => mutateAsync(draft), [mutateAsync])
  return { save, saving: isPending }
}
