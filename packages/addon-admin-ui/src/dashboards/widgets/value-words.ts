/**
 * A computed value in words: what it is made of, and why there is none. No icon and no library of the
 * web page, so the dashboards app says the same words.
 */
import type { ComputedValueSpec, ResolvedWidget } from '@dominevo/types'
import type { Say } from './say'

export type ValueAnswer = Extract<ResolvedWidget, { kind: 'value' }>

/** "Sum of 4". */
export const madeOfText = (op: string, total: number, t: Say): string =>
  t(`dashboards.value.of.${op}`, { total })

/** Nothing the hub can read again: a device of the calculation was removed. */
export const hasRemoved = (spec: ComputedValueSpec): boolean =>
  spec.op !== 'count' && spec.inputs.some(({ deviceId }) => deviceId === null)

/** Why there is no number: the reader is not left to take it for 0. */
export function noValueText({ reason, used, total }: ValueAnswer, t: Say, removed = false): string {
  if (removed) return t('dashboards.value.none.removed')
  if (reason !== undefined && reason !== 'unread') return t(`dashboards.value.none.${reason}`)
  return t('dashboards.value.none.unread', { count: total - used, total })
}

/** The same when it could not be read again, short enough for the two lines a card has under its icon. */
export function oldNoValueText(
  { reason, used, total }: ValueAnswer,
  t: Say,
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
  t: Say,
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
