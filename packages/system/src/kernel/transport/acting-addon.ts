/**
 * The addon a grouped child acts for (the records owner, the migration author).
 *
 * A grouped runner is stamped with its GROUP id by the transport, and the group can change when
 * the grouping does; the data of the caps below is keyed by the ADDON, which never changes. The
 * child therefore claims the addon it acts for, and the parent checks the claim against its own
 * runner map before it stamps the call with it.
 */

/**
 * The caps whose rows and secret refs are keyed by the calling ADDON, not by its runner.
 * `keychain`: a secret belongs to one addon. Asked as a group, every member could read the others'.
 * `integrations`: `adoptInstanceRows` lets an addon state rows of its OWN instances only, so a
 * grouped addon stamped with its group was refused its own rows and its migration blocked it.
 * `notification-send`: an occurrence key and a rate limit belong to one addon, never to the group.
 * `notification-answers`: the owner checks that the notification centre hands over, by its addon id.
 * `notification-audience`: the same check, for the question who may be told about a subject.
 * `calendar-digest-adoption`: the same check, for the one hand-over of the digest rules.
 * `services`: the same check, for the values read on behalf of the owner of a rule.
 */
export const ADDON_KEYED_CAPS: readonly string[] = [
  'keychain',
  'records',
  'migrations',
  'integrations',
  'notification-send',
  'notification-answers',
  'notification-audience',
  'calendar-digest-adoption',
  'services',
]

/** A child claimed an addon its runner does not host. Typed so a caller can tell it from a crash. */
export class ActingAddonRefusedError extends Error {
  readonly code = 'acting-addon-not-hosted'
  constructor(
    readonly runnerId: string,
    readonly claimedAddonId: string,
  ) {
    super(
      `acting-addon-not-hosted: runner "${runnerId}" does not host addon "${claimedAddonId}"; the call is refused`,
    )
    this.name = 'ActingAddonRefusedError'
  }
}
