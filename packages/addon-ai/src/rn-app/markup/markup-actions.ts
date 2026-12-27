/**
 * markup-actions — what a tap inside an answer does, and what a screen reader may do with it. Nothing of an answer
 * happens without one of these: it opens, loads and copies nothing by itself.
 */
import { createContext, useContext } from 'react'
import type { AccessibilityProps } from 'react-native'
import type { TableBlock } from './blocks.js'

export interface MarkupActions {
  /** Shows where the link goes; the person decides there. */
  readonly onLink: (href: string) => void
  readonly onTable: (table: TableBlock) => void
  readonly onCopy: (text: string) => void
}

const NOTHING = (): void => undefined

/** The functions must not change, or every finished block is drawn again. */
export const MarkupActionsContext = createContext<MarkupActions>({
  onLink: NOTHING,
  onTable: NOTHING,
  onCopy: NOTHING,
})

export const useMarkupActions = (): MarkupActions => useContext(MarkupActionsContext)

/** The menu of the answer, on each of its blocks: a screen reader stands on one of them, never on the whole answer. */
export type SpokenActions = Pick<
  AccessibilityProps,
  'accessibilityActions' | 'onAccessibilityAction'
>

export const SpokenActionsContext = createContext<SpokenActions>({})

export const useSpokenActions = (): SpokenActions => useContext(SpokenActionsContext)
