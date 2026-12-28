/** What every answer of `home-read` is built with: nothing unknown is ever written as a figure. */
import {
  HOME_READ_MAX_UNREAD,
  type HomeAnswer,
  type HomeBlock,
  type HomeCell,
  type HomeLabel,
  type HomeUnread,
  type HomeUnreadReason,
} from '@dominevo/types'
import type { DeviceRead } from './home-statuses.js'

type Values = Extract<HomeBlock, { type: 'values' }>['values']

export function answer(
  parts: Partial<HomeAnswer['about']> & Partial<Omit<HomeAnswer, 'about'>>,
): HomeAnswer {
  return {
    about: {
      place: parts.place ?? null,
      count: parts.count ?? null,
      atLeast: parts.atLeast ?? false,
    },
    block: parts.block ?? null,
    more: parts.more ?? 0,
    hint: parts.hint ?? null,
    unread: parts.unread ?? null,
    credit: parts.credit ?? null,
  }
}

/** The sentences that apply, as one hint. */
export const sentences = (...parts: readonly (string | false | null)[]): string | null =>
  parts.filter((part) => part !== false && part !== null).join(' ') || null

const two = (value: number): string => String(value).padStart(2, '0')
export const timeText = (ms: number): string => {
  const at = new Date(ms)
  return `${two(at.getHours())}:${two(at.getMinutes())}`
}
export const dayText = (at: Date): string =>
  `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`

export interface NotRead {
  readonly name: string | null
  readonly reason: HomeUnreadReason
  /** `null` = not known since when. */
  readonly sinceMs: number | null
}

/** Why one capability of a device has no answer; `null` = it has one. */
export function notRead({ device, caps, statuses }: DeviceRead, cap: string): NotRead | null {
  if (!caps.includes(cap)) return null
  if (!device.online) {
    return { name: device.name, reason: 'offline', sinceMs: device.lastSeenAt ?? null }
  }
  return statuses[cap] === undefined
    ? { name: device.name, reason: 'no_answer', sinceMs: null }
    : null
}

/** Older than this, a figure is not what is true now. */
export const OLD_AFTER_MS = 3_600_000

/** A figure shown although it is old, with when it was read; `null` = it is fresh. */
export function oldReading(name: string, readAtMs: number, nowMs: number): NotRead | null {
  if (nowMs - readAtMs <= OLD_AFTER_MS) return null
  return { name, reason: 'old', sinceMs: readAtMs > 0 ? readAtMs : null }
}

/** `09:10` of today, `2026-12-26 09:10` of another day. */
export function momentText(ms: number, nowMs: number): string {
  const day = dayText(new Date(ms))
  return day === dayText(new Date(nowMs)) ? timeText(ms) : `${day} ${timeText(ms)}`
}

/** Counted and named, one item for each thing; `null` when everything was read. */
export function unreadOf(items: readonly (NotRead | null)[], nowMs: number): HomeUnread | null {
  const left = items.filter((item) => item !== null)
  if (left.length === 0) return null
  return {
    count: left.length,
    items: left.slice(0, HOME_READ_MAX_UNREAD).map(({ name, reason, sinceMs }) => ({
      name,
      reason,
      since: sinceMs === null ? null : momentText(sinceMs, nowMs),
    })),
  }
}

export const rounded = (value: number | null | undefined, digits = 0): number | null =>
  value === null || value === undefined ? null : Number(value.toFixed(digits))

/** Only what the home reported: a figure nobody reports is left out, never a zero. */
export function reported(
  values: readonly (readonly [HomeLabel, HomeCell | undefined, string | null])[],
): Values {
  return values.flatMap(([label, value, unit]) =>
    value === null || value === undefined ? [] : [{ label, value, unit }],
  )
}
