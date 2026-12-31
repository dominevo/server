/**
 * The containment of ONE hosted automation (D1339). Everything that calls into the automation goes
 * through its guard: a subscription, a timer, and, through the async context, every promise those
 * start. What throws there is logged as that automation's, and the automation goes on with its queue,
 * its waits and its subscriptions.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type {
  AutomationClock,
  AutomationHost,
  EventFilter,
  IEventBus,
  KnownEventCategory,
  SystemEvent,
  TypedEventFilter,
  TypedSystemEvent,
} from '@dominevo/types'

/** Which guard the code now running belongs to: how a promise nobody awaited is attributed. */
export type RuntimeScope = AsyncLocalStorage<RuntimeGuard>

export function createRuntimeScope(): RuntimeScope {
  return new AsyncLocalStorage<RuntimeGuard>()
}

export type RuntimeError = (error: unknown, deviceId: number | undefined) => void

type TimerHandle = ReturnType<AutomationClock['setTimeout']>

function deviceIdOf(event: SystemEvent): number | undefined {
  const data: unknown = event.data
  if (typeof data !== 'object' || data === null) return undefined
  const deviceId: unknown = Reflect.get(data, 'deviceId')
  return typeof deviceId === 'number' ? deviceId : undefined
}

export class RuntimeGuard {
  private closed = false
  /** What is still subscribed: released at close whatever the automation's own stop did. */
  private readonly subscriptions = new Set<() => void>()
  private readonly timeouts = new Set<TimerHandle>()
  private readonly intervals = new Set<TimerHandle>()

  constructor(
    private readonly scope: RuntimeScope,
    private readonly onError: RuntimeError,
  ) {}

  /** Run `fn` as this automation: what it starts is attributed to it. */
  enter<T>(fn: () => T): T {
    return this.scope.run(this, fn)
  }

  /** A callback into the automation. It never throws to the caller. */
  contain(fn: () => unknown, deviceId?: number): void {
    if (this.closed) return
    this.enter(() => {
      try {
        const outcome = fn()
        if (outcome instanceof Promise) {
          outcome.catch((error: unknown) => this.report(error, deviceId))
        }
      } catch (error: unknown) {
        this.report(error, deviceId)
      }
    })
  }

  /** An error of a closed automation is nobody's to act on. */
  report(error: unknown, deviceId?: number): void {
    if (!this.closed) this.onError(error, deviceId)
  }

  get isClosed(): boolean {
    return this.closed
  }

  /** The host as the automation sees it: every way back into it goes through this guard. */
  wrap(base: AutomationHost): AutomationHost {
    return { ...base, eventBus: this.wrapBus(base.eventBus), clock: this.wrapClock(base.clock) }
  }

  close(clock: AutomationClock): void {
    this.closed = true
    for (const unsubscribe of [...this.subscriptions]) {
      try {
        unsubscribe()
      } catch {
        // the handler is inert already: a closed guard delivers nothing
      }
    }
    for (const handle of this.timeouts) clock.clearTimeout(handle)
    for (const handle of this.intervals) clock.clearInterval(handle)
    this.timeouts.clear()
    this.intervals.clear()
  }

  private wrapBus(bus: AutomationHost['eventBus']): AutomationHost['eventBus'] {
    const guard = this
    function subscribe<C extends KnownEventCategory>(
      filter: TypedEventFilter<C>,
      handler: (event: TypedSystemEvent<C>) => void,
    ): () => void
    function subscribe(filter: EventFilter, handler: (event: SystemEvent) => void): () => void
    function subscribe(filter: EventFilter, handler: (event: SystemEvent) => void): () => void {
      return guard.track(bus, filter, handler)
    }
    const wrapped: Pick<IEventBus, 'subscribe'> = { subscribe }
    return wrapped
  }

  private track(
    bus: AutomationHost['eventBus'],
    filter: EventFilter,
    handler: (event: SystemEvent) => void,
  ): () => void {
    if (this.closed) return () => undefined
    const off = bus.subscribe(filter, (event: SystemEvent) =>
      this.contain(() => handler(event), deviceIdOf(event)),
    )
    const release = (): void => {
      this.subscriptions.delete(release)
      off()
    }
    this.subscriptions.add(release)
    return release
  }

  private wrapClock(clock: AutomationClock): AutomationClock {
    return {
      now: () => clock.now(),
      setTimeout: (fn, ms) => {
        const handle = clock.setTimeout(() => {
          this.timeouts.delete(handle)
          this.contain(fn)
        }, ms)
        this.timeouts.add(handle)
        return handle
      },
      clearTimeout: (handle) => {
        this.timeouts.delete(handle)
        clock.clearTimeout(handle)
      },
      setInterval: (fn, ms) => {
        const handle = clock.setInterval(() => this.contain(fn), ms)
        this.intervals.add(handle)
        return handle
      },
      clearInterval: (handle) => {
        this.intervals.delete(handle)
        clock.clearInterval(handle)
      },
    }
  }
}
