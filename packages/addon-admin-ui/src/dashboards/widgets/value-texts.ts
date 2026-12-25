/** A computed value in words: what it is made of, and why there is none. */
import { type ResolvedWidget, unitDimension } from '@dominevo/types'
import type { TFunction } from 'i18next'
import {
  ArrowLeftRight,
  Calculator,
  type LucideIcon,
  PlugZap,
  Sigma,
  Thermometer,
  Zap,
} from 'lucide-react'

export type ValueAnswer = Extract<ResolvedWidget, { kind: 'value' }>

/** "Sum of 4". */
export const madeOfText = (op: string, total: number, t: TFunction): string =>
  t(`dashboards.value.of.${op}`, { total })

export function valueIcon(op: string, unit: string): LucideIcon {
  if (op === 'difference') return ArrowLeftRight
  if (op === 'formula') return Calculator
  switch (unitDimension(unit)) {
    case 'power':
      return Zap
    case 'energy':
      return PlugZap
    case 'temperature':
      return Thermometer
    default:
      return Sigma
  }
}

/** Why there is no number: the reader is not left to take it for 0. */
export function noValueText({ reason, used, total }: ValueAnswer, t: TFunction): string {
  if (reason !== undefined && reason !== 'unread') return t(`dashboards.value.none.${reason}`)
  return t('dashboards.value.none.unread', { count: total - used, total })
}

/** What of the answer is missing, or nothing. */
export function partialText(op: string, answer: ValueAnswer, t: TFunction): string | null {
  const { used, total } = answer
  if (used >= total) return null
  if (op === 'count') return t('dashboards.value.countUnread', { count: total - used })
  return t('dashboards.value.partial', { op: t(`dashboards.value.op.${op}`), used, total })
}
