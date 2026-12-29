/**
 * A deleted person, and everything the hub and its addons keep for them (planning#1699). What is
 * still to be done is written down BEFORE the person goes and struck off as it ends, so an addon
 * that is down, or a hub that stops half way, delays the removal and never cancels it.
 *
 * Driven by the deletion alone: nobody is taken for removed because a list does not name them.
 */
import { errMsg, type IScopedLogger, type RecordKindHandle } from '@dominevo/types'
import type { PersonRemovalBody } from './person-removal-record-kinds.js'

/** What goes, by its name, and how. Each may be repeated. */
export type RemovalStep = readonly [what: string, step: () => Promise<unknown>]

export interface PersonRemovalsDeps {
  readonly rows: RecordKindHandle<PersonRemovalBody>
  readonly steps: (userId: string) => readonly RemovalStep[]
  /** Throws when it cannot be read. */
  readonly exists: (userId: string) => Promise<boolean>
  readonly logger: IScopedLogger
  readonly now: () => number
}

interface Open {
  readonly left: readonly string[]
  readonly since: number
  readonly tries: number
  readonly dueAt: number
}

const MINUTE = 60_000
const LONGEST_WAIT_MS = 60 * MINUTE
/** An addon that does not answer holds neither the deletion nor the steps after it. */
const STEP_TIMEOUT_MS = 10_000
const PAGE = 200

/** Often enough to call `tick`; it does nothing while nothing is due. */
export const PERSON_REMOVAL_TICK_MS: number = MINUTE

export class PersonRemovals {
  private readonly open = new Map<string, Open>()
  private readonly running = new Set<string>()
  /** How often the notes had to be read, and up to which of those they were read to the end. */
  private readingsAsked = 1
  private readingsEnded = 0

  constructor(private readonly deps: PersonRemovalsDeps) {}

  /**
   * `drop` deletes the person. When it fails and they are still there, nothing of theirs is touched.
   * When they are gone all the same, or nobody can say, the note stays and `tick` judges it.
   */
  async remove(userId: string, drop: () => Promise<void>): Promise<void> {
    const { rows, steps, now } = this.deps
    const left = steps(userId).map(([what]) => what)
    const since = now()
    this.running.add(userId)
    try {
      await rows.put({ id: userId, data: { left, since } })
      await drop()
    } catch (err) {
      await this.dropFailed(userId)
      throw err
    } finally {
      this.running.delete(userId)
    }
    this.open.set(userId, { left, since, tries: 0, dueAt: since })
    await this.attempt(userId)
  }

  /** At the start of the hub: what an earlier run did not end. Throws when it was not all read. */
  async resume(): Promise<void> {
    const asked = this.readingsAsked
    try {
      await this.readNotes()
      this.readingsEnded = asked
    } finally {
      await this.retryDue()
    }
  }

  /** From time to time: what is due, and first the notes that could not be read so far. */
  async tick(): Promise<void> {
    if (this.readingsEnded === this.readingsAsked) await this.retryDue()
    else await this.resume()
  }

  /** The note goes only when the person is known to be there. */
  private async dropFailed(userId: string): Promise<void> {
    const { rows, exists, logger } = this.deps
    try {
      if (await exists(userId)) {
        await rows.delete(userId)
        return
      }
    } catch (err: unknown) {
      logger.warn('deleting a user failed, and what became of them could not be read', {
        meta: { userId, error: errMsg(err) },
      })
    }
    this.readingsAsked += 1
  }

  private async readNotes(): Promise<void> {
    const { rows, exists, now } = this.deps
    let cursor: string | undefined
    do {
      const page = await rows.query({
        order: 'id',
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const { id, data } of page.records) {
        if (this.open.has(id) || this.running.has(id)) continue
        // The hub stopped between the note and the deletion.
        if (await exists(id)) await rows.delete(id)
        else this.open.set(id, { ...data, tries: 0, dueAt: now() })
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
  }

  private async retryDue(): Promise<void> {
    const at = this.deps.now()
    const due = [...this.open].filter(([, { dueAt }]) => dueAt <= at)
    for (const [userId] of due) await this.attempt(userId)
  }

  private async attempt(userId: string): Promise<void> {
    const before = this.open.get(userId)
    if (before === undefined || this.running.has(userId)) return
    this.running.add(userId)
    try {
      const left: string[] = []
      for (const [what, step] of this.deps.steps(userId)) {
        if (!before.left.includes(what)) continue
        if (!(await this.ended(userId, what, step, before.tries === 0))) left.push(what)
      }
      await this.settle(userId, before, left)
    } finally {
      this.running.delete(userId)
    }
  }

  private async ended(
    userId: string,
    what: string,
    step: () => Promise<unknown>,
    first: boolean,
  ): Promise<boolean> {
    try {
      await inTime(step())
      return true
    } catch (err: unknown) {
      const line = `deleting a user: could not remove its ${what}, will try again`
      const context = { meta: { userId, error: errMsg(err) } }
      if (first) this.deps.logger.error(line, context)
      else this.deps.logger.debug(line, context)
      return false
    }
  }

  private async settle(userId: string, before: Open, left: readonly string[]): Promise<void> {
    const { rows, logger, now } = this.deps
    const tries = before.tries + 1
    const wait = Math.min(LONGEST_WAIT_MS, MINUTE * 2 ** Math.min(before.tries, 6))
    this.open.set(userId, { left, since: before.since, tries, dueAt: now() + wait })
    try {
      if (left.length > 0) {
        if (left.length < before.left.length) {
          await rows.put({ id: userId, data: { left, since: before.since } })
        }
        return
      }
      await rows.delete(userId)
      this.open.delete(userId)
      if (before.tries > 0) {
        logger.info('deleting a user: nothing of theirs is left', { meta: { userId, tries } })
      }
    } catch (err: unknown) {
      // The row still names steps that ended: they are repeated, which changes nothing.
      logger.warn('deleting a user: what is left could not be written', {
        meta: { userId, error: errMsg(err) },
      })
    }
  }
}

function inTime(work: Promise<unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no answer in time')), STEP_TIMEOUT_MS)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
