/**
 * Waiting blocks while the composer declares its own rows.
 *
 * The declaration is slow on a loaded hub and sits inside the apply, so a block
 * on an existing device that was waiting for its target had to wait for the
 * next apply. Here the SAME apply plans it again while the declaration is
 * pending, and brings up only the blocks that stopped waiting.
 *
 * - A bindings event of the target plans its block again. A target with no
 *   resolved id matches any event, and is also looked at again every
 *   {@link RECHECK_MS}, at most {@link MAX_RECHECKS} times.
 * - One pass at a time, and the apply goes on only after the last one ended, so
 *   the live set keeps one writer.
 */

import type { ComposerApplyInput } from '@dominevo/types'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import type { PlannedBlock } from './composer-plan.js'

export const RECHECK_MS = 5_000
export const MAX_RECHECKS = 12

type ComposerBlock = ComposerApplyInput['blocks'][number]

/** Run `fire` after `ms`; the returned function cancels it. */
export type Schedule = (ms: number, fire: () => void) => () => void

export interface WaitingBlock {
  readonly block: ComposerBlock
  /** Null while the target could not be resolved. */
  readonly deviceId: number | null
}

export interface ReplanPorts {
  /** The blocks on existing devices that wait now. */
  waiting(): readonly WaitingBlock[]
  plan(block: ComposerBlock): Promise<PlannedBlock>
  /** Bring up exactly `planned`; every other block stays as it is. */
  bringUp(planned: readonly PlannedBlock[]): Promise<void>
}

const nodeSchedule: Schedule = (ms, fire) => {
  const handle = setTimeout(fire, ms)
  handle.unref?.()
  return () => clearTimeout(handle)
}

export class DeclarationReplan {
  /** Device ids with a bindings event not yet looked at; null when no apply listens. */
  private signals: ReadonlySet<number> | null = null
  private wake: () => void = () => undefined
  private closed = false

  constructor(
    private readonly logger: IScopedLogger,
    private readonly schedule: Schedule = nodeSchedule,
  ) {}

  /** Events are remembered from here on, so one that arrives before {@link during} is not lost. */
  open(): void {
    if (this.closed) return
    this.signals = new Set()
  }

  note(deviceId: number): void {
    if (this.signals === null) return
    this.signals = new Set([...this.signals, deviceId])
    this.wake()
  }

  /** The composer shut down: no pass runs or ends in a bring-up, no re-check stays armed. */
  close(): void {
    this.closed = true
    this.signals = null
    this.wake()
  }

  /** Until `declaring` ends, plan the waiting blocks again as their targets move. */
  async during(declaring: Promise<unknown>, ports: ReplanPorts): Promise<void> {
    let declared = false
    const end = (): void => {
      declared = true
      this.wake()
    }
    void declaring.then(end, end)
    let rechecks = 0
    try {
      while (!declared && !this.closed) {
        const signals = this.signals ?? new Set<number>()
        if (signals.size > 0) {
          this.signals = new Set()
          await this.pass(ports, (id) => id === null || signals.has(id))
          continue
        }
        if (await this.sleep(ports, rechecks < MAX_RECHECKS)) {
          rechecks += 1
          await this.pass(ports, (id) => id === null)
        }
      }
    } finally {
      this.signals = null
    }
  }

  /** Until woken (false), or until the re-check of an unresolved target is due (true). */
  private sleep(ports: ReplanPorts, mayRecheck: boolean): Promise<boolean> {
    return new Promise((resolve) => {
      let cancel: () => void = () => undefined
      const done = (recheck: boolean): void => {
        this.wake = () => undefined
        cancel()
        resolve(recheck)
      }
      this.wake = () => done(false)
      if (mayRecheck && ports.waiting().some((w) => w.deviceId === null)) {
        cancel = this.schedule(RECHECK_MS, () => done(true))
      }
    })
  }

  /** A failure is said per block and left to the next apply: the declaration must still be awaited. */
  private async pass(
    ports: ReplanPorts,
    matches: (deviceId: number | null) => boolean,
  ): Promise<void> {
    const ready: Array<{ readonly waiting: WaitingBlock; readonly planned: PlannedBlock }> = []
    for (const waiting of ports.waiting()) {
      if (!matches(waiting.deviceId)) continue
      try {
        const planned = await ports.plan(waiting.block)
        if (planned.target.kind === 'existing' && planned.target.waiting === null) {
          ready.push({ waiting, planned })
        }
      } catch (err: unknown) {
        this.failed(waiting, err)
      }
    }
    if (ready.length === 0 || this.closed) return
    try {
      await ports.bringUp(ready.map((r) => r.planned))
    } catch (err: unknown) {
      for (const { waiting } of ready) this.failed(waiting, err)
    }
  }

  private failed({ block, deviceId }: WaitingBlock, err: unknown): void {
    this.logger.warn(
      'composer: planning a waiting block again failed — the next apply retries it',
      {
        ...(deviceId === null ? {} : { tags: { deviceId } }),
        meta: { blockId: block.id, error: errMsg(err) },
      },
    )
  }
}
