/**
 * One source of a widget answer (planning#1667): bounded in time, shared by whoever asks while it is
 * on its way, and held a few seconds. It never throws: `null` is "could not be read", so a slow or a
 * missing source costs its own part and nothing else. A read that outlives the wait is not repeated
 * beside itself; what it brings late serves whoever asks next.
 */
import { errorText } from '../../camera-controls/linked-set.js'
import type { IScopedLogger } from '@dominevo/types'
import { LOST_READ_MS, type SharedReadClock } from '../shared-read.js'

/** How long a widget waits for one source: it has a few seconds for the whole answer. */
export const SOURCE_LIMIT_MS = 2_500
/** How long a source that answered is served again. */
export const SOURCE_HELD_MS = 15_000
/** How long a source that failed, or answered that it does not know, is left alone. */
export const SOURCE_FAILED_MS = 3_000

export interface HeldReadDeps {
  readonly clock: SharedReadClock
  readonly logger: IScopedLogger
}

export type HeldRead<T> = () => Promise<T | null>

interface Running<T> {
  readonly at: number
  readonly work: Promise<T | null>
}

export function heldRead<T>(
  source: string,
  /** `null` = it answered that it does not know. */
  read: () => Promise<T | null>,
  { clock, logger }: HeldReadDeps,
): HeldRead<T> {
  let held: { readonly value: T | null; readonly until: number } | null = null
  let running: Running<T> | null = null

  const start = (): Running<T> => {
    const settle = (value: T | null, heldMs: number): T | null => {
      if (running === mine) running = null
      held = { value, until: clock.now() + heldMs }
      return value
    }
    const work = Promise.resolve()
      .then(read)
      .then(
        (value) => settle(value, value === null ? SOURCE_FAILED_MS : SOURCE_HELD_MS),
        (err: unknown) => {
          logger.warn('widget summary: a source could not be read — its part is not known', {
            meta: { source, error: errorText(err) },
          })
          return settle(null, SOURCE_FAILED_MS)
        },
      )
    const mine: Running<T> = { at: clock.now(), work }
    return mine
  }

  return () => {
    const now = clock.now()
    if (held !== null && now < held.until) return Promise.resolve(held.value)
    if (running === null || now - running.at >= LOST_READ_MS) running = start()
    const { work } = running
    return new Promise((resolve) => {
      const cancel = clock.after(SOURCE_LIMIT_MS, () => {
        logger.warn('widget summary: a source did not answer in time — its part is not known', {
          meta: { source, limitMs: SOURCE_LIMIT_MS },
        })
        resolve(null)
      })
      void work.then((value) => {
        cancel()
        resolve(value)
      })
    })
  }
}
