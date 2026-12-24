/** The dashboards as React reads and saves them, over whichever port the app was given. */
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { createContext, useCallback, useContext } from 'react'
import type { DashboardDraft } from '../model/draft'
import {
  type DashboardConflict,
  type DashboardReadAnswer,
  type DashboardRefused,
  type DashboardSaved,
  type DashboardsPort,
  type DashboardSummary,
  documentRefusal,
} from './port'

export const DashboardsPortContext = createContext<DashboardsPort | null>(null)

export function useDashboardsPort(): DashboardsPort {
  const port = useContext(DashboardsPortContext)
  if (!port) throw new Error('no DashboardsPortContext above this component')
  return port
}

const LIST_KEY = ['dashboards', 'list'] as const
const dashboardKey = (id: string): readonly string[] => ['dashboards', 'one', id]

export function useDashboardList(): UseQueryResult<readonly DashboardSummary[]> {
  const port = useDashboardsPort()
  return useQuery({ queryKey: LIST_KEY, queryFn: () => port.list() })
}

export function useDashboard(id: string): UseQueryResult<DashboardReadAnswer> {
  const port = useDashboardsPort()
  return useQuery({ queryKey: dashboardKey(id), queryFn: () => port.get(id) })
}

export type SaveFailure =
  /** Deleted, or no longer shared with the caller. */
  { readonly code: 'not-found' } | { readonly code: 'error'; readonly message: string }

export interface SaveFailed {
  readonly status: 'failed'
  readonly cause: SaveFailure
}

/** Only `saved` wrote something. The draft is the caller's, and no outcome touches it. */
export type SaveDraftOutcome = DashboardSaved | DashboardConflict | DashboardRefused | SaveFailed

export interface SaveDraft {
  /** Never rejects. */
  readonly save: (draft: DashboardDraft) => Promise<SaveDraftOutcome>
  readonly saving: boolean
}

async function sendDraft(port: DashboardsPort, draft: DashboardDraft): Promise<SaveDraftOutcome> {
  const { id, revision, content } = draft
  const reason = documentRefusal(content)
  if (reason) return { status: 'refused', reason }
  try {
    const answer = await port.update({ id, baseRevision: revision, content })
    if (answer.status !== 'not-found') return answer
    return { status: 'failed', cause: { code: 'not-found' } }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { status: 'failed', cause: { code: 'error', message } }
  }
}

export function useSaveDraft(): SaveDraft {
  const port = useDashboardsPort()
  const queries = useQueryClient()
  const { mutateAsync, isPending } = useMutation({
    mutationFn: (draft: DashboardDraft) => sendDraft(port, draft),
    // The default waits for the browser to be online, and a hub at home answers without internet.
    networkMode: 'always',
    onSuccess: (outcome) => {
      if (outcome.status !== 'saved') return
      const { dashboard } = outcome
      const read: DashboardReadAnswer = { status: 'ok', dashboard }
      queries.setQueryData(dashboardKey(dashboard.id), read)
      void queries.invalidateQueries({ queryKey: LIST_KEY })
    },
  })
  const save = useCallback((draft: DashboardDraft) => mutateAsync(draft), [mutateAsync])
  return { save, saving: isPending }
}
