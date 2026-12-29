/**
 * Automatic (planning#1665): which model of an ordered list serves a run now. Pure: every fact
 * comes in, nothing is read or stored here.
 *
 * The list is walked in the administrator's order. A model that rests, that does not know a
 * language of the run, that was tried already, or that is online for a person whose day is over is
 * passed over. A model ONLINE that the person did not say yes to is not passed over: the walk stops
 * there and says so, because going on would answer from somewhere else without telling them why.
 * Whoever named no destination is served by one online, the first of the list, and by the house.
 */
import type {
  AiAssistCandidate,
  AiAssistConsentDestination,
  AiAssistConsentNeeded,
  AiAssistDestinationMark,
  AiAssistFailure,
  AiAssistReach,
  AiModelRef,
} from '@dominevo/types'
import { firstUnsupportedLanguage } from './languages.js'
import { reachWithin } from './reach.js'

export interface AutomaticMember {
  /** The model it is, by its stored reference. */
  readonly ref: AiModelRef
  readonly reach: AiAssistReach
  /** As a person is told of it; `null` = the hub cannot name where it goes (never online). */
  readonly candidate: AiAssistCandidate | null
  /** `null` = the model declares none. */
  readonly languages: readonly string[] | null
}

/** What the person said yes to. */
export interface Accepted {
  readonly reach: AiAssistReach
  /**
   * The destinations by name. `null` = only the reach was accepted: it covers ONE destination
   * online for the whole run (`WalkAsk.onlineAsked`), and never a provider that may use what it is
   * sent, which is only ever accepted by name.
   */
  readonly pairs: readonly AiAssistDestinationMark[] | null
}

/** A yes is for one destination WITH the mark it had: either of them moved, and it is a new one. */
export function isNewTo(
  candidate: AiAssistCandidate,
  pairs: readonly AiAssistDestinationMark[],
): boolean {
  if (candidate.reach === 'hub-local') return false
  return !pairs.some(
    (pair) =>
      pair.destinationId === candidate.destinationId &&
      pair.usesYourData === candidate.usesYourData,
  )
}

export function accepts(member: AutomaticMember, accepted: Accepted): boolean {
  if (member.reach === 'hub-local') return true
  if (!reachWithin(member.reach, accepted.reach) || member.candidate === null) return false
  return accepted.pairs === null
    ? !member.candidate.usesYourData
    : !isNewTo(member.candidate, accepted.pairs)
}

/** Each account of the person once, whichever of its models may answer: they say yes to an account. */
export function destinationsOf(members: readonly AutomaticMember[]): AiAssistCandidate[] {
  const seen = new Set<string>()
  return members.flatMap(({ candidate }) => {
    if (candidate === null) return []
    if (candidate.owner === 'mine') {
      if (seen.has(candidate.destinationId)) return []
      seen.add(candidate.destinationId)
    }
    return [candidate]
  })
}

/** Everything the run may use, with what is new: one yes then covers the whole list. */
export function consentListOf(
  members: readonly AutomaticMember[],
  pairs: readonly AiAssistDestinationMark[],
): AiAssistConsentDestination[] {
  return destinationsOf(members).map((candidate) => ({
    ...candidate,
    isNew: isNewTo(candidate, pairs),
  }))
}

export function consentNeeded(
  what: AiAssistConsentNeeded['for'],
  members: readonly AutomaticMember[],
  pairs: readonly AiAssistDestinationMark[],
): AiAssistConsentNeeded {
  return {
    status: 'consent-needed',
    reach: 'hub-cloud',
    for: what,
    destinations: consentListOf(members, pairs),
  }
}

export interface WalkAsk {
  readonly accepted: Accepted
  /** What `accepted` is a yes for. */
  readonly what: 'text' | 'images'
  readonly languages: readonly string[]
  /** The models this run already asked, without an answer. */
  readonly tried: ReadonlySet<string>
  /** The destination online this run was sent to first; `null` = none so far. */
  readonly onlineAsked: string | null
  /** How long until the person's day turns; `null` = it has room, or no limit. It is the house's. */
  readonly dayOverMs: number | null
  readonly now: number
}

export type WalkStep<M extends AutomaticMember> =
  | { readonly kind: 'take'; readonly member: M }
  | { readonly kind: 'consent-needed'; readonly failure: AiAssistConsentNeeded }
  /** Nobody is left. `failure` = why; `null` = everyone was tried. */
  | { readonly kind: 'none'; readonly failure: AiAssistFailure | null }

/** The one destination online that a yes without a name is for. */
function soleOnlineOf(members: readonly AutomaticMember[], ask: WalkAsk): string | null {
  if (ask.onlineAsked !== null) return ask.onlineAsked
  const first = members.find(
    ({ reach, languages }) =>
      reach === 'hub-cloud' && firstUnsupportedLanguage(languages, ask.languages) === null,
  )
  return first?.candidate?.destinationId ?? null
}

/** The day of a person is what they may spend of the house's accounts, not of their own. */
export function countsInDay({ reach, candidate }: AutomaticMember): boolean {
  return reach === 'hub-cloud' && candidate?.owner !== 'mine'
}

export function nextOf<M extends AutomaticMember>(
  members: readonly M[],
  ask: WalkAsk,
): WalkStep<M> {
  const resting: AiAssistCandidate[] = []
  const sole = ask.accepted.pairs === null ? soleOnlineOf(members, ask) : null
  let dayOver = false
  let language = false
  for (const member of members) {
    const { candidate } = member
    if (firstUnsupportedLanguage(member.languages, ask.languages) !== null) {
      language = true
      continue
    }
    // It rests or it failed: a yes that named nobody opens the way to no other one online.
    if (sole !== null && member.reach === 'hub-cloud' && candidate?.destinationId !== sole) continue
    if (countsInDay(member) && ask.dayOverMs !== null) {
      dayOver = true
      continue
    }
    if (candidate?.resting === true) {
      resting.push(candidate)
      continue
    }
    if (ask.tried.has(member.ref)) continue
    if (!accepts(member, ask.accepted)) {
      return {
        kind: 'consent-needed',
        failure: consentNeeded(ask.what, members, ask.accepted.pairs ?? []),
      }
    }
    return { kind: 'take', member }
  }
  return { kind: 'none', failure: whyNobody(resting, { dayOver, language }, ask) }
}

function whyNobody(
  resting: readonly AiAssistCandidate[],
  passed: { readonly dayOver: boolean; readonly language: boolean },
  ask: WalkAsk,
): AiAssistFailure | null {
  if (resting.length > 0) {
    const known = resting.flatMap(({ restingUntil }) =>
      restingUntil === null ? [] : [restingUntil],
    )
    const retryAt = known.length === 0 ? null : Math.min(...known)
    return {
      status: 'limit-reached',
      reason: 'quotas-resting',
      retryAt,
      retryAfterMs: retryAt === null ? null : Math.max(1, retryAt - ask.now),
    }
  }
  if (passed.dayOver) {
    return { status: 'limit-reached', retryAfterMs: ask.dayOverMs, limit: 'tokens-per-day' }
  }
  if (ask.tried.size > 0) return null
  return {
    status: 'unavailable',
    reason: passed.language ? 'language-not-supported' : 'hub-not-configured',
  }
}
