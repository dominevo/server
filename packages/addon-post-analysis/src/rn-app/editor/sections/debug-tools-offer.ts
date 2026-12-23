import { deliverableFields } from '../../form/rule-field-support.js'
import type { Target, TargetKind } from '../../form/nc-wire.js'
import { NOTIFIER_GROUP_KIND } from '../../nc-model.js'

/**
 * Which `debugTools` switch a notifier gets (planning#1499): `app` = the notifier is the app's own
 * and can draw the review bar; `group` = one drawn picture, plus the review set for the group's app
 * members; `other` = it gets one drawn picture. Absent = not offered.
 */
export type DebugToolsOffer = 'app' | 'group' | 'other'

/**
 * Read from the notifier kind's declaration, like the admin page: the switch needs the kind to
 * deliver `attachments` (`sanitizeTargetOverride` drops the flag otherwise), and an app notifier is
 * the kind declaring the `live-grant` media type (the hub's `liveGrant` trait, dispatcher
 * `oneStillRow`). A group declares it too, but the hub serves a group ONE drawn picture and its app
 * members the review set, so a group reads as `group`. A kind the catalog does not describe (or an
 * unanswered query) offers nothing: the wording would be a guess.
 */
export function debugToolsOffer(
  target: Pick<Target, 'kind' | 'addonId'>,
  kinds: readonly TargetKind[] | undefined,
  carriesMedia: boolean,
): DebugToolsOffer | undefined {
  // A rule kind whose subject owns no frame (system events, alarm panel, device events) has no
  // picture to box: the hub finds no media owner for it (dispatcher `resolveStill`, test-event
  // `triggerCanCarryStill`), so the flag would change nothing.
  if (!carriesMedia) return undefined
  const declared = kinds?.find(
    (candidate) => candidate.kind === target.kind && candidate.addonId === target.addonId,
  )
  if (declared === undefined) return undefined
  if (!deliverableFields(declared.caps).includes('attachments')) return undefined
  if (target.kind === NOTIFIER_GROUP_KIND) return 'group'
  return declared.caps.attachments.mediaTypes.includes('live-grant') ? 'app' : 'other'
}
