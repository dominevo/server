/**
 * What an opened notification shows first (planning#1715): the camera live, its clip or GIF, or the
 * debug tools. A rule says it (`opensOn`) and one destination may say otherwise
 * (`targetOverrides[id].opensOn`). ABSENT means it opens on the first attachment; that is never a
 * value of its own, so nothing stores or sends a word for it.
 *
 * It is a preference and nothing waits for it: the hub sends it only when the notification has what
 * it names (`opens-on-field.ts` of the notification centre), and live connects when the person opens.
 *
 * Imports no capability at run time: the cap schemas import this module.
 */
import { z } from 'zod'

export const NOTIFICATION_OPENS_ON = ['live', 'clip', 'debug'] as const
export const NotificationOpensOnSchema = z.enum(NOTIFICATION_OPENS_ON)
export type NotificationOpensOn = z.infer<typeof NotificationOpensOnSchema>

/**
 * The same as a STORED rule or a sent notification is READ: a value this version does not know (a
 * later version wrote it) is no choice, so the rule keeps firing and the notification arrives. What
 * a person saves is judged by the strict one above.
 */
export const StoredOpensOnSchema = NotificationOpensOnSchema.optional().catch(undefined)

/**
 * The choice of ONE destination: absent = what the rule says, `null` = as with no choice (the first
 * attachment), although the rule says something.
 */
export const TargetOpensOnSchema = NotificationOpensOnSchema.nullable().optional()
export type TargetOpensOn = z.infer<typeof TargetOpensOnSchema>
export const StoredTargetOpensOnSchema = TargetOpensOnSchema.catch(undefined)

/** What this destination opens on; `undefined` = the first attachment. */
export function opensOnFor(
  rule: NotificationOpensOn | undefined,
  own: { readonly opensOn?: TargetOpensOn } | undefined,
): NotificationOpensOn | undefined {
  const chosen = own?.opensOn === undefined ? rule : own.opensOn
  return chosen ?? undefined
}
