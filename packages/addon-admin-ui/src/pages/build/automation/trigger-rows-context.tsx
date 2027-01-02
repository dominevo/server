/**
 * The automation's trigger rows, for the rows that refer to them. A
 * `triggered-by` row sits anywhere in the rules or in a step's condition, far
 * from the tree it names: the editor provides the tree once, here.
 */
import {
  type AutomationWhen,
  forEachLeaf,
  isEventLeaf,
  type SourceCandidate,
} from '@dominevo/types'
import { createContext, type ReactNode, useContext, useMemo } from 'react'
import {
  type SourceEndWords,
  sourceEndWordsOf,
} from '../../../components/device-do-action/turn-off'
import { type TriggerRow, triggerRowsOf } from './triggered-by-model'

const NO_ROWS: readonly TriggerRow[] = []
/** `null` outside an automation: a standalone action list or a scheduler has no trigger rows. */
const TriggerRowsContext = createContext<readonly TriggerRow[] | null>(null)
/** How the end of what starts the automation is said; `null` when it has no end, and outside one. */
const SourceEndContext = createContext<SourceEndWords | null>(null)

/** The words for the end of the tree's triggers, when every one of them is a two-state reading. */
export function sourceEndOfWhen(when: AutomationWhen): SourceEndWords | null {
  const triggers: SourceCandidate[] = []
  forEachLeaf(when, (leaf) => {
    if (isEventLeaf(leaf)) triggers.push(leaf)
  })
  return sourceEndWordsOf(triggers)
}

export interface TriggerRowsProviderProps {
  /** The automation's `when` tree. */
  readonly when: AutomationWhen
  readonly children: ReactNode
}

export function TriggerRowsProvider({ when, children }: TriggerRowsProviderProps) {
  const rows = useMemo(() => triggerRowsOf(when), [when])
  const sourceEnd = useMemo(() => sourceEndOfWhen(when), [when])
  return (
    <TriggerRowsContext.Provider value={rows}>
      <SourceEndContext.Provider value={sourceEnd}>{children}</SourceEndContext.Provider>
    </TriggerRowsContext.Provider>
  )
}

/**
 * How "when the source ends" is said for a "Turn on" step of the automation being edited, or null
 * when it cannot be offered: a trigger has no end, or nothing here is started by a trigger.
 */
export function useSourceEnd(): SourceEndWords | null {
  return useContext(SourceEndContext)
}

/** The named trigger rows of the automation being edited; empty outside one. */
export function useTriggerRows(): readonly TriggerRow[] {
  return useContext(TriggerRowsContext) ?? NO_ROWS
}

/**
 * Whether the editor around is an automation's. Outside one nothing starts the
 * run, so "started by" is not offered there (the save refuses it anyway).
 */
export function useInsideAutomation(): boolean {
  return useContext(TriggerRowsContext) !== null
}
