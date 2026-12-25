/**
 * The stored occurrences: what became ready and who still has to hear about it. An occurrence is
 * written when its first file appears, so a stop of the hub loses neither an open window nor a
 * target that is owed.
 */
import { randomUUID } from 'node:crypto'
import type { RecordKindHandle, RecordRow, RecordWhere } from '@dominevo/types'
import type { FollowedSubject } from '../follow-service.js'
import { type AnnouncedBody, type OccurrenceBody, OccurrenceBodySchema } from './record-kinds.js'
import { titleKeyOf } from './title-key.js'

const READ_PAGE = 200
/** The outcome of an occurrence none of whose files was there any more: nobody was told. */
export const GONE = 'gone'

export interface Occurrence extends OccurrenceBody {
  readonly id: string
  readonly openedAt: number
}

export type NoteResult = 'opened' | 'joined' | 'already-announced' | 'held-before'

const announcedId = (titleKey: string, part: string): string => `${titleKey}/${part}`

export class ReadyOccurrences {
  /** Joining an episode and closing its window never overlap. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly kind: RecordKindHandle<OccurrenceBody>,
    private readonly now: () => number,
    private readonly onUnreadable: (id: string) => void,
    private readonly announced: RecordKindHandle<AnnouncedBody>,
  ) {}

  /**
   * One new file of a followed title. A movie closes at once, a series after `windowMs` without
   * another episode, counted from when the file appeared. A part that was told is not told again,
   * under any file; one that was away when its turn came was not told. One the library `held` before
   * is not news: its file only takes the place of one that is still to be told.
   */
  note(
    subject: FollowedSubject,
    item: OccurrenceBody['items'][number],
    appearedAt: number,
    windowMs: number,
    held: boolean,
  ): Promise<NoteResult> {
    return this.locked(async () => {
      const titleKey = titleKeyOf(subject.kind, subject.tmdbId)
      if ((await this.announced.get(announcedId(titleKey, item.part))) !== null) {
        return 'already-announced'
      }
      const pending = (await this.read({ titleKey })).filter((row) => row.state !== 'done')
      const withItem = (row: Occurrence): Occurrence => ({
        ...row,
        items: [...row.items.filter(({ id }) => id !== item.id), item],
      })
      const same = pending.find((row) => row.items.some(({ part }) => part === item.part))
      if (same !== undefined && (held || same.state === 'sending')) {
        await this.write(withItem(same))
        return 'joined'
      }
      if (held) return 'held-before'
      const dueAt = appearedAt + (subject.kind === 'series' ? windowMs : 0)
      const open = pending.find((row) => row.state === 'open')
      if (open !== undefined) {
        await this.write({ ...withItem(open), dueAt: Math.max(open.dueAt, dueAt) })
        return 'joined'
      }
      await this.write({
        id: randomUUID(),
        openedAt: this.now(),
        state: 'open',
        kind: subject.kind,
        titleKey,
        titleId: subject.itemId,
        items: [item],
        dueAt,
        settledTargetIds: [],
        posters: [],
      })
      return 'opened'
    })
  }

  /** What is due now; an open window that ended is closed, and takes no more episodes. */
  takeDue(): Promise<readonly Occurrence[]> {
    return this.locked(async () => {
      const now = this.now()
      const open = await this.read({ state: 'open', dueAt: { lte: now } })
      const closed = open.map(
        (row): Occurrence => ({
          ...row,
          state: 'sending',
          closedAt: now,
          dueAt: now,
        }),
      )
      for (const row of closed) await this.write(row)
      const owed = await this.read({ state: 'sending', dueAt: { lte: now } })
      return owed.toSorted((a, b) => a.openedAt - b.openedAt)
    })
  }

  /** `null`: not there any more. */
  async get(id: string): Promise<Occurrence | null> {
    const row = await this.kind.get(id)
    return row === null ? null : (this.parsed(row)[0] ?? null)
  }

  /** Every occurrence that closed after `since` and holds a poster. `dueAt` is never before the close. */
  async withPosters(since: number): Promise<readonly Occurrence[]> {
    const sending = await this.read({ state: 'sending' })
    const done = await this.read({ state: 'done', dueAt: { gte: since } })
    return [...sending, ...done].filter((row) => row.posters.length > 0)
  }

  /** Done occurrences that closed before `before` and still hold a poster. */
  async withOldPosters(before: number): Promise<readonly Occurrence[]> {
    return (await this.read({ state: 'done' })).filter(
      (row) => row.posters.length > 0 && (row.closedAt ?? row.openedAt) < before,
    )
  }

  async write({ id, openedAt, ...data }: Occurrence): Promise<void> {
    await this.kind.put({ id, at: openedAt, data })
  }

  /** Ends it. What was announced is remembered first, far longer than the row; `GONE` was not. */
  async close({ id, titleKey, items }: Occurrence, outcome: string): Promise<void> {
    if (outcome !== GONE) {
      const parts = [...new Set(items.map(({ part }) => part))]
      const at = this.now()
      await this.announced.putMany(
        parts.map((part) => ({ id: announcedId(titleKey, part), at, data: {} })),
      )
    }
    await this.patch(id, { state: 'done', outcome })
  }

  /** Changes these fields only, whatever else was written meanwhile. */
  async patch(id: string, change: Partial<OccurrenceBody>): Promise<void> {
    await this.kind.patch(id, change)
  }

  private async read(where: RecordWhere): Promise<Occurrence[]> {
    const out: Occurrence[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        limit: READ_PAGE,
        where,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      out.push(...page.records.flatMap((row) => this.parsed(row)))
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  private parsed({ id, at, data }: RecordRow<OccurrenceBody>): readonly Occurrence[] {
    const parsed = OccurrenceBodySchema.safeParse(data)
    if (parsed.success) return [{ id, openedAt: at ?? 0, ...parsed.data }]
    this.onUnreadable(id)
    return []
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }
}
