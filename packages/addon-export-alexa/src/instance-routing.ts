/**
 * Which skill a request is for (planning#422, planning#1469). Several skills share one set of
 * URLs, so a request is resolved in this order:
 *
 *   1. the instance id in the PATH (`/directive/:instanceId`): explicit, nothing else is consulted;
 *   2. the `X-Dominevo-Ingress` header, matched against each enabled skill's own token: a
 *      Lambda that already sends its token reaches its skill with no URL change;
 *   3. the DEFAULT skill ({@link resolveDefaultSkill}): the one the un-segmented URLs answer.
 *      The shared public Lambda never names an instance, so it can only ever reach this one.
 *      Its own ingress check still applies afterwards (a public skill never enforces it).
 *
 * A path that names an unknown or disabled skill resolves to nothing: it never falls through to
 * another skill.
 */
import type { SkillMode } from './alexa-settings.js'
import { verifyIngressToken } from './ingress-token.js'

/** What the resolver needs to know about one skill. */
export interface RoutableSkill {
  readonly id: string
  readonly enabled: boolean
  /** The skill's ingress token; empty when it has none yet. */
  readonly ingressToken: string
  /** Which Alexa skill backs it; a public skill is the one the shared Lambda reaches. */
  readonly skillMode: SkillMode
}

/** What a request offers to identify its skill. */
export interface SkillLookup {
  readonly pathInstanceId: string | undefined
  readonly ingressHeader: string | undefined
}

/** The addon id: an upgraded hub's first skill keeps it, and it is the stored identity of the legacy ledger. */
export const LEGACY_SKILL_ID = 'export-alexa'

/** What the default-skill rule reads of one CONFIGURED skill. */
export interface DefaultSkillCandidate {
  readonly id: string
  readonly skillMode: SkillMode
  readonly enabled: boolean
}

/** Why no skill is the default one. */
export type DefaultSkillRefusal =
  | 'no-enabled-skill'
  | 'ambiguous-default-skill'
  | 'default-skill-disabled'

export type DefaultSkillResolution =
  | { readonly kind: 'resolved'; readonly id: string }
  | { readonly kind: 'none'; readonly reason: DefaultSkillRefusal }

/**
 * The skill the un-segmented URLs and a link naming no instance belong to, from the CONFIGURED
 * skills (skills are enabled and disabled at run time: never cache the answer):
 *
 *   a. `export-alexa` when it is enabled (an upgraded hub, or an operator who kept it);
 *   b. `export-alexa` configured but DISABLED: no default. Off means off: its links are not
 *      served by another skill (`default-skill-disabled`). A hub where it does not exist (a fresh
 *      one, or after it was deleted) skips this rule: nothing seeds a stub record under that id;
 *   c. else the only enabled skill;
 *   d. else the only enabled skill in public mode (the shared Lambda is its caller);
 *   e. else none: no skill, or several with no way to tell which the Lambda means.
 */
export function resolveDefaultSkill(
  skills: readonly DefaultSkillCandidate[],
): DefaultSkillResolution {
  const legacy = skills.find((s) => s.id === LEGACY_SKILL_ID)
  if (legacy !== undefined) {
    return legacy.enabled
      ? { kind: 'resolved', id: LEGACY_SKILL_ID }
      : { kind: 'none', reason: 'default-skill-disabled' }
  }
  const enabled = skills.filter((s) => s.enabled)
  const [only, ...rest] = enabled
  if (only === undefined) return { kind: 'none', reason: 'no-enabled-skill' }
  if (rest.length === 0) return { kind: 'resolved', id: only.id }
  const publics = enabled.filter((s) => s.skillMode === 'public')
  const [onlyPublic] = publics
  if (onlyPublic !== undefined && publics.length === 1)
    return { kind: 'resolved', id: onlyPublic.id }
  return { kind: 'none', reason: 'ambiguous-default-skill' }
}

/** The skill a request is for, or why there is none (the reason is for the log line). */
export type SkillPick<T extends RoutableSkill> =
  | { readonly kind: 'picked'; readonly skill: T }
  | { readonly kind: 'none'; readonly reason: 'unknown-instance' | DefaultSkillRefusal }

export function pickSkillOutcome<T extends RoutableSkill>(
  skills: readonly T[],
  lookup: SkillLookup,
): SkillPick<T> {
  const enabled = skills.filter((s) => s.enabled)
  if (lookup.pathInstanceId !== undefined) {
    const named = enabled.find((s) => s.id === lookup.pathInstanceId)
    return named === undefined
      ? { kind: 'none', reason: 'unknown-instance' }
      : { kind: 'picked', skill: named }
  }
  const header = lookup.ingressHeader
  if (header !== undefined && header !== '') {
    const byToken = enabled.find(
      (s) => s.ingressToken !== '' && verifyIngressToken(s.ingressToken, header),
    )
    if (byToken !== undefined) return { kind: 'picked', skill: byToken }
  }
  const fallback = resolveDefaultSkill(skills)
  if (fallback.kind === 'none') return fallback
  const skill = enabled.find((s) => s.id === fallback.id)
  return skill === undefined
    ? { kind: 'none', reason: 'no-enabled-skill' }
    : { kind: 'picked', skill }
}

export function pickSkill<T extends RoutableSkill>(
  skills: readonly T[],
  lookup: SkillLookup,
): T | null {
  const outcome = pickSkillOutcome(skills, lookup)
  return outcome.kind === 'picked' ? outcome.skill : null
}
