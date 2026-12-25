/**
 * The stored occurrences: what became ready and who still has to hear about it. An occurrence is
 * written when its first file appears, so a stop of the hub loses neither an open window nor a
 * target that is owed.
 */
import { randomUUID } from 'node:crypto'
import type { RecordKindHandle, RecordRow, RecordWhere } from '@dominevo/types'
import type { FollowedSubject } from '../follow-service.js'
import { type OccurrenceBody, OccurrenceBodySchema } from './record-kinds.js'
import { titleKeyOf } from './title-key.js'

const READ_PAGE = 200
/** The outcome of an occurrence none of whose files was there any more: nobody was told. */
export const GONE = 'gone'

export interface Occurrence extends OccurrenceBody {
  readonly id: string
  readonly openedAt: number
}

export type NoteResult = 'opened' | 'joined' | 'already-announced'

export class ReadyOccurrences {
  /** Joining an episode and closing its window never overlap. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly kind: RecordKindHandle<OccurrenceBody>,
    private readonly now: () => number,
    private readonly onUnreadable: (id: string) => void,
  ) {}

  /**
   * One new file of a followed title. A movie closes at once, a series after `windowMs` without
   * another episode, counted from when the file appeared. A part that was told is not told again,
   * under any file; one that was away when its turn came was not told.
   */
  note(
    subject: FollowedSubject,
    item: OccurrenceBody['items'][number],
    appearedAt: number,
    windowMs: number,
  ): Promise<NoteResult> {
    return this.locked(async () => {
      const titleKey = titleKeyOf(subject.kind, subject.tmdbId)
      const known = (await this.read({ titleKey })).filter((row) => row.outcome !== GONE)
      if (
        known.some(
          (row) => row.state !== 'open' && row.items.some(({ part }) => part === item.part),
        )
      ) {
        return 'already-announced'
      }
      const dueAt = appearedAt + (subject.kind === 'series' ? windowMs : 0)
      const open = known.find((row) => row.state === 'open')
      if (open !== undefined) {
        const items = [...open.items.filter(({ id }) => id !== item.id), item]
        await this.write({ ...open, dueAt: Math.max(open.dueAt, dueAt), items })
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
      const closed = open.map((row): Occurrence => ({ ...row, state: 'sending', closedAt: now }))
      for (const row of closed) await this.write(row)
      const owed = await this.read({ state: 'sending', dueAt: { lte: now } })
      return owed.toSorted((a, b) => a.openedAt - b.openedAt)
    })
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
