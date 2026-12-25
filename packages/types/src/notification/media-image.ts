/**
 * media-image — the ONE picture choice of a notification rule (D897, D1249).
 *
 * A rule says what its picture SHOWS: `clean` (the whole scene, the default),
 * `crop` (the subject cut out of it) or `none`. Nothing is ever drawn on it.
 * The drawings — boxes, zones, the subject's path — belong to the debug tools:
 * the review the app draws itself, and the debug still a `debugTools` target
 * that is not the app gets. Neither is a rule's picture choice.
 *
 * An absent `image` is a legal stored state and means {@link NC_MEDIA_IMAGE_DEFAULT}
 * for every rule kind; it is resolved where it is used and never written back.
 */
import type { NcMediaImage, NcMediaPolicy } from '../capabilities/notification-rules.cap.js'
import {
  type NcRuleKind,
  type NcRuleSectionSubject,
  ruleKindOf,
  ruleKindSpec,
} from './rule-kinds.js'

/** Every mode, in the order an editor offers them: the default first. */
export const NC_MEDIA_IMAGE_MODES: readonly NcMediaImage[] = ['clean', 'crop', 'none']

/** What a rule that stores no choice ships, whatever its kind. */
export const NC_MEDIA_IMAGE_DEFAULT: NcMediaImage = 'clean'

/**
 * The modes a rule of this kind can honour. A kind that carries no media gets
 * none (its row ships text, or — an alarm — its SOURCE rule's picture); a kind
 * whose subject has no region of the frame (a sound) is never offered `crop`.
 */
export function imageModesForKind(kind: NcRuleKind): readonly NcMediaImage[] {
  const spec = ruleKindSpec(kind)
  if (!spec.carriesMedia) return []
  return spec.carriesSubjectCrop
    ? NC_MEDIA_IMAGE_MODES
    : NC_MEDIA_IMAGE_MODES.filter((mode) => mode !== 'crop')
}

/** A mode the kind cannot honour, mapped to the nearest one it can. */
function clampToKind(mode: NcMediaImage, kind: NcRuleKind): NcMediaImage {
  const offered = imageModesForKind(kind)
  if (offered.length === 0 || offered.includes(mode)) return mode
  return NC_MEDIA_IMAGE_DEFAULT
}

/** The mode a rule's picture is rendered in: the stored one, else the default, clamped to the kind. */
export function resolveNcMediaImage(media: NcMediaPolicy, kind: NcRuleKind): NcMediaImage {
  return clampToKind(media.image ?? NC_MEDIA_IMAGE_DEFAULT, kind)
}

/**
 * The stored shape of a media policy: a mode the kind cannot honour becomes one
 * it can. An absent choice STAYS absent. Every other field is carried through
 * untouched. Pure; never throws.
 */
export function normalizeNcMediaPolicy(
  media: NcMediaPolicy,
  rule: NcRuleSectionSubject,
): NcMediaPolicy {
  if (media.image === undefined) return media
  const image = resolveNcMediaImage(media, ruleKindOf(rule))
  return image === media.image ? media : { ...media, image }
}

/**
 * Why a media policy cannot be SAVED on this rule, or null: a mode the rule's
 * kind cannot honour. Server-side and editor alike.
 */
export function ncMediaPolicyError(
  media: NcMediaPolicy,
  rule: NcRuleSectionSubject,
): string | null {
  if (media.image === undefined) return null
  const kind = ruleKindOf(rule)
  const offered = imageModesForKind(kind)
  if (offered.length === 0 || offered.includes(media.image)) return null
  return `media.image '${media.image}' is not available for a ${kind} rule (offered: ${offered.join(', ')})`
}
