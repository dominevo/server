import { vi } from 'vitest'
import type { SystemEvent } from '../../interfaces/event-bus.js'
import type { AutomationClock } from '../run/host.js'
import type { runAutomation } from '../run/run-automation.js'
import { type AutomationRunTrace, AutomationRunTraceSchema } from '../trace.js'

type Host = Parameters<typeof runAutomation>[0]
type Handler = (event: Pick<SystemEvent, 'category' | 'source' | 'data'>) => void
type Logged = { readonly tags?: Record<string, unknown> }

export interface HostCall {
  readonly what: string
  readonly input: unknown
}

/** A host on fakes: its own clock, bus, log and ledger. */
export class FakeHost {
  readonly calls: HostCall[] = []
  readonly timers = new Set<unknown>()
  readonly subscriptions = new Map<Handler, { category: string; deviceId?: number }>()
  /** What each device reports, by `<deviceId>|<cap>`. */
  readonly slices = new Map<string, unknown>()
  /** What a procedure answers, by `cap.method`, or by `cap.method|<deviceId>` for one device. */
  readonly answers = new Map<string, unknown>()
  /** The procedures (`cap.method`) the hub refuses, and the log messages that throw. */
  readonly refused = new Set<string>()
  private readonly manual: { requestId: string; evaluateConditions: boolean }[] = []

  constructor(
    readonly blockId: string,
    private readonly startsAt: number,
  ) {}

  private readonly clock: AutomationClock = {
    now: () => this.startsAt + performance.now(),
    setTimeout: (fn, ms) => {
      const handle = setTimeout(() => {
        this.timers.delete(handle)
        fn()
      }, ms)
      this.timers.add(handle)
      return handle
    },
    clearTimeout: (handle) => {
      this.timers.delete(handle)
      clearTimeout(handle)
    },
    setInterval: (fn, ms) => {
      const handle = setInterval(fn, ms)
      this.timers.add(handle)
      return handle
    },
    clearInterval: (handle) => {
      this.timers.delete(handle)
      clearInterval(handle)
    },
  }

  host(): Host {
    const log = (level: string) => (message: string, extras?: Logged) => {
      this.note(`${level}: ${message}`, extras ?? null)
      if (this.refused.has(message)) throw new Error('the log is broken')
    }
    const procedure = (what: string) => {
      const call = async (input: unknown): Promise<unknown> => {
        this.note(what, input)
        if (this.refused.has(what)) throw new Error('refused')
        const own = `${what}|${Object(input)['deviceId']}`
        if (this.answers.has(own)) return this.answers.get(own)
        if (this.answers.has(what)) return this.answers.get(what)
        if (what === 'deviceState.getCapSlice') {
          return this.slices.get(`${Object(input)['deviceId']}|${Object(input)['capName']}`)
        }
        if (what === 'coreBlocks.claimManualRuns') return { runs: this.manual.splice(0) }
        if (what === 'coreBlocks.getAutomationRunState') {
          return { lastRunStartedAt: null, traces: [] }
        }
        return undefined
      }
      return { query: call, mutate: call }
    }
    const api = new Proxy(
      {},
      {
        get: (_api, cap) =>
          new Proxy({}, { get: (_cap, name) => procedure(`${String(cap)}.${String(name)}`) }),
      },
    )
    const fake: unknown = {
      blockId: this.blockId,
      ownerId: this.blockId,
      api,
      eventBus: {
        subscribe: (filter: { category: string; deviceId?: number }, handler: Handler) => {
          this.subscriptions.set(handler, filter)
          return () => void this.subscriptions.delete(handler)
        },
      },
      logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
      clock: this.clock,
      fetch: async (url: unknown) => {
        this.note('fetch', url)
        return new Response('{}')
      },
      connect: async (...where: unknown[]) => void this.note('connect', where),
    }
    if (!isHost(fake)) throw new Error('not a host')
    return fake
  }

  /** As the bus delivers it: the device is in `source`. */
  emit(category: string, data: Record<string, unknown>, deviceId?: number): void {
    const source =
      deviceId === undefined ? { type: 'addon', id: 'fake' } : { type: 'device', id: deviceId }
    for (const [handler, wanted] of [...this.subscriptions]) {
      if (wanted.category !== category) continue
      if (wanted.deviceId !== undefined && wanted.deviceId !== deviceId) continue
      handler({ category, source, data })
    }
  }

  runByHand(...evaluateConditions: boolean[]): void {
    this.manual.push(
      ...evaluateConditions.map((evaluate, at) => ({
        requestId: `q${at}`,
        evaluateConditions: evaluate,
      })),
    )
    this.emit('automation.run-requested', { blockId: this.blockId })
  }

  traces(): readonly AutomationRunTrace[] {
    return this.calls.flatMap(({ what, input }) => {
      if (what !== 'coreBlocks.reportAutomationRun') return []
      const trace: unknown = Object(input)['trace']
      return trace === undefined ? [] : [AutomationRunTraceSchema.parse(trace)]
    })
  }

  outcomes(): readonly unknown[] {
    return this.traces().map(({ outcome }) => outcome)
  }

  /** Every call of one procedure (`cap.method`) or every log line that starts with `what`. */
  inputsOf(what: string): readonly unknown[] {
    return this.calls.flatMap((call) => (call.what.startsWith(what) ? [call.input] : []))
  }

  presses(): readonly unknown[] {
    return this.calls.flatMap(({ what, input }) =>
      what === 'button.press' ? [Object(input)['label']] : [],
    )
  }

  private note(what: string, input: unknown): void {
    this.calls.push({ what, input })
  }
}

/** The documented boundary of the fake: it answers only the procedures the recipes of its specs call. */
function isHost(value: unknown): value is Host {
  return typeof value === 'object' && value !== null && 'blockId' in value && 'clock' in value
}

/** Lets `ms` of the fake clock pass, and what was waiting run. */
export const turn = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
