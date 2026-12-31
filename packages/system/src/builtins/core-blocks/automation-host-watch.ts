/**
 * Whether the shared automation host answers (D1339). The runner list says whether its process is
 * up; only a question says whether it still works. The hub asks every
 * {@link HOST_PING_INTERVAL_MS} with a {@link HOST_PING_TIMEOUT_MS} limit.
 *
 * {@link HOST_MISSES_LIMIT} misses in a row mean a stall of at least 35 s: a host that is busy for
 * 20 s misses at most three, so it is left alone. A process that has not answered once yet is given
 * {@link HOST_START_GRACE_MS} before its misses count, for a hub that is starting.
 *
 * A host that answers but refuses the automations, or does not take them in time, counts too: an
 * apply is asked again at each answer, and {@link HOST_MISSES_LIMIT} answers that each found a new
 * failed apply mean the same as that many misses. An apply that lands ends the count. One question
 * counts once, so an operator pressing "restart" adds nothing to what the hub would count by itself.
 *
 * A host that does not answer is restarted and the operator told. Restarted
 * {@link HOST_RECYCLE_LIMIT} times within {@link HOST_RECYCLE_WINDOW_MS}, or not restartable and
 * without a process, it is left out for {@link HOST_FALLBACK_MS}: every automation gets a process of
 * its own. The window is long enough to count a host that stops answering every few minutes.
 *
 * One episode is one alert. It ends once the host has answered without a miss for
 * {@link HOST_STEADY_MS}, not at the first answer.
 */
import {
  AUTOMATION_HOST_ALERT_ID,
  AUTOMATION_HOST_RUNNER_ID,
  type AutomationNotice,
  errMsg,
  type IScopedLogger,
} from '@dominevo/types'
import type { AutomationHostConverger } from './automation-host-converger.js'
import type { AutomationHostPort } from './automation-host-port.js'
import type { AutomationPlacement } from './automation-placement.js'
import type { BlockAlerts } from './block-alerts.js'
import type { BlockProcessHost } from './block-supervisor.js'
import { within } from './within.js'

export const HOST_PING_INTERVAL_MS = 10_000
export const HOST_PING_TIMEOUT_MS = 5_000
export const HOST_MISSES_LIMIT = 4
export const HOST_START_GRACE_MS = 60_000
export const HOST_RECYCLE_LIMIT = 3
export const HOST_RECYCLE_WINDOW_MS: number = 60 * 60_000
export const HOST_FALLBACK_MS: number = 30 * 60_000
export const HOST_STEADY_MS: number = 10 * 60_000
/** A restart ends the old process within 5 s, then starts the new one. */
const HOST_RESTART_TIMEOUT_MS = 30_000

const HOST_NAME = 'Shared automation host'

export interface AutomationHostWatchDeps {
  readonly host: Pick<BlockProcessHost, 'list'>
  readonly port: AutomationHostPort
  readonly placement: AutomationPlacement
  readonly automations: AutomationHostConverger
  readonly logger: IScopedLogger
  readonly alerts?: BlockAlerts
  /** Where the automations run may have changed. */
  readonly converge: () => void
}

export class AutomationHostWatch {
  private timer: ReturnType<typeof setInterval> | null = null
  private instanceId: string | null = null
  private misses = 0
  /** Answers that each found a new failed apply, since the last apply that landed. */
  private refused = 0
  /** The converger's count of failed applies at the last answer. */
  private failedSeen = 0
  /** When this process was first seen up; null while it is not. */
  private upSince: number | null = null
  private answered = false
  private recycles: readonly number[] = []
  private fallbackUntil: number | null = null
  /** Answering without a miss since; null after one. */
  private steadySince: number | null = null
  /** What the open alert says; null when this process raised none. */
  private told: AutomationNotice | null = null
  /** False while an alert may be open, also one left over from before the hub started. */
  private settled = false
  private turn: Promise<void> = Promise.resolve()

  constructor(private readonly deps: AutomationHostWatchDeps) {}

  start(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => void this.tick(), HOST_PING_INTERVAL_MS)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** One question, one after another. Never rejects. */
  tick(): Promise<void> {
    return this.inTurn(() => this.ask())
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    this.turn = this.turn.then(work).catch((err: unknown) => {
      this.deps.logger.warn('the automation host could not be checked', {
        meta: { error: errMsg(err) },
      })
    })
    return this.turn
  }

  private async ask(): Promise<void> {
    const { placement, automations, port } = this.deps
    placement.noteRunners(await this.deps.host.list())
    if (!(await this.endFallback())) return
    if (!placement.hostUp) {
      const was = this.upSince !== null
      this.forgetProcess()
      if (was) await automations.hostGone('the shared automation host is not running')
      return
    }
    this.upSince ??= Date.now()
    let instanceId: string
    try {
      instanceId = (await within(HOST_PING_TIMEOUT_MS, port.ping())).instanceId
    } catch (err: unknown) {
      await this.missed(errMsg(err))
      return
    }
    await this.heard(instanceId)
  }

  private async heard(instanceId: string): Promise<void> {
    const { automations } = this.deps
    const replaced = this.instanceId !== null && this.instanceId !== instanceId
    const back = this.misses > 0 || !this.answered
    if (!this.answered) automations.forgetFailedApplies()
    this.instanceId = instanceId
    this.misses = 0
    this.answered = true
    this.countRefused()
    if (this.refused === 0) {
      automations.hostAnswered()
      this.settle()
    } else {
      this.steadySince = null
    }
    if (replaced) await automations.hostGone('the shared automation host was restarted')
    // Left out for a while: nothing is placed on it, so it is not restarted again and again.
    if (this.refused >= HOST_MISSES_LIMIT && this.fallbackUntil === null) {
      await this.recycle('it answers but does not take the automations')
      return
    }
    if (back || replaced) this.deps.converge()
    else if (this.refused > 0) void automations.request()
  }

  private countRefused(): void {
    const failed = this.deps.automations.failedApplies
    if (failed === 0) this.refused = 0
    else if (failed > this.failedSeen) this.refused += 1
    this.failedSeen = failed
  }

  /** The episode is over once the host has been answering for long enough. */
  private settle(): void {
    this.steadySince ??= Date.now()
    if (this.settled || this.fallbackUntil !== null) return
    if (Date.now() - this.steadySince < HOST_STEADY_MS) return
    this.settled = true
    this.told = null
    this.deps.alerts?.clear(AUTOMATION_HOST_ALERT_ID)
  }

  private async missed(error: string): Promise<void> {
    const starting = !this.answered && Date.now() - (this.upSince ?? 0) < HOST_START_GRACE_MS
    if (starting) return
    this.steadySince = null
    this.misses += 1
    this.deps.logger.warn('the automation host did not answer', {
      meta: { error, misses: this.misses, limit: HOST_MISSES_LIMIT },
    })
    await this.deps.automations.hostSilent('the shared automation host does not answer')
    // Left out for a while: nothing is placed on it, so it is not restarted again and again.
    const leftOut = this.fallbackUntil !== null
    if (this.misses >= HOST_MISSES_LIMIT && !leftOut) await this.recycle(error)
  }

  private async recycle(error: string): Promise<void> {
    const { port, logger } = this.deps
    logger.error('the automation host does not answer — restarting its process', {
      meta: { error, misses: this.misses, refused: this.refused },
    })
    try {
      await within(HOST_RESTART_TIMEOUT_MS, port.restart())
    } catch (err: unknown) {
      const gone = !(await this.hasRunner())
      logger.error('the automation host could not be restarted', {
        meta: { error: errMsg(err), processLeft: !gone },
      })
      // With no process there is nothing to ask again: the automations must not wait for one.
      if (gone) await this.leaveOut()
      return
    }
    this.forgetProcess()
    const now = Date.now()
    this.recycles = [...this.recycles.filter((at) => now - at < HOST_RECYCLE_WINDOW_MS), now]
    if (this.recycles.length >= HOST_RECYCLE_LIMIT) {
      await this.leaveOut()
      return
    }
    this.tell('host-restarted')
    await this.restarted()
  }

  private async leaveOut(): Promise<void> {
    this.fallbackUntil = Date.now() + HOST_FALLBACK_MS
    this.deps.placement.setFallback(true)
    this.deps.logger.error('the automation host is left out — automations run on their own', {
      meta: { restarts: this.recycles.length, fallbackMs: HOST_FALLBACK_MS },
    })
    this.forgetProcess()
    this.tell('host-left-out')
    await this.restarted()
  }

  private async restarted(): Promise<void> {
    await this.deps.automations.hostGone(
      'the shared automation host was restarted: it did not answer',
    )
    this.deps.converge()
  }

  /** One alert per episode, said again only when it gets worse. */
  private tell(notice: AutomationNotice): void {
    this.settled = false
    if (this.told === notice || this.told === 'host-left-out') return
    this.told = notice
    this.deps.alerts?.raise({
      runnerId: AUTOMATION_HOST_ALERT_ID,
      name: HOST_NAME,
      error:
        notice === 'host-left-out'
          ? 'it keeps not answering: every automation now runs in a process of its own'
          : 'it did not answer and its process was restarted',
      notice,
    })
  }

  private async hasRunner(): Promise<boolean> {
    const runners = await this.deps.host.list()
    return runners.some((r) => r.name === AUTOMATION_HOST_RUNNER_ID && r.state !== 'stopped')
  }

  /** False while the host cannot be tried again: there is no process and none can be started. */
  private async endFallback(): Promise<boolean> {
    if (this.fallbackUntil === null || Date.now() < this.fallbackUntil) return true
    if (!(await this.hasRunner())) {
      try {
        await within(HOST_RESTART_TIMEOUT_MS, this.deps.port.restart())
      } catch (err: unknown) {
        this.fallbackUntil = Date.now() + HOST_FALLBACK_MS
        this.deps.logger.warn('the automation host still has no process, it stays left out', {
          meta: { error: errMsg(err) },
        })
        return false
      }
      this.deps.placement.noteRunners(await this.deps.host.list())
    }
    this.fallbackUntil = null
    this.recycles = []
    this.answered = false
    // It may have answered while it held nothing: steadiness counts from here.
    this.steadySince = null
    this.deps.placement.setFallback(false)
    this.deps.logger.info('the automation host is tried again')
    return true
  }

  private forgetProcess(): void {
    this.instanceId = null
    this.misses = 0
    this.refused = 0
    this.failedSeen = 0
    this.upSince = null
    this.answered = false
    this.steadySince = null
  }
}
