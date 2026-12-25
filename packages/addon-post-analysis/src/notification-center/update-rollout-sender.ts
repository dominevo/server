/**
 * Offers a rollout's message to the rules until the notification queue stored it
 * (planning#1580).
 *
 * The caller keeps the message durably and forgets it only on `true`, so a stop, a
 * throw or a refused write is offered again, by this process or the next one. The
 * same event id makes the same outbox row, so an offer that repeats is no second
 * notification. What cannot be handed over for {@link OFFER_MAX_AGE_MS} is given up,
 * and that is logged.
 */
import type { IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import type { NcIncomingEvent } from './event-intake.js'

/** What became of an offer. `refused`: the queue holds the row and tries it again itself. */
export type NcRolloutDelivery = 'stored' | 'refused' | 'inactive'

/** The queue tries a refused row for about a minute by itself; asked again after that. */
const REFUSED_GAP_MS = 90_000
/** Past this a message is no news any more; a failure still stands in the state summary. */
export const OFFER_MAX_AGE_MS = 24 * 60 * 60_000

export interface NcRolloutSenderDeps {
  readonly deliver: (event: NcIncomingEvent) => Promise<NcRolloutDelivery>
  readonly logger: IScopedLogger
  readonly now: () => number
}

export class NcRolloutSender {
  private readonly inFlight = new Set<string>()
  /** Refused or failed here before: when to ask again. */
  private readonly refusedUntil = new Map<string, number>()

  constructor(private readonly deps: NcRolloutSenderDeps) {}

  /**
   * `true` = done with it: the queue has it, or it was given up. `false` = keep it, it is
   * offered again. `since`: when the message was decided.
   */
  async offer(id: string, event: NcIncomingEvent, since: number): Promise<boolean> {
    if (this.inFlight.has(id)) return false
    const refusedUntil = this.refusedUntil.get(id)
    if (refusedUntil !== undefined && this.deps.now() < refusedUntil) return false
    this.inFlight.add(id)
    try {
      // The rules saw it already: only the writes are owed, not their actions.
      const again =
        refusedUntil === undefined
          ? event
          : { ...event, controls: { ...event.controls, runActions: false } }
      const outcome = await this.deps.deliver(again)
      if (outcome === 'stored') {
        this.refusedUntil.delete(id)
        return true
      }
      if (outcome === 'refused') return this.waitOrGiveUp(id, since, outcome)
      // Not evaluating (a stop, a boot): nothing was tried.
      this.deps.logger.warn('update message not stored yet, kept', { meta: { id, outcome } })
      return false
    } catch (err: unknown) {
      // How far the rules got is not known: their actions are not run a second time.
      return this.waitOrGiveUp(id, since, errMsg(err))
    } finally {
      this.inFlight.delete(id)
    }
  }

  private waitOrGiveUp(id: string, since: number, reason: string): boolean {
    const now = this.deps.now()
    const meta = { id, reason, ageMs: now - since }
    if (now - since >= OFFER_MAX_AGE_MS) {
      this.refusedUntil.delete(id)
      this.deps.logger.error('update message given up: it could not be stored', { meta })
      return true
    }
    this.refusedUntil.set(id, now + REFUSED_GAP_MS)
    this.deps.logger.warn('update message not stored yet, kept', { meta })
    return false
  }
}
