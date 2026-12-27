/**
 * The poster of a message about ONE release, in the hub's `artifacts` store like those of "ready to
 * watch". Its one reader is the owner of the rule. It is taken back after a week, or as soon as they
 * may not see the title or use Media any more: the store knows its readers, not what they may see.
 */
import type { IScopedLogger, RecordKindHandle, RecordRow } from '@dominevo/types'
import type { MediaPerson } from '../people.js'
import type { ReadyPosters } from '../posters.js'
import type { ReleasePosterBody } from './record-kinds.js'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS
export const RELEASE_POSTER_KEEP_MS: number = 7 * DAY_MS
export const RELEASE_POSTER_JUDGE_MS: number = 10 * MINUTE_MS
const RETRY_MS = 2 * MINUTE_MS
const READ_PAGE = 200
/** The message never waits longer for its picture. */
export const RELEASE_POSTER_WAIT_MS = 15_000

export interface ReleasePosterWish {
  /** The rule and its window: with the same subject too, every try has the same poster. */
  readonly id: string
  readonly ownerUserId: string
  readonly subjectId: string
  readonly libraryItemId: string
}

export interface ReleasePostersDeps {
  readonly rows: RecordKindHandle<ReleasePosterBody>
  readonly files: Pick<ReadyPosters, 'file' | 'release'>
  readonly people: () => Promise<readonly MediaPerson[]>
  /** Whether that person may see it. A throw: could not be read. */
  readonly maySee: (subjectId: string, userId: string) => Promise<boolean>
  /** Changes when what somebody may see was changed. */
  readonly accessVersion: () => string
  readonly logger: IScopedLogger
  readonly now: () => number
  /** Resolves after `ms`; the spec's own clock. */
  readonly wait: (ms: number) => Promise<void>
}

export class ReleasePosters {
  private judgedVersion: string | null = null
  private nextJudgeAt = 0

  constructor(private readonly deps: ReleasePostersDeps) {}

  /** The poster's artifact id; `null`: the message goes without. Never throws and never waits long. */
  async of(wish: ReleasePosterWish): Promise<string | null> {
    const without = (why: string, detail?: string): null => {
      this.deps.logger.info('release notification goes without its poster', {
        meta: { posterId: wish.id, why, ...(detail === undefined ? {} : { detail }) },
      })
      return null
    }
    const filed = this.file(wish).then(
      (poster) => ('id' in poster ? poster.id : without(poster.why, poster.detail)),
      (error: unknown) => without('failed', String(error)),
    )
    const late = Symbol('late')
    const first = await Promise.race([
      filed,
      this.deps.wait(RELEASE_POSTER_WAIT_MS).then((): typeof late => late),
    ])
    return first === late ? without('too-slow') : first
  }

  private async file(wish: ReleasePosterWish): ReturnType<ReadyPosters['file']> {
    const { rows, files, now } = this.deps
    const { id, ownerUserId, subjectId, libraryItemId } = wish
    const row = (await rows.get(id))?.data
    // A later try may be about another title: the poster of the first one is not its picture.
    const stored = row?.subjectId === subjectId ? row.posters : []
    const kept = stored.filter(({ committed }) => committed)
    const [held] = kept
    if (held !== undefined) return { id: held.artifactId }
    return files.file(id, libraryItemId, [ownerUserId], kept, async (poster) => {
      const readers = poster.readers === null ? null : [...poster.readers]
      const posters = [{ ...poster, readers }]
      await rows.put({ id, at: now(), data: { ownerUserId, subjectId, posters } })
    })
  }

  /** Takes back the posters nobody may read any more. Never throws: the messages do not wait for it. */
  async tidy(): Promise<void> {
    const { deps } = this
    const now = deps.now()
    const version = deps.accessVersion()
    if (version === this.judgedVersion && now < this.nextJudgeAt) return
    let complete = true
    try {
      complete = await this.judgeAll(now)
    } catch (error: unknown) {
      complete = false
      deps.logger.warn('release notifications: the posters could not be judged again', {
        meta: { error: String(error) },
      })
    }
    this.judgedVersion = version
    this.nextJudgeAt = now + (complete ? RELEASE_POSTER_JUDGE_MS : RETRY_MS)
  }

  private async judgeAll(now: number): Promise<boolean> {
    const { rows, files, logger } = this.deps
    const held = await this.held()
    const people = held.length === 0 ? [] : await this.deps.people()
    let complete = true
    for (const { id, at, data } of held) {
      try {
        const why = await this.whyTakenBack(data, now - (at ?? 0), people)
        if (why === null) continue
        await files.release(id)
        await rows.delete(id)
        logger.info('release notification: its poster was taken back', {
          meta: { posterId: id, why },
        })
      } catch (error: unknown) {
        complete = false
        logger.warn('release notifications: a poster could not be judged again', {
          meta: { posterId: id, error: String(error) },
        })
      }
    }
    return complete
  }

  private async whyTakenBack(
    { ownerUserId, subjectId }: ReleasePosterBody,
    ageMs: number,
    people: readonly MediaPerson[],
  ): Promise<string | null> {
    if (ageMs >= RELEASE_POSTER_KEEP_MS) return 'old'
    const access = people.find(({ id }) => id === ownerUserId)?.access ?? 'gone'
    if (access === 'unknown') return null
    if (access !== 'allowed') return access
    return (await this.deps.maySee(subjectId, ownerUserId)) ? null : 'hidden'
  }

  private async held(): Promise<readonly RecordRow<ReleasePosterBody>[]> {
    const held: RecordRow<ReleasePosterBody>[] = []
    let cursor: string | undefined
    do {
      const page = await this.deps.rows.query({
        order: 'id',
        limit: READ_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      held.push(...page.records)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return held
  }
}
