/**
 * What a condition outside an automation may hold. A place that judges how things are at one moment
 * takes fewer kinds of rows, and cannot wait for how long a value has held.
 */
import type { AutomationLeafKind } from '@dominevo/types'
import { createContext, useContext } from 'react'

export interface ConditionLimits {
  /** The kinds a row can be; the others are not offered. Without them, every kind. */
  readonly kinds?: readonly AutomationLeafKind[]
  /** A value can be asked to have held for some time. */
  readonly holds: boolean
}

const NO_LIMITS: ConditionLimits = { holds: true }

export const ConditionLimitsContext = createContext<ConditionLimits>(NO_LIMITS)

export const useConditionLimits = (): ConditionLimits => useContext(ConditionLimitsContext)
