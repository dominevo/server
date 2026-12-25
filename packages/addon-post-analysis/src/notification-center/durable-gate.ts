/**
 * Work that must not be judged before a durable ledger was read (D698, D49).
 *
 * The bus is live before the boot load of a ledger has answered. An observation
 * judged against a mirror that is still empty would announce again what the
 * ledger remembers. So the work waits here, in order, and runs once the store
 * answered. A store that never answers must not swallow everything: past the
 * bound the work runs on RAM alone, and that is said.
 */
import type { IScopedLogger } from '@dominevo/types'

/** How long work waits for a store that does not answer. */
export const DURABLE_GATE_BOUND_MS = 2 * 60_000

export interface DurableGateDeps {
  /** Loads the ledger; never throws (`DurableLedger.load`). */
  readonly load: () => Promise<unknown>
  readonly hasAnswered: () => boolean
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly name: string
}

export class DurableGate {
  private readonly waiting: Array<() => void> = []
  private openedAt: number | null = null
  /** The first attempt: the bound counts from here. */
  private triedAt: number | null = null

  constructor(private readonly deps: DurableGateDeps) {}

  /** When the gate opened (epoch ms), `null` while the ledger has not answered. */
  since(): number | null {
    return this.openedAt
  }

  /** Runs `work` now, or once the ledger answered, in arrival order. */
  run(work: () => void): void {
    if (this.openedAt === null) {
      this.waiting.push(work)
      return
    }
    work()
  }

  /** One attempt to open: the boot calls it, and every tick while it is shut. */
  async open(): Promise<void> {
    if (this.openedAt !== null) return
    this.triedAt ??= this.deps.now()
    await this.deps.load()
    if (this.openedAt !== null) return
    const answered = this.deps.hasAnswered()
    if (!answered && this.deps.now() - this.triedAt < DURABLE_GATE_BOUND_MS) return
    this.openedAt = this.deps.now()
    if (!answered) {
      this.deps.logger.warn('ledger never answered: going on without what it remembers', {
        meta: { ledger: this.deps.name, waited: this.waiting.length },
      })
    }
    for (const work of this.waiting.splice(0)) work()
  }
}
