/**
 * One Save / Discard for a page made of several independently-saved cards.
 *
 * `PageSaveProvider` owns the single `FormSaveBar`. Each card describes its own
 * draft through `usePageSaveSection` — how many changes it holds, what blocks
 * saving it, how to save it and how to throw its draft away — and the bar acts
 * on every dirty card together:
 *
 *  - it shows when ANY card has changes (the count is the sum);
 *  - Save saves each dirty card on its own, all of them attempted: a card that
 *    fails keeps its draft and is named in the alert, the cards that saved are
 *    clean and stay saved (nothing is rolled back);
 *  - a card's `problem` (for example "Pick the light sensor to save.") blocks
 *    the whole save and is shown in the bar, so it is never saved half-way;
 *  - Discard resets every card's draft.
 *
 * Outside a provider a card is hosted by nobody: `usePageSaveSection` returns
 * `false` and the card draws its own bar, so a card is still usable on its own.
 */
import { FormSaveBar } from '@dominevo/ui-library'
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'

export interface PageSaveSection {
  /** Human name of the card, used when it fails. */
  readonly label: string
  /** Pending changes in the card's draft; 0 = clean. */
  readonly pendingCount: number
  /** Why the draft cannot be saved yet; blocks the page save while the card is dirty. */
  readonly problem?: string
  /** Writes the card's draft. Rejects with the reason it did not save. */
  readonly save: () => Promise<void>
  /** Throws the card's draft away. */
  readonly discard: () => void
}

interface SectionState {
  readonly label: string
  readonly pendingCount: number
  readonly problem: string | undefined
}

export interface PageSaveFailure {
  readonly id: string
  readonly label: string
  readonly message: string
}

interface PageSaveContextValue {
  readonly report: (id: string, state: SectionState | null) => void
  readonly handlers: React.MutableRefObject<ReadonlyMap<string, PageSaveSection>>
  /** The page's current Save, for Enter in a field; a no-op while the bar is blocked or empty. */
  readonly requestSave: () => void
}

const PageSaveContext = createContext<PageSaveContextValue | null>(null)
/** Apart from the context above, so a card that only registers is not drawn again on every edit. */
const PagePendingContext = createContext(0)

function messageOf(err: unknown): string {
  return err instanceof Error && err.message.length > 0 ? err.message : String(err)
}

/** Save every dirty section; all are attempted, and each failure is returned with the card's name. */
export async function saveSections(
  sections: ReadonlyMap<string, PageSaveSection>,
  dirtyIds: readonly string[],
  sequential = false,
): Promise<readonly PageSaveFailure[]> {
  const saveOne = async (id: string): Promise<void> => {
    const section = sections.get(id)
    if (section === undefined) return
    await section.save()
  }
  // Sequential: sections whose writes chain a stamp one after the other run in turn.
  const settled: PromiseSettledResult<void>[] = []
  if (sequential) {
    for (const id of dirtyIds) {
      settled.push(
        await saveOne(id).then(
          (): PromiseSettledResult<void> => ({ status: 'fulfilled', value: undefined }),
          (reason: unknown): PromiseSettledResult<void> => ({ status: 'rejected', reason }),
        ),
      )
    }
  } else {
    settled.push(...(await Promise.allSettled(dirtyIds.map(saveOne))))
  }
  const failures: PageSaveFailure[] = []
  settled.forEach((outcome, i) => {
    const id = dirtyIds[i] ?? ''
    if (outcome.status === 'rejected') {
      failures.push({
        id,
        label: sections.get(id)?.label ?? id,
        message: messageOf(outcome.reason),
      })
    }
  })
  return failures
}

export interface PageSaveProviderProps {
  readonly children: ReactNode
  /**
   * Section ids in the order Save writes them, one after the other (the sections
   * not listed follow). Absent: every dirty section saves at once.
   */
  readonly order?: readonly string[]
}

export function PageSaveProvider({ children, order }: PageSaveProviderProps): ReactElement {
  const { t } = useTranslation()
  const [states, setStates] = useState<ReadonlyMap<string, SectionState>>(new Map())
  const [saving, setSaving] = useState(false)
  const [failures, setFailures] = useState<readonly PageSaveFailure[]>([])
  const handlers = useRef<ReadonlyMap<string, PageSaveSection>>(new Map())

  const report = useCallback((id: string, state: SectionState | null): void => {
    setStates((prev) => {
      const current = prev.get(id)
      if (state === null) {
        if (current === undefined) return prev
        const next = new Map(prev)
        next.delete(id)
        return next
      }
      if (
        current !== undefined &&
        current.pendingCount === state.pendingCount &&
        current.problem === state.problem &&
        current.label === state.label
      ) {
        return prev
      }
      return new Map(prev).set(id, state)
    })
  }, [])

  const dirty = [...states].filter(([, s]) => s.pendingCount > 0)
  const total = dirty.reduce((sum, [, s]) => sum + s.pendingCount, 0)
  const problems = dirty.flatMap(([, s]) => (s.problem === undefined ? [] : [s.problem]))
  // A failure whose card has since become clean (or was discarded) is no longer true.
  const registered = dirty.map(([id]) => id)
  const dirtyIds =
    order === undefined
      ? registered
      : [
          ...order.filter((id) => registered.includes(id)),
          ...registered.filter((id) => !order.includes(id)),
        ]
  const shownFailures = failures.filter((f) => dirtyIds.includes(f.id))

  const onSave = (): void => {
    if (saving || total === 0 || problems.length > 0) return
    setSaving(true)
    setFailures([])
    void saveSections(handlers.current, dirtyIds, order !== undefined)
      .then(setFailures)
      .finally(() => setSaving(false))
  }

  const saveLatest = useRef(onSave)
  saveLatest.current = onSave
  const context = useMemo<PageSaveContextValue>(
    () => ({ report, handlers, requestSave: () => saveLatest.current() }),
    [report],
  )

  const onDiscard = (): void => {
    setFailures([])
    for (const id of dirtyIds) handlers.current.get(id)?.discard()
  }

  return (
    <PageSaveContext.Provider value={context}>
      <PagePendingContext.Provider value={total}>{children}</PagePendingContext.Provider>
      {shownFailures.length > 0 ? (
        <div
          role="alert"
          data-testid="page-save-failures"
          className="space-y-1 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
        >
          <p className="font-medium">
            {t('settings.pageSave.failed', 'These sections were not saved:')}
          </p>
          <ul className="space-y-0.5">
            {shownFailures.map((f) => (
              <li key={f.id} className="break-words">
                {t('settings.pageSave.failure', '{{section}}: {{message}}', {
                  section: f.label,
                  message: f.message,
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <FormSaveBar
        pendingCount={total}
        saving={saving}
        problem={problems.length > 0 ? problems.join(' ') : undefined}
        onSave={onSave}
        onDiscard={onDiscard}
      />
    </PageSaveContext.Provider>
  )
}

/**
 * Hand a card's draft to the page bar. Returns true when a page hosts it (the
 * card draws no bar of its own), false when the card stands alone.
 */
export function usePageSaveSection(id: string, section: PageSaveSection): boolean {
  const context = useContext(PageSaveContext)
  const report = context?.report
  const handlers = context?.handlers
  if (handlers !== undefined) {
    // Latest closures, read at click time; never a state, so a render does not loop.
    const next = new Map(handlers.current)
    next.set(id, section)
    handlers.current = next
  }
  const { label, pendingCount, problem } = section
  useEffect(() => {
    report?.(id, { label, pendingCount, problem })
  }, [report, id, label, pendingCount, problem])
  useEffect(() => {
    if (report === undefined) return undefined
    return () => {
      report(id, null)
      if (handlers !== undefined) {
        const next = new Map(handlers.current)
        next.delete(id)
        handlers.current = next
      }
    }
  }, [report, handlers, id])
  return context !== null
}

/** Save the whole page now (Enter in a field), or null outside a provider. */
export function usePageSaveRequest(): (() => void) | null {
  return useContext(PageSaveContext)?.requestSave ?? null
}

/** How many changes the page has not saved yet; 0 outside a provider. */
export function usePagePendingCount(): number {
  return useContext(PagePendingContext)
}
