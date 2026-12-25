import { deliverableFields } from '../../form/rule-field-support.js'
import type { Target, TargetKind } from '../../form/nc-wire.js'
import { NOTIFIER_GROUP_KIND } from '../../nc-model.js'

/**
 * Which `debugTools` switch a notifier gets (planning#1499): `app` = the notifier is the app's own
 * and draws the review itself; `group` = each member gets what its own kind can show; `second` =
 * the notifier takes several pictures, so the drawn one follows the rule's own; `instead` = it
 * takes one, so the drawn one replaces it. Absent = not offered.
 */
export type DebugToolsOffer = 'app' | 'group' | 'second' | 'instead'

/**
 * Read from the notifier kind's declaration, like the admin page: the switch needs the kind to
 * deliver `attachments` (`sanitizeTargetOverride` drops the flag otherwise), and an app notifier is
 * the kind declaring the `live-grant` media type (the hub's `liveGrant` trait). A group declares it
 * too, but the hub decides per member, so a group reads as `group`. `second` needs a kind that takes
 * two or more images, the hub's own `severalImages` test. A kind the catalog does not describe (or an
 * unanswered query) offers nothing: the wording would be a guess.
 */
export function debugToolsOffer(
  target: Pick<Target, 'kind' | 'addonId'>,
  kinds: readonly TargetKind[] | undefined,
  ruleHasPictures: boolean,
): DebugToolsOffer | undefined {
  // A rule that ships no picture has nothing to box (see `ruleKindHasPictures`).
  if (!ruleHasPictures) return undefined
  const declared = kinds?.find(
    (candidate) => candidate.kind === target.kind && candidate.addonId === target.addonId,
  )
  if (declared === undefined) return undefined
  if (!deliverableFields(declared.caps).includes('attachments')) return undefined
  if (target.kind === NOTIFIER_GROUP_KIND) return 'group'
  const { mediaTypes, max } = declared.caps.attachments
  if (mediaTypes.includes('live-grant')) return 'app'
  return mediaTypes.includes('image') && max >= 2 ? 'second' : 'instead'
}
