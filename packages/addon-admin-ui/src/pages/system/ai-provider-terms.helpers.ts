/**
 * What an administrator says of an online account: whether its service uses what it is sent, and
 * the quota it keeps to. Pure.
 *
 * A save that touches neither the terms nor the account says nothing of them: the hub keeps what is
 * left out, so ones moved by somebody else meanwhile are not written over. A save that touches
 * either says whether the data is used exactly as the screen shows it: left out, the hub would work
 * it out from the rest.
 */
import type { AccountQuota, LlmProvider, LlmSaveProviderInput, QuotaWindow } from '@dominevo/types'

/** One limit as it is being typed. */
export interface WindowDraft {
  /** Local to the form: a limit has no id of its own. */
  readonly key: number
  readonly counts: QuotaWindow['counts']
  readonly period: QuotaWindow['period']
  readonly limit: string
  readonly reset: QuotaWindow['reset']['kind']
  readonly hour: number
  readonly timeZone: string
  readonly scope: string
}

export interface TermsDraft {
  readonly usesYourData: boolean
  readonly freeOnly: boolean
  readonly windows: readonly WindowDraft[]
}

export const MAX_WINDOWS = 12
const MAX_LIMIT = 1_000_000_000_000

export function newWindow(key: number, timeZone: string): WindowDraft {
  return {
    key,
    counts: 'requests',
    period: 'day',
    limit: '',
    reset: 'rolling',
    hour: 0,
    timeZone,
    scope: '',
  }
}

export function termsOf(
  provider: Pick<LlmProvider, 'usesYourData' | 'quota'> | null,
  timeZone: string,
): TermsDraft {
  return {
    usesYourData: provider?.usesYourData ?? false,
    freeOnly: provider?.quota?.freeOnly ?? false,
    windows: (provider?.quota?.windows ?? []).map((window, key) => ({
      ...newWindow(key, timeZone),
      counts: window.counts,
      period: window.period,
      limit: String(window.limit),
      reset: window.reset.kind,
      ...(window.reset.kind === 'fixed'
        ? { hour: window.reset.hour, timeZone: window.reset.timeZone }
        : {}),
      scope: window.scope ?? '',
    })),
  }
}

/** A typed limit; `null` = not a number the hub takes. */
export function limitOf(typed: string): number | null {
  const value = /^\d+$/.test(typed.trim()) ? Number(typed.trim()) : 0
  return value > 0 && value <= MAX_LIMIT ? value : null
}

function quotaWindow(draft: WindowDraft, limit: number): QuotaWindow {
  const scope = draft.scope.trim()
  return {
    counts: draft.counts,
    period: draft.period,
    limit,
    // A minute is always rolling.
    reset:
      draft.reset === 'fixed' && draft.period !== 'minute'
        ? { kind: 'fixed', hour: draft.hour, timeZone: draft.timeZone }
        : { kind: 'rolling' },
    ...(scope === '' ? {} : { scope }),
  }
}

/** `null` = nothing declared; `undefined` = a limit is not a number yet, so it cannot be saved. */
function quotaOf(draft: TermsDraft): AccountQuota | null | undefined {
  const windows = draft.windows.flatMap((window) => {
    const limit = limitOf(window.limit)
    return limit === null ? [] : [quotaWindow(window, limit)]
  })
  if (windows.length !== draft.windows.length) return undefined
  return windows.length === 0 && !draft.freeOnly ? null : { freeOnly: draft.freeOnly, windows }
}

export function termsAreWrong(draft: TermsDraft): boolean {
  return quotaOf(draft) === undefined
}

/**
 * The part of a save that says the terms. `moved` = the address or the key was edited: the hub may
 * take it for another account, and keeps nothing of the terms of the one before.
 */
export function termsPatch(
  before: TermsDraft,
  now: TermsDraft,
  moved = false,
): Pick<LlmSaveProviderInput, 'usesYourData' | 'quota'> {
  const quota = quotaOf(now)
  // Not a number yet: the form does not save it.
  if (quota === undefined) return {}
  const quotaSame = JSON.stringify(quota) === JSON.stringify(quotaOf(before))
  if (quotaSame && !moved && now.usesYourData === before.usesYourData) return {}
  return { usesYourData: now.usesYourData, ...(quotaSame && !moved ? {} : { quota }) }
}
