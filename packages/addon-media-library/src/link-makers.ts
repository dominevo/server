import { HeldRead } from './held-read.js'
import { type PeopleReads, readMediaPeople } from './notifications/people.js'

/** A TV asks for a film in hundreds of requests; the directory is another process. */
export const LINK_MAKERS_MAX_AGE_MS = 5_000

/**
 * Whether the person an address was made for (a playback link, a converted stream) may still use
 * Media: an enabled account that holds the Media right. Throws when the accounts or the rights cannot
 * be read: that is not "they may not".
 */
export function createLinkMakers(
  reads: PeopleReads,
  now: () => number,
): (userId: string) => Promise<boolean> {
  const allowed = new HeldRead<ReadonlySet<string>>({
    // Nothing tells this process that an account changed: only the age counts.
    version: () => 0,
    read: async () => {
      const people = await readMediaPeople(reads, (error) => {
        throw error
      })
      return new Set(people.filter(({ access }) => access === 'allowed').map(({ id }) => id))
    },
    now,
    maxAgeMs: LINK_MAKERS_MAX_AGE_MS,
  })
  return async (userId) => (await allowed.current()).has(userId)
}
