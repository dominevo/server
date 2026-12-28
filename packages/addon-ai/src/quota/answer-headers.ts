/**
 * What a provider's answer says about the account's quota, read by the NAME of the header and never
 * by who the provider is: `x-ratelimit-remaining-requests`, `X-RateLimit-Reset`,
 * `vendor-ratelimit-tokens-limit`. Most providers send some, some only on a refusal, some nothing.
 */
import type { ObservedQuota } from '@dominevo/types'

export type AnswerHeaders = Readonly<Record<string, string>>

/** Nobody's quota turns later than this: a longer figure is a mistake of the header or of the reading. */
const LONGEST_MS = 32 * 24 * 60 * 60 * 1000
const UNIT_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
}

/** A moment from "59.2", "1m26.4s", an epoch in seconds or milliseconds, or a date. */
export function momentFrom(raw: string, now: number): number | null {
  const at = readMoment(raw.trim(), now)
  if (at === null || !Number.isFinite(at)) return null
  const rounded = Math.ceil(at)
  return rounded < now || rounded > now + LONGEST_MS ? null : rounded
}

function readMoment(value: string, now: number): number | null {
  if (/^\d+(\.\d+)?$/.test(value)) {
    const number = Number(value)
    if (number >= 1e12) return number
    return number >= 1e9 ? number * 1000 : now + number * 1000
  }
  if (/^(\d+(\.\d+)?(ms|s|m|h|d))+$/.test(value)) {
    const parts = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)]
    return parts.reduce((sum, [, n, unit]) => sum + Number(n) * (UNIT_MS[unit ?? ''] ?? 0), now)
  }
  const date = Date.parse(value)
  return Number.isNaN(date) ? null : date
}

function figure(value: string): number | null {
  const [first = ''] = value.split(/[,;]/)
  return /^\d+(\.\d+)?$/.test(first.trim()) ? Number(first) : null
}

type Field = 'limit' | 'remaining' | 'reset'
const FIELDS: readonly Field[] = ['limit', 'remaining', 'reset']

interface QuotaHeader {
  readonly name: string
  readonly field: Field
}

function quotaHeaderOf(header: string): QuotaHeader | null {
  const [, after] = header.toLowerCase().split(/(?:^|-)rate-?limit-/, 2)
  if (after === undefined) return null
  const parts = after.split('-')
  const field = FIELDS.find((one) => parts.includes(one))
  if (field === undefined) return null
  return { field, name: parts.filter((part) => part !== field).join('-') || 'requests' }
}

/** Every figure the answer carries, grouped by what the provider calls it. */
export function observedIn(headers: AnswerHeaders, now: number): ObservedQuota[] {
  const found = new Map<string, ObservedQuota>()
  for (const [header, value] of Object.entries(headers)) {
    const quota = quotaHeaderOf(header)
    if (quota === null) continue
    const { name, field } = quota
    const before = found.get(name) ?? {
      name,
      counts: name.includes('token') ? 'tokens' : 'requests',
      limit: null,
      remaining: null,
      resetsAt: null,
      at: now,
    }
    found.set(name, {
      ...before,
      ...(field === 'reset' ? { resetsAt: momentFrom(value, now) } : { [field]: figure(value) }),
    })
  }
  return [...found.values()].filter(
    ({ limit, remaining, resetsAt }) => limit !== null || remaining !== null || resetsAt !== null,
  )
}

/** When a "too many requests" says to come back; `null` = it does not say. */
export function comeBackAt(headers: AnswerHeaders, now: number): number | null {
  const byName = new Map(Object.entries(headers).map(([name, v]) => [name.toLowerCase(), v]))
  const inMs = byName.get('retry-after-ms')
  const asked =
    (inMs === undefined ? null : momentFrom(`${inMs}ms`, now)) ??
    momentFrom(byName.get('retry-after') ?? '', now)
  if (asked !== null) return asked
  const resets = observedIn(headers, now).flatMap(({ remaining, resetsAt }) =>
    resetsAt === null ? [] : [{ usedUp: remaining === 0, resetsAt }],
  )
  const usedUp = resets.filter((reset) => reset.usedUp).map(({ resetsAt }) => resetsAt)
  if (usedUp.length > 0) return Math.max(...usedUp)
  // It does not say which one is used up: the soonest costs one refused request if it is wrong.
  return resets.length === 0 ? null : Math.min(...resets.map(({ resetsAt }) => resetsAt))
}
