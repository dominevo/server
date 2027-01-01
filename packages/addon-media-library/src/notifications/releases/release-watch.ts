/**
 * Follows the dates of every followed title, whoever has a rule: each time the catalogue of one
 * answered again, what is new is written down next to the dates it was compared with. Looked at
 * once a pass, from what the daily refresh stored; a refresh that failed stored nothing, so it is never
 * "the date is gone". A title seen for the first time, or followed again, is only written down.
 */
import type { IScopedLogger, RecordKindHandle } from '@dominevo/types'
import { dayOf } from '../../calendar-day.js'
import type { DatedFollow, FollowService, TitleRef } from '../../follow-service.js'
import { titleKeyOf } from '../title-key.js'
import type { DateChange, ReleaseDatesBody, SeasonChange } from './record-kinds.js'
import { afterRead } from './release-dates.js'

const READ_PAGE = 200

export interface ReleaseWatchDeps {
  readonly rows: RecordKindHandle<ReleaseDatesBody>
  readonly follows: Pick<FollowService, 'datedFollows'>
  readonly logger: IScopedLogger
  readonly now: () => number
}

const seenAs = ({ followedAt, checkedAt }: { followedAt: number; checkedAt: number }): string =>
  `${String(followedAt)}:${String(checkedAt)}`

export class ReleaseWatch {
  /** The read each title was last compared at, by title; `null`: not read from the store yet. */
  private seen: Map<string, string> | null = null
  private failure: string | null = 'not looked at yet'

  constructor(private readonly deps: ReleaseWatchDeps) {}

  /** Never throws: until it works again {@link changesOf} does, and what is due stays owed. */
  async observe(): Promise<void> {
    try {
      for (const follow of await this.deps.follows.datedFollows()) await this.look(follow)
      this.failure = null
    } catch (error: unknown) {
      const failure = String(error)
      if (failure !== this.failure) {
        this.deps.logger.warn('release news: the dates of the followed titles were not compared', {
          meta: { error: failure },
        })
      }
      this.failure = failure
    }
  }

  /** What is new of the announced seasons of a title. Throws like {@link changesOf}. */
  async seasonChangesOf(title: TitleRef): Promise<readonly SeasonChange[]> {
    return (await this.rowOf(title))?.seasonChanges ?? []
  }

  /** The changes kept for a title. Throws when the last look failed: "no news" is not known then. */
  async changesOf(title: TitleRef): Promise<readonly DateChange[]> {
    return (await this.rowOf(title))?.changes ?? []
  }

  private async rowOf({ kind, tmdbId }: TitleRef): Promise<ReleaseDatesBody | null> {
    if (this.failure !== null) throw new Error(`the dates were not compared: ${this.failure}`)
    return (await this.deps.rows.get(titleKeyOf(kind, tmdbId)))?.data ?? null
  }

  private async look(follow: DatedFollow): Promise<void> {
    const { title, followedAt, checkedAt, announced, numberedElsewhere, parts } = follow
    if (checkedAt === null) return
    const seen = (this.seen ??= await this.stored())
    const id = titleKeyOf(title.kind, title.tmdbId)
    const read = { followedAt, checkedAt }
    if (seen.get(id) === seenAs(read)) return
    const { rows, now, logger } = this.deps
    const before = (await rows.get(id))?.data ?? null
    const at = now()
    const latest = { ...read, announced, numberedElsewhere, parts: await parts() }
    const after = afterRead(before, latest, at, dayOf(at))
    if (after !== null) {
      await rows.put({ id, at, data: after })
      const count = [...after.changes, ...(after.seasonChanges ?? [])].filter(
        (change) => change.at === at,
      ).length
      if (count > 0) logger.info('release news: the dates of a title changed', { meta: { count } })
    }
    seen.set(id, seenAs(read))
  }

  private async stored(): Promise<Map<string, string>> {
    const seen = new Map<string, string>()
    let cursor: string | undefined
    do {
      const page = await this.deps.rows.query({
        order: 'id',
        limit: READ_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const { id, data } of page.records) seen.set(id, seenAs(data))
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return seen
  }
}
