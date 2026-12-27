/**
 * Who may be told about a release (planning#1661). Most of what comes out is not in the library yet,
 * so it has no library id: it is named by its follow, and judged by the rule the calendar is cut by.
 */
import type { IScopedLogger } from '@dominevo/types'
import { isLimitedBy, mayBeTold } from '../../collection-view.js'
import type { FollowService, SeesTitle, TitleRef } from '../../follow-service.js'
import type { LibraryStore } from '../../library-store.js'

const SUBJECT_ID = /^follow:(series|movie):(\d+):(.+)$/

export interface ReleaseAudienceDeps {
  readonly store: Pick<LibraryStore, 'titleRuleFor'>
  readonly follows: Pick<FollowService, 'copiesOf'>
  readonly logger: IScopedLogger
}

/** How the subject of a notification names a followed title. */
export function releaseSubjectId({ kind, tmdbId, followId }: TitleRef): string {
  return `follow:${kind}:${String(tmdbId)}:${followId}`
}

/** The title a subject id names; `null` for an id of the library. */
export function releaseSubjectRef(id: string): TitleRef | null {
  const [, kind, tmdbId, followId] = SUBJECT_ID.exec(id) ?? []
  if (kind === undefined || tmdbId === undefined || followId === undefined) return null
  return { kind: kind === 'movie' ? 'movie' : 'series', tmdbId: Number(tmdbId), followId }
}

/**
 * What a person may be told of a title, from what they may see: with an age limit, no movie whose rating
 * was not read, also when they are shown the titles that have none.
 */
export function tellingRule(sees: SeesTitle): SeesTitle {
  const viewer = { sees, isLimited: isLimitedBy(sees) }
  return (...held) => mayBeTold(held, viewer)
}

/**
 * Those of `userIds` who may be told of EVERY one of these titles. A person whose own rule cannot be read is
 * left out and the others are answered; when nobody's can be read this throws, so a store that is
 * down is never told as "may not".
 */
export async function whoMaySeeReleases(
  deps: ReleaseAudienceDeps,
  refs: readonly TitleRef[],
  userIds: readonly string[],
): Promise<readonly string[]> {
  const titles = await deps.follows.copiesOf(refs)
  const seen: string[] = []
  let unread = 0
  let failure: unknown
  for (const userId of userIds) {
    let sees: SeesTitle
    try {
      sees = tellingRule(await deps.store.titleRuleFor(userId))
    } catch (error: unknown) {
      unread += 1
      failure ??= error
      continue
    }
    if (titles.every((held) => sees(...held))) seen.push(userId)
  }
  if (unread > 0 && unread === userIds.length) throw failure
  if (unread > 0) {
    deps.logger.warn('some people are told about no release: what they may see could not be read', {
      meta: { count: unread, error: String(failure) },
    })
  }
  return seen
}
