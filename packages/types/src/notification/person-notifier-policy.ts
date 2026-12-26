/**
 * What a person who is not an administrator may do with a notifier of one kind (planning#1600). The
 * ONE place for the rule: a person must not be able to aim the hub at an address of their choice, so
 * a kind says itself what is theirs, and what it does not say is an administrator's.
 */
import { z } from 'zod'

export const PersonNotifierPolicySchema = z.object({
  /**
   * A person may add a notifier of this kind. Only for a kind whose messages go to a fixed vendor
   * host: never where a person types a host, a URL, a mail server or a command. Absent: administrators only.
   */
  create: z.literal(true).optional(),
  /** The form keys of the account and the recipient a person fills. A custom server is never one. */
  account: z.array(z.string()).optional(),
  /** The form keys a person may change on any notifier of theirs: neither an address nor a secret. */
  preferences: z.array(z.string()).optional(),
})
export type PersonNotifierPolicy = z.infer<typeof PersonNotifierPolicySchema>

/** `undefined` is a kind that says nothing: an administrator's. */
export function personMayCreateNotifier(policy: PersonNotifierPolicy | undefined): boolean {
  return policy?.create === true
}

/** The keys a person may set, and so be shown, when they add a notifier of a kind. */
export function personKeysOfKind(policy: PersonNotifierPolicy | undefined): ReadonlySet<string> {
  return new Set([
    ...(personMayCreateNotifier(policy) ? (policy?.account ?? []) : []),
    ...(policy?.preferences ?? []),
  ])
}

/**
 * The same for a notifier that exists. `setKeys` are the form keys it holds a value for (not the
 * form's default). One that holds anything a person could not have set was aimed by an administrator:
 * its account goes with the address it is sent to, and only the preferences stay the person's.
 */
export function personKeysOfNotifier(
  policy: PersonNotifierPolicy | undefined,
  setKeys: readonly string[],
): ReadonlySet<string> {
  const keys = personKeysOfKind(policy)
  return setKeys.every((key) => keys.has(key)) ? keys : new Set(policy?.preferences ?? [])
}
