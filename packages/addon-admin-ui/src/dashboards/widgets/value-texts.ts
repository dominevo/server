/** A computed value in words: what it is made of, and why there is none. */
import { type ComputedValueSpec, type ResolvedWidget, unitDimension } from '@dominevo/types'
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

/** Nothing the hub can read again: a device of the calculation was removed. */
export const hasRemoved = (spec: ComputedValueSpec): boolean =>
  spec.op !== 'count' && spec.inputs.some(({ deviceId }) => deviceId === null)

/** Why there is no number: the reader is not left to take it for 0. */
export function noValueText(
  { reason, used, total }: ValueAnswer,
  t: TFunction,
  removed = false,
): string {
  if (removed) return t('dashboards.value.none.removed')
  if (reason !== undefined && reason !== 'unread') return t(`dashboards.value.none.${reason}`)
  return t('dashboards.value.none.unread', { count: total - used, total })
}

/** The same when it could not be read again, short enough for the two lines a card has under its icon. */
export function oldNoValueText(
  { reason, used, total }: ValueAnswer,
  t: TFunction,
  removed = false,
): string {
  const why = removed
    ? t('dashboards.value.removed')
    : reason === undefined || reason === 'unread'
      ? t('dashboards.auto.unread', { count: total - used, total })
      : t('dashboards.tile.unavailable')
  return `${why} · ${t('dashboards.auto.old')}`
}

/** What of the answer is missing, or nothing. */
export function partialText(
  op: string,
  answer: ValueAnswer,
  t: TFunction,
  removed = false,
): string | null {
  const { used, total } = answer
  if (used >= total) return null
  if (op === 'count') return t('dashboards.value.countUnread', { count: total - used })
  return t(removed ? 'dashboards.value.partialRemoved' : 'dashboards.value.partial', {
    op: t(`dashboards.value.op.${op}`),
    used,
    total,
  })
}
