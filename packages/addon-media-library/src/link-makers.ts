import { HeldRead } from './held-read.js'
import { type MediaAccess, type PeopleReads, readMediaPeople } from './notifications/people.js'

/** A TV asks for a film in hundreds of requests; the directory is another process. */
export const LINK_MAKERS_MAX_AGE_MS = 5_000

/**
 * Whether the person an address was made for (a playback link, a converted stream) may still use
 * Media: an enabled account that holds the Media right. Throws when that cannot be read, which is not
 * "they may not". An administrator holds every right, so only the accounts are needed for them.
 */
export function createLinkMakers(
  reads: PeopleReads,
  now: () => number,
): (userId: string) => Promise<boolean> {
  let failures = 0
  let lastFailure: unknown = null
  const people = new HeldRead<ReadonlyMap<string, MediaAccess>>({
    // Nothing tells this process that an account changed: only the age counts. Rights that could not
    // be read move it, so that answer serves who asked and is not kept.
    version: () => failures,
    read: async () => {
      const read = await readMediaPeople(reads, (error) => {
        failures += 1
        lastFailure = error
      })
      return new Map(read.map(({ id, access }) => [id, access]))
    },
    now,
    maxAgeMs: LINK_MAKERS_MAX_AGE_MS,
  })
  return async (userId) => {
    const access = (await people.current()).get(userId)
    if (access === 'unknown') throw new Error('the rights cannot be read', { cause: lastFailure })
    return access === 'allowed'
  }
}
