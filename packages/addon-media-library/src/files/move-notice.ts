/**
 * The notification of a move that ended, owed on the move's record from the moment it ended: a stop
 * of the process leaves it owed, and it is raised again at start-up. The send door drops a second
 * raise of the same occurrence, so a stop between the raise and the note of it sends nothing twice.
 */
import type { BinContext } from './context.js'
import { MoveRecords, type MoveRow } from './move-records.js'

/** How long before a notification that could not be raised is tried again. */
const RETRY_MS = 60_000
/** Past this it is old news, and is given up. */
const GIVE_UP_MS = 24 * 60 * 60 * 1000

export interface EndedMove {
  readonly moveId: string
  readonly userId: string
  readonly itemId: string
  readonly title: string
  readonly outcome: 'done' | 'some-kept' | 'stopped' | 'failed' | 'interrupted'
}

/** `done`: raised, or there is nothing a later try could change. `later`: it stays owed. */
export type TellMoveEnded = (ended: EndedMove) => Promise<'done' | 'later'>

export interface MoveNotices {
  /** Raises what is owed, one pass at a time. It never throws. */
  readonly flush: () => Promise<void>
  /** Resolves when no pass is running. */
  readonly settled: () => Promise<void>
  readonly dispose: () => void
}

function outcomeOf(move: MoveRow): EndedMove['outcome'] {
  if (move.state === 'interrupted') return 'interrupted'
  // By somebody else than who started it: their own stop owes no notice.
  if (move.state === 'stopped' || move.reason === 'ended') return 'stopped'
  if (move.state !== 'done') return 'failed'
  return move.filesKept > 0 ? 'some-kept' : 'done'
}

export function createMoveNotices(ctx: BinContext, tell: TellMoveEnded): MoveNotices {
  const { deps } = ctx
  const records = new MoveRecords(deps.db, ctx.invalid)
  let chain: Promise<void> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const raise = async (move: MoveRow): Promise<'done' | 'later'> => {
    try {
      return await tell({
        moveId: move.id,
        userId: move.userId,
        itemId: move.itemId,
        title: move.title,
        outcome: outcomeOf(move),
      })
    } catch (error: unknown) {
      deps.logger.warn('the notification of a move could not be raised', {
        tags: { itemId: move.itemId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return 'later'
    }
  }

  const pass = async (): Promise<boolean> => {
    let owed = false
    for (const move of await records.moves()) {
      if (move.notice !== 'owed') continue
      if (deps.now() - (move.endedAt ?? 0) > GIVE_UP_MS) {
        deps.logger.warn('the notification of a move was not raised within a day: given up', {
          tags: { itemId: move.itemId },
        })
        await records.put({ ...move, notice: 'none' })
      } else if ((await raise(move)) === 'done') {
        await records.put({ ...move, notice: 'sent' })
      } else owed = true
    }
    return owed
  }

  const flush = (): Promise<void> => {
    chain = chain
      .then(async () => {
        if (disposed) return
        const owed = await pass()
        if (!owed || disposed || timer !== null) return
        timer = setTimeout(() => {
          timer = null
          void flush()
        }, RETRY_MS)
        timer.unref()
      })
      .catch((error: unknown) => {
        deps.logger.warn('the notifications of the moves could not be looked at', {
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
      })
    return chain
  }

  return {
    flush,
    settled: () => chain,
    dispose: () => {
      disposed = true
      if (timer !== null) clearTimeout(timer)
      timer = null
    },
  }
}
