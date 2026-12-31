/**
 * The containment of the shared automation host (D1339): what one automation throws is logged as
 * its own and it goes on, saving one does not restart the others, and a block that cannot start is
 * left stopped.
 *
 * The bus is the real one a forked runner has; `run` is a scripted automation where the case is
 * about the containment, and the real `runAutomation` where it is about what an automation keeps.
 */
import {
  type AppRouter,
  type AutomationHost,
  type AutomationHostApplyInput,
  type AutomationRecipe,
  AutomationRecipeSchema,
  automationHostOf,
  coreBlockAddonId,
  EventCategory,
  type HostedAutomation,
  type IScopedLogger,
  type SystemEvent,
} from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { createTRPCClient, type TRPCLink } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUdsEventBus } from '../../../kernel/transport/uds-event-bus.js'
import { AutomationRuntimes, FAILURE_WINDOW_MS, MAX_FAILURES } from '../automation-runtimes.js'
import { ERROR_LOG_PERIOD_MS } from '../repeated-errors.js'

interface Line {
  readonly level: string
  readonly message: string
  readonly extras: unknown
}

function recorder(lines: Line[]): IScopedLogger {
  const at = (level: string) => (message: string, extras?: unknown) =>
    void lines.push({ level, message, extras })
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** What the fake automation of each block does; absent: it starts and keeps quiet. */
type Script = (host: AutomationHost) => () => void

class Bench {
  readonly calls: { readonly blockId: string; readonly path: string; readonly input: unknown }[] =
    []
  readonly logs = new Map<string, Line[]>()
  readonly own: Line[] = []
  private deliver: (event: SystemEvent) => void = () => undefined
  /** The categories the runner still asks its parent for. */
  asked: readonly string[] = []
  private readonly bus = createUdsEventBus(
    {
      emitEvent: () => undefined,
      onEvent: (handler) => void (this.deliver = handler),
      updateEventPatterns: (_owner, patterns) => void (this.asked = patterns),
    },
    'automation-host',
  )

  hostOf = (blockId: string): AutomationHost => {
    const link: TRPCLink<AppRouter> =
      () =>
      ({ op }) =>
        observable((observer) => {
          this.calls.push({ blockId, path: op.path, input: op.input })
          const finish = (): void => {
            observer.next({ result: { data: this.answer(op.path) } })
            observer.complete()
          }
          if (this.holdCommands && op.path === this.commandPath) this.held.push(finish)
          else finish()
        })
    const lines = this.logs.get(blockId) ?? []
    this.logs.set(blockId, lines)
    const context = fakeAddonContext({
      id: coreBlockAddonId(blockId),
      api: createTRPCClient<AppRouter>({ links: [link] }),
    })
    return { ...automationHostOf(context), eventBus: this.bus, logger: recorder(lines) }
  }

  readonly commandPath = 'switch.setState'
  holdCommands = false
  runs: readonly object[] = []
  private readonly held: (() => void)[] = []

  release(): void {
    for (const finish of this.held.splice(0)) finish()
  }

  private answer(path: string): unknown {
    if (path === 'coreBlocks.getAutomationRunState') return { lastRunStartedAt: null, traces: [] }
    if (path === 'coreBlocks.claimManualRuns') {
      const runs = this.runs
      this.runs = []
      return { runs }
    }
    return undefined
  }

  report(deviceId: number): void {
    this.deliver({
      id: `e-${deviceId}`,
      timestamp: new Date(),
      source: { type: 'device', id: deviceId },
      category: EventCategory.DeviceStateChanged,
      data: { deviceId },
    })
  }
}

const recipe = (extra: object = {}): AutomationRecipe =>
  AutomationRecipeSchema.parse({ when: { kind: 'manual' }, actions: [], ...extra })

const block = (id: string, updatedAt = 1, of: unknown = recipe()): HostedAutomation => ({
  id,
  name: `Block ${id}`,
  updatedAt,
  recipe: of,
})

const input = (
  blocks: readonly HostedAutomation[],
  over: Partial<AutomationHostApplyInput> = {},
): AutomationHostApplyInput => ({
  storeLoaded: true,
  blocks: [...blocks],
  restartBlockIds: [],
  ...over,
})

type Breaking = 'subscription' | 'async-subscription' | 'timer' | 'step'

/** An automation that counts what reaches it, and breaks the way the case says. */
function scripted(
  seen: Map<string, number>,
  stopped: string[],
  breaking: Record<string, Breaking>,
): Script {
  return (host) => {
    const id = host.blockId ?? ''
    const how = breaking[id]
    const count = (): void => void seen.set(id, (seen.get(id) ?? 0) + 1)
    const off = host.eventBus.subscribe({ category: EventCategory.DeviceStateChanged }, () => {
      if (how === 'subscription') throw new Error('broke in a subscription')
      count()
      // a handler written `async` hands back a promise the bus does not look at
      return how === 'async-subscription' ? Promise.reject(new Error('broke later')) : undefined
    })
    const timer = host.clock.setInterval(() => {
      if (how === 'timer') throw new Error('broke in a timer')
      count()
    }, 1_000)
    const step = host.clock.setTimeout(() => {
      // a promise nobody awaits, as a step of a run is
      if (how === 'step') {
        void Promise.resolve().then(() => {
          throw new Error('broke in a step')
        })
      }
    }, 1_000)
    return () => {
      stopped.push(id)
      off()
      host.clock.clearInterval(timer)
      host.clock.clearTimeout(step)
    }
  }
}

function make(bench: Bench, script?: Script): AutomationRuntimes {
  return new AutomationRuntimes({
    hostOf: bench.hostOf,
    ...(script === undefined ? {} : { run: (host: AutomationHost) => script(host) }),
    now: () => Date.now(),
    logger: recorder(bench.own),
  })
}

/** Run `work` with `onRejection` as the only listener, as in the forked runner. */
async function rejectingInto(
  onRejection: (reason: unknown) => void,
  work: () => Promise<void>,
): Promise<void> {
  const before = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection')
  process.on('unhandledRejection', onRejection)
  try {
    await work()
    // the rejection is reported after the microtasks of the turn
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    process.removeAllListeners('unhandledRejection')
    for (const listener of before) process.on('unhandledRejection', listener)
  }
}

describe('one automation breaking', () => {
  beforeEach(
    () =>
      void vi.useFakeTimers({
        now: 0,
        toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      }),
  )
  afterEach(() => void vi.useRealTimers())

  const three = (breaking: Record<string, Breaking>) => {
    const bench = new Bench()
    const seen = new Map<string, number>()
    const stopped: string[] = []
    const runtimes = make(bench, scripted(seen, stopped, breaking))
    const all = [block('a'), block('b'), block('c')]
    runtimes.apply(input(all))
    return { bench, seen, stopped, runtimes, all }
  }

  const errorsOf = (bench: Bench, id: string) =>
    (bench.logs.get(id) ?? []).filter((line) => line.level === 'error')

  it('by a throw in a subscription: logged with its block and device, and it goes on', () => {
    const { bench, seen, stopped, runtimes, all } = three({ b: 'subscription' })
    bench.report(7)
    bench.report(7)
    expect([seen.get('a'), seen.get('c'), stopped]).toEqual([2, 2, []])
    expect(runtimes.apply(input(all)).runningBlockIds).toEqual(['a', 'b', 'c'])
    // The same error again is counted, not written again.
    expect(errorsOf(bench, 'b')).toHaveLength(1)
    expect(errorsOf(bench, 'b')[0]?.extras).toMatchObject({
      tags: { deviceId: 7 },
      meta: { blockId: 'b', error: expect.stringContaining('broke in a subscription') },
    })
  })

  it('the same error over and over: once a period, with how often it repeated', () => {
    const { bench, runtimes } = three({ b: 'subscription' })
    for (let time = 0; time < 5; time += 1) bench.report(7)
    expect(errorsOf(bench, 'b')).toHaveLength(1)
    vi.advanceTimersByTime(ERROR_LOG_PERIOD_MS)
    bench.report(7)
    expect(errorsOf(bench, 'b')[1]?.extras).toMatchObject({ meta: { repeats: 4 } })
    bench.report(7)
    bench.report(7)
    runtimes.shutdown()
    // What was still uncounted is written when the automation stops.
    expect(errorsOf(bench, 'b')[2]?.extras).toMatchObject({ meta: { repeats: 2 } })
  })

  it('by a subscription handler that rejects: logged with the device, and it goes on', async () => {
    const { bench, stopped } = three({ b: 'async-subscription' })
    bench.report(7)
    await vi.advanceTimersByTimeAsync(0)
    expect(stopped).toEqual([])
    expect(errorsOf(bench, 'b')[0]?.extras).toMatchObject({ tags: { deviceId: 7 } })
  })

  it('a stopped automation keeps no timer and no subscription, whatever its own stop left', () => {
    const bench = new Bench()
    let delivered = 0
    const runtimes = make(bench, (host) => {
      host.eventBus.subscribe({ category: EventCategory.DeviceStateChanged }, () => {
        delivered += 1
      })
      host.clock.setInterval(() => undefined, 1_000)
      host.clock.setTimeout(() => undefined, 1_000)
      return () => undefined
    })
    runtimes.apply(input([block('a')]))
    expect(vi.getTimerCount()).toBe(2)
    runtimes.apply(input([]))
    bench.report(7)
    expect([vi.getTimerCount(), delivered, bench.asked]).toEqual([0, 0, []])
  })

  it('by a throw in a timer: logged, and the timer keeps firing', async () => {
    const { bench, seen, stopped } = three({ b: 'timer' })
    await vi.advanceTimersByTimeAsync(3_000)
    expect([seen.get('a'), seen.get('c'), stopped]).toEqual([3, 3, []])
    // Three throws of the same error: one line until the period is over.
    expect(errorsOf(bench, 'b')).toHaveLength(1)
  })

  it('by a rejected promise nobody awaited: logged as its block, which goes on', async () => {
    const { bench, runtimes, stopped, all } = three({ b: 'step' })
    await rejectingInto(
      (reason) => runtimes.unhandled(reason),
      async () => void (await vi.advanceTimersByTimeAsync(1_000)),
    )
    expect(stopped).toEqual([])
    expect(runtimes.apply(input(all)).runningBlockIds).toEqual(['a', 'b', 'c'])
    expect(errorsOf(bench, 'b')[0]?.extras).toMatchObject({
      meta: { blockId: 'b', error: expect.stringContaining('broke in a step') },
    })
  })

  it('a rejection nobody can be named for is logged and fails no block', async () => {
    const { bench, runtimes, stopped, all } = three({})
    await rejectingInto(
      (reason) => runtimes.unhandled(reason),
      async () => void Promise.reject(new Error('from nowhere')),
    )
    expect(stopped).toEqual([])
    expect(runtimes.apply(input(all)).runningBlockIds).toEqual(['a', 'b', 'c'])
    expect(bench.own).toContainEqual(expect.objectContaining({ level: 'error' }))
  })

  const cannotStart: Script = () => {
    throw new Error('cannot start')
  }

  it('one that cannot start is tried again, then left stopped until it is saved', () => {
    const bench = new Bench()
    let tries = 0
    const runtimes = make(bench, (host) => {
      tries += 1
      return cannotStart(host)
    })
    let last = runtimes.apply(input([block('b')]))
    expect(last.blocks[0]?.reason).toContain('is tried again')
    expect(last.blocks[0]?.givenUp).toBeUndefined()
    for (let pass = 0; pass < MAX_FAILURES + 2; pass += 1) {
      last = runtimes.apply(input([block('b')]))
    }
    expect(last.blocks[0]).toMatchObject({ status: 'failed', givenUp: true })
    expect(last.blocks[0]?.reason).toContain('not started again until it is saved')
    expect(tries).toBe(MAX_FAILURES)
    runtimes.apply(input([block('b', 2)]))
    expect(tries).toBe(MAX_FAILURES + 1)
  })

  it('failures to start older than the window are forgotten', () => {
    const runtimes = make(new Bench(), cannotStart)
    for (let pass = 0; pass < MAX_FAILURES + 2; pass += 1) {
      vi.advanceTimersByTime(FAILURE_WINDOW_MS)
      expect(runtimes.apply(input([block('b')])).blocks[0]?.givenUp).toBeUndefined()
    }
  })
})

describe('the set the host is given', () => {
  const setup = () => {
    const bench = new Bench()
    const seen = new Map<string, number>()
    const stopped: string[] = []
    const runtimes = make(bench, scripted(seen, stopped, {}))
    runtimes.apply(input([block('a'), block('b')]))
    return { bench, seen, stopped, runtimes }
  }

  it('keeps the runtime of an unchanged block and replaces only the saved one', () => {
    const { stopped, runtimes } = setup()
    runtimes.apply(input([block('a'), block('b')]))
    expect(stopped).toEqual([])
    runtimes.apply(input([block('a', 2), block('b')]))
    expect(stopped).toEqual(['a'])
  })

  it('stops only the block that was switched off or deleted', () => {
    const { bench, seen, stopped, runtimes } = setup()
    expect(runtimes.apply(input([block('b')])).runningBlockIds).toEqual(['b'])
    bench.report(7)
    expect([stopped, seen.get('a'), seen.get('b')]).toEqual([['a'], undefined, 1])
  })

  it('rebuilds a block the operator restarts', () => {
    const { stopped, runtimes } = setup()
    runtimes.apply(input([block('a'), block('b')], { restartBlockIds: ['b'] }))
    expect(stopped).toEqual(['b'])
  })

  it('stops nothing while the store is not loaded', () => {
    const { stopped, runtimes } = setup()
    const result = runtimes.apply(input([], { storeLoaded: false }))
    expect([result.acted, result.runningBlockIds, stopped]).toEqual([false, ['a', 'b'], []])
  })

  it('stops all at shutdown', () => {
    const { stopped, runtimes } = setup()
    runtimes.shutdown()
    expect(stopped).toEqual(['a', 'b'])
  })
})

describe('with the real implementation', () => {
  beforeEach(
    () =>
      void vi.useFakeTimers({
        now: 0,
        toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      }),
  )
  afterEach(() => void vi.useRealTimers())

  const waiting = recipe({ actions: [{ kind: 'wait', seconds: 60 }] })
  const of = (bench: Bench, blockId: string, path: string) =>
    bench.calls.filter((call) => call.blockId === blockId && call.path === path)

  it('a block reads its own ledger when the host starts it again (holds, cooldown)', async () => {
    const bench = new Bench()
    make(bench).apply(input([block('a', 1, waiting)]))
    // the host process restarted: nothing is left, and the whole set is sent again
    make(bench).apply(input([block('a', 1, waiting)]))
    await vi.advanceTimersByTimeAsync(0)
    expect(of(bench, 'a', 'coreBlocks.getAutomationRunState').map((c) => c.input)).toEqual([
      { blockId: 'a' },
      { blockId: 'a' },
    ])
  })

  it('a step in flight when the block is withdrawn may finish; no step follows it', async () => {
    const bench = new Bench()
    const on = (deviceId: number) => ({
      kind: 'command',
      target: { kind: 'devices', ids: [deviceId] },
      actionId: 'switch.on',
    })
    const runtimes = make(bench)
    bench.runs = [{ requestId: 'r1', requestedAt: 0, evaluateConditions: false }]
    bench.holdCommands = true
    runtimes.apply(input([block('a', 1, recipe({ actions: [on(1), on(2)] }))]))
    await vi.advanceTimersByTimeAsync(100)
    const commanded = () => of(bench, 'a', bench.commandPath).map((call) => call.input)
    expect(commanded()).toHaveLength(1)
    runtimes.apply(input([]))
    bench.release()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(commanded()).toHaveLength(1)
  })

  it('a "Run code" step is refused', () => {
    const bench = new Bench()
    const coded = recipe({ actions: [{ kind: 'code', code: 'vars.a = 1' }] })
    const result = make(bench).apply(input([block('a', 1, coded), block('b')]))
    expect(result.blocks[0]?.reason).toContain('Run code')
    expect(result.runningBlockIds).toEqual(['b'])
  })

  it('a recipe that does not parse fails its block only', () => {
    const bench = new Bench()
    const result = make(bench).apply(input([block('a', 1, { nonsense: true }), block('b')]))
    expect(result.blocks[0]?.status).toBe('failed')
    expect(result.runningBlockIds).toEqual(['b'])
  })
})
