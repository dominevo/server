import { HeldRead } from './held-read.js'

/** What the user directory says about a person, as far as a link of theirs is concerned. */
export interface DirectoryUser {
  readonly id: string
  readonly disabled: boolean
}

/** A TV asks for a film in hundreds of requests; the directory is another process. */
export const LINK_MAKERS_MAX_AGE_MS = 5_000

/**
 * Whether the person a link was made for still has an account they can sign in with. Throws when the
 * directory cannot be read: that is not "their account is gone".
 */
export function createLinkMakers(
  listUsers: () => Promise<readonly DirectoryUser[]>,
  now: () => number,
): (userId: string) => Promise<boolean> {
  const active = new HeldRead<ReadonlySet<string>>({
    // Nothing tells this process that an account changed: only the age counts.
    version: () => 0,
    read: async () =>
      new Set((await listUsers()).filter((user) => !user.disabled).map((user) => user.id)),
    now,
    maxAgeMs: LINK_MAKERS_MAX_AGE_MS,
  })
  return async (userId) => (await active.current()).has(userId)
}
