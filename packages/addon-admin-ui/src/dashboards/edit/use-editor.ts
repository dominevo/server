/** The state of an open editor: its draft, what is shown and selected, and how the last save ended. */
import type { DashboardBreakpoint, DashboardPage } from '@dominevo/types/client'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { Dashboard } from '../data/port'
import { type SaveDraft, type SaveDraftOutcome, useSaveDraft } from '../data/use-dashboards'
import {
  type DashboardDraft,
  type DraftAction,
  type DraftEdit,
  draftOf,
  draftReducer,
  isDirty,
} from '../model/draft'

/** Why the draft is not on the hub. It stays as it is until the person decides. */
export type SaveProblem = Exclude<SaveDraftOutcome, { readonly status: 'saved' }>

export interface EditorOptions {
  readonly callerId: string
  readonly dashboard: Dashboard
  readonly pageId: string | undefined
  /** The hub holds what is shown: there is nothing left to edit. */
  readonly onSaved: (pageId: string) => void
}

export interface Editor {
  readonly draft: DashboardDraft
  readonly dirty: boolean
  readonly edit: (edit: DraftEdit) => void
  readonly page: DashboardPage
  readonly showPage: (pageId: string) => void
  readonly selectedId: string | null
  readonly select: (widgetId: string | null) => void
  readonly saving: boolean
  readonly problem: SaveProblem | null
  /** Asks the hub once; only the person asks again. */
  readonly save: () => void
  /** After a conflict: gives up the draft for what the hub holds. */
  readonly reload: () => void
  /** After a conflict: saves the draft over what the hub holds. */
  readonly keepMine: () => void
  /** After a conflict: the draft stays and is not saved yet; the next save goes over what the hub holds. */
  readonly keepEditing: () => void
}

/** The page asked for, else the first: the one that was open may have been deleted. */
function shownPage(draft: DashboardDraft, pageId: string | undefined): DashboardPage {
  const { pages } = draft.content
  const page = pages.find(({ id }) => id === pageId) ?? pages[0]
  if (!page) throw new Error('a dashboard without pages')
  return page
}

export function useEditor(options: EditorOptions): Editor {
  return useEditorWith(options, useSaveDraft(options.callerId).save)
}

/** What an editor needs besides who saves for it. */
export type EditorStart = Omit<EditorOptions, 'callerId'>

/** {@link useEditor} with the save handed in, for an app that has no whole port. */
export function useEditorWith(
  { dashboard, pageId, onSaved }: EditorStart,
  send: SaveDraft['save'],
): Editor {
  const [draft, dispatch] = useReducer(draftReducer, dashboard, draftOf)
  const [shownId, setShownId] = useState(pageId)
  const [selectedId, select] = useState<string | null>(null)
  const [problem, setProblem] = useState<SaveProblem | null>(null)
  const [saving, setSaving] = useState(false)
  const page = shownPage(draft, shownId)
  const dirty = useMemo(() => isDirty(draft), [draft])

  const latest = useRef({ draft, pageId: page.id, open: true })
  useEffect(() => {
    latest.current = { draft, pageId: page.id, open: true }
    return () => {
      latest.current = { ...latest.current, open: false }
    }
  }, [draft, page.id])

  const saveDraft = useCallback(
    async (asked: DashboardDraft): Promise<void> => {
      setProblem(null)
      setSaving(true)
      const outcome = await send(asked)
      setSaving(false)
      if (!latest.current.open) return
      if (outcome.status !== 'saved') return setProblem(outcome)
      const saved: DraftAction = { type: 'saved', dashboard: outcome.dashboard }
      dispatch(saved)
      // What was changed while the save ran is still to save.
      if (!isDirty(draftReducer(latest.current.draft, saved))) onSaved(latest.current.pageId)
    },
    [send, onSaved],
  )

  const showPage = useCallback((id: string) => {
    setShownId(id)
    select(null)
  }, [])
  const save = useCallback(() => void saveDraft(draft), [saveDraft, draft])
  const reload = useCallback(() => {
    if (problem?.status !== 'conflict') return
    dispatch({ type: 'reload', dashboard: problem.current })
    select(null)
    setProblem(null)
  }, [problem])
  const keepMine = useCallback(() => {
    if (problem?.status !== 'conflict') return
    const action: DraftAction = { type: 'keep-mine', current: problem.current }
    dispatch(action)
    void saveDraft(draftReducer(draft, action))
  }, [problem, draft, saveDraft])

  const keepEditing = useCallback(() => {
    if (problem?.status !== 'conflict') return
    dispatch({ type: 'keep-mine', current: problem.current })
    setProblem(null)
  }, [problem])
  return {
    draft,
    dirty,
    edit: dispatch,
    page,
    showPage,
    selectedId,
    select,
    saving,
    problem,
    save,
    reload,
    keepMine,
    keepEditing,
  }
}
