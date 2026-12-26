/**
 * What only an administrator may put in a notification rule, whichever way the rule is saved: the
 * `nc.*` actions and the rules offered through `notification-source` ask the same question here.
 */
import { isDeepStrictEqual } from 'node:util'

/**
 * Rule fields only an admin may author.
 *
 * `actions` runs cap methods on devices when the rule fires (a lock, a siren),
 * and `targetUsers` delivers to OTHER people's phones. A personal rule owned by
 * a non-admin must not be able to do either, and the phone's mirror stripping
 * them was the only thing stopping it. `tags` (D1054) feeds the fleet-wide tag
 * registry, which only an admin curates (`setRuleTags` is admin too); a
 * non-admin save that sends no `tags` keeps the stored ones through the merge.
 */
export const NC_ADMIN_ONLY_RULE_FIELDS = ['actions', 'targetUsers', 'tags'] as const
export type NcAdminOnlyRuleField = (typeof NC_ADMIN_ONLY_RULE_FIELDS)[number]
export type NcAdminOnlyRuleInput = Partial<Record<NcAdminOnlyRuleField, unknown>>

/** An empty list says the same as an absent field: nobody, nothing. */
function normalizeAdminOnlyValue(value: unknown): unknown {
  return Array.isArray(value) && value.length === 0 ? undefined : value
}

/**
 * The first admin-only field `input` CHANGES or CLEARS against what is `stored`.
 *
 * It looks for a CHANGE, not an ECHO: a value deep-equal to what the rule
 * already stores (`stored`) passes, so a client that round-trips a rule an
 * admin wired (the viewer's editor sends the whole rule back) never fails an
 * owner's unrelated save. On create there is nothing stored, so any non-empty
 * value is a change. An empty list counts as absent on both sides.
 *
 * Clearing counts too, deliberately: authoring a field and removing it are
 * the same authority. A non-admin who could clear `actions` could silently
 * disarm the siren an admin wired onto his rule, and one who could clear
 * `targetUsers` could cut the other people an admin addressed off it. The
 * owner keeps every other edit (and every other `clear` key); these two stay
 * the admin's to change in either direction.
 */
export function changedAdminOnlyField(
  input: NcAdminOnlyRuleInput,
  stored: NcAdminOnlyRuleInput = {},
): NcAdminOnlyRuleField | undefined {
  return NC_ADMIN_ONLY_RULE_FIELDS.find(
    (field) =>
      input[field] !== undefined &&
      !isDeepStrictEqual(
        normalizeAdminOnlyValue(input[field]),
        normalizeAdminOnlyValue(stored[field]),
      ),
  )
}
