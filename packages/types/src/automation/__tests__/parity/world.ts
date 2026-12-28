/** The hub, the devices and the network as one block sees them, with everything it asked for written down in order. */
import { syncBuiltinESMExports } from 'node:module'
import { vi } from 'vitest'
import { DeviceType } from '../../../device/device-type.js'
import { appendTrace, AutomationRunTraceSchema, EMPTY_AUTOMATION_STATE } from '../../trace.js'
import { type ScenarioStep, STABLE_DEVICE_ID } from './scenario.js'

export type BlockFn = (ctx: unknown) => () => void

/** One thing the block did: a call to the hub, a log line, a subscription. */
export interface Deed {
  readonly at: number
  readonly what: string
  readonly input?: unknown
}

type Handler = (event: object) => void
interface Subscription {
  readonly category: string
  readonly deviceId?: number
  readonly handler: Handler
}

const START = Date.UTC(2026, 0, 5, 9, 0, 0)

interface Broken {
  reads: boolean
  commands: boolean
  ledger: boolean
  services: boolean
}

export interface PlayOptions {
  /** The run ledger cannot be read when the block starts. */
  readonly ledgerDownAtStart: boolean
  /**
   * Real turns of the event loop given to every step. The previous blocks import `node:net` at every
   * dial, which takes many: a recipe that dials needs them, or the two are compared mid-dial.
   */
  readonly turns: number
}

export interface Played {
  readonly deeds: readonly Deed[]
  /** Timers still armed after the block was stopped and what was in flight has settled. */
  readonly timersLeft: number
  readonly subscriptionsLeft: number
}

class World {
  readonly deeds: Deed[] = []
  readonly subscriptions: Subscription[] = []
  readonly broken: Broken
  private readonly slices = new Map<string, object>()
  private readonly pending: {
    requestId: string
    requestedAt: number
    evaluateConditions: boolean
  }[] = []
  private ledger = EMPTY_AUTOMATION_STATE
  private serviceValue = 20
  private seq = 0
  private reached = 0

  constructor(options: PlayOptions) {
    this.broken = {
      reads: false,
      commands: false,
      ledger: options.ledgerDownAtStart,
      services: false,
    }
  }

  note(what: string, input?: unknown): void {
    // a copy: what the block changes later must not change what it did
    this.deeds.push({
      at: Date.now() - START,
      what,
      ...(input === undefined ? {} : { input: JSON.parse(JSON.stringify(input)) }),
    })
  }

  emit(category: string, data: object, deviceId?: number): void {
    for (const s of this.subscriptions.slice()) {
      if (s.category !== category || (s.deviceId !== undefined && s.deviceId !== deviceId)) continue
      // the bus names the device in `source`; the previous text read it beside `category`, where it
      // never is: here it finds it, so the two are compared on everything else
      s.handler({
        category,
        source:
          deviceId === undefined
            ? { type: 'addon', id: 'parity' }
            : { type: 'device', id: deviceId },
        data,
        ...(deviceId === undefined ? {} : { deviceId }),
      })
    }
  }

  play(step: ScenarioStep): void {
    switch (step.do) {
      case 'advance':
        return
      case 'emit':
        return this.emit(step.category, step.data, step.deviceId)
      case 'state':
        return this.setSlice(step.deviceId, step.cap, step.slice, step.announced)
      case 'break':
        this.broken[step.what] = step.broken
        return
      case 'service':
        this.serviceValue = step.value
        return this.emit('service.changed', { service: 'weather', item: null })
      case 'manual':
        this.seq += 1
        this.pending.push({
          requestId: `q${this.seq}`,
          requestedAt: Date.now(),
          evaluateConditions: step.evaluateConditions,
        })
        if (step.announced) this.emit('automation.run-requested', { blockId: 'parity' })
        return
      case 'fire': {
        this.seq += 1
        const lastEvent = {
          deviceId: step.deviceId,
          eventType: step.eventType,
          data: { channel: this.seq },
          timestamp: Date.now(),
          seq: this.seq,
        }
        this.slices.set(`${step.deviceId}|event-emitter`, {
          eventTypes: ['press', 'other'],
          vocabulary: [],
          lastEvent,
          eventCountSinceStart: this.seq,
        })
        if (!step.dropped) this.emit('event-emitter.event', lastEvent, step.deviceId)
        return
      }
      case 'operate': {
        const principal = {
          kind: 'lock-user',
          userRef: '1',
          name: step.who,
          method: 'pin',
          source: 'keypad',
        }
        this.setSlice(
          step.deviceId,
          'lock-control',
          {
            state: step.state,
            lastOperation: {
              operation: step.state === 'locked' ? 'lock' : 'unlock',
              at: Date.now(),
              principal: step.who === null ? null : principal,
            },
          },
          true,
        )
      }
    }
  }

  private setSlice(deviceId: number, cap: string, slice: object, announced: boolean): void {
    this.slices.set(`${deviceId}|${cap}`, slice)
    if (announced) {
      this.emit('device.state-changed', { deviceId, capName: cap, slice }, deviceId)
    }
  }

  /** `ctx.api`: every call is noted, then answered from the world. */
  api(): unknown {
    const procedure = (cap: string, method: string) => {
      const call = async (input: unknown): Promise<unknown> => {
        this.note(`${cap}.${method}`, input)
        return this.answer(cap, method, input)
      }
      return { query: call, mutate: call }
    }
    return new Proxy(
      {},
      {
        get: (_api, cap) =>
          new Proxy({}, { get: (_cap, method) => procedure(String(cap), String(method)) }),
      },
    )
  }

  private answer(cap: string, method: string, input: unknown): unknown {
    const read = (name: string): unknown =>
      input !== null && typeof input === 'object' ? Reflect.get(input, name) : undefined
    switch (`${cap}.${method}`) {
      case 'deviceState.getCapSlice':
        if (this.broken.reads) throw new Error('hub busy')
        return this.slices.get(`${String(read('deviceId'))}|${String(read('capName'))}`)
      case 'coreBlocks.getAutomationRunState':
        if (this.broken.ledger) throw new Error('hub busy')
        return this.ledger
      case 'coreBlocks.claimManualRuns':
        return { runs: this.pending.splice(0).filter((r) => r.requestedAt > Date.now() - 60_000) }
      case 'coreBlocks.reportAutomationRun': {
        if (this.broken.ledger) throw new Error('hub busy')
        const startedAt = read('runStartedAt')
        const keep = read('keepTraces')
        const trace = AutomationRunTraceSchema.safeParse(read('trace'))
        const { lastRunStartedAt, traces } = this.ledger
        this.ledger = {
          ...this.ledger,
          lastRunStartedAt: typeof startedAt === 'number' ? startedAt : lastRunStartedAt,
          traces: trace.success
            ? appendTrace(traces, trace.data, typeof keep === 'number' ? keep : 20)
            : traces,
        }
        return undefined
      }
      case 'deviceManager.listAll':
        return this.devices(read('deviceIds'))
      case 'deviceManager.listAreas':
        return []
      case 'deviceManager.listDeviceIdsByCaps':
        return [20, 21]
      case 'deviceManager.renderDeviceTemplates':
        return this.renderTemplates(read('templates'))
      case 'services.read': {
        if (this.broken.services) throw new Error('hub busy')
        const refs = read('refs')
        const answer = { value: this.serviceValue, asOfMs: Date.now(), freshUntilMs: null }
        return { answers: Array.isArray(refs) ? refs.map(() => answer) : [] }
      }
      case 'daylightPhase.getPhase':
        return { phase: null }
      case 'siteModes.getModes':
        return { modes: { season: 'winter', holiday: false, nextChangeAtMs: null } }
      case 'system.getSiteLocation':
        return { location: { latitude: 41.9, longitude: 12.5 }, timeZone: 'Europe/Rome' }
      case 'actions.run':
        return this.broken.commands
          ? { runId: 'r', outcome: 'failed', message: 'refused' }
          : { runId: 'r', outcome: 'ran' }
      default:
        if (this.broken.commands) throw new Error(`${cap} is offline`)
        return undefined
    }
  }

  private devices(asked: unknown): unknown {
    const row = (id: number, stableId: string, addonId: string) => ({
      id,
      stableId,
      addonId,
      type: DeviceType.Switch,
      role: null,
      location: null,
      areaId: null,
      disabled: false,
    })
    if (Array.isArray(asked)) return asked.map((id) => row(Number(id), `d:${String(id)}`, 'acme'))
    return [
      row(STABLE_DEVICE_ID, 'acme:out', 'acme'),
      row(STABLE_DEVICE_ID, 'ha:out', 'ha'),
      row(STABLE_DEVICE_ID, 'ha:sensor.outdoor_temperature', 'ha'),
    ]
  }

  private renderTemplates(templates: unknown): unknown {
    const list = Array.isArray(templates) ? templates : []
    return {
      results: list.map((source) =>
        this.broken.reads
          ? { ok: false, refusal: { reason: 'budget-exceeded', message: 'too much' }, trace: [] }
          : {
              ok: true,
              text: `rendered ${String(source).length}`,
              trace: [{ ref: 'state(7)', reason: 'old' }],
            },
      ),
    }
  }

  /** What the network answers, by how many times it was asked: ok, refused, ok… */
  private reach(): boolean {
    this.reached += 1
    return this.reached % 3 !== 1
  }

  readonly fetch = async (url: unknown, init: unknown): Promise<Response> => {
    this.note(`fetch ${String(url)}`, init)
    if (!this.reach()) throw new Error('connection refused')
    return new Response(JSON.stringify({ value: this.reached }), { status: 200 })
  }

  readonly connect = (to: unknown): object => {
    this.note('connect', to)
    const answers = this.reach()
    const heard = new Map<string, (error?: Error) => void>()
    queueMicrotask(() => {
      if (answers) heard.get('connect')?.()
      else heard.get('error')?.(new Error('connection refused'))
    })
    return {
      destroy: () => undefined,
      setTimeout: () => undefined,
      once: (event: string, handler: (error?: Error) => void) => void heard.set(event, handler),
    }
  }
}

/** Real turns of the event loop: a module import is not a fake timer and not a microtask. */
const realSetImmediate = setImmediate
async function settle(turns: number, ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
  for (let i = 0; i < turns; i += 1) {
    await new Promise<void>((resolve) => realSetImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
  }
}

/** The one field the new log lines have and the previous ones had not: the step as the editor numbers it. */
function withoutStepNumber(extras: unknown): unknown {
  if (extras === undefined) return undefined
  return JSON.parse(
    JSON.stringify(extras, (key, value: unknown) => (key === 'stepNumber' ? undefined : value)),
  )
}

/** Run one block through a script, on a clock of its own, and write down everything it did. */
export async function play(
  block: BlockFn,
  steps: readonly ScenarioStep[],
  net: { connect: unknown },
  options: PlayOptions,
): Promise<Played> {
  vi.useFakeTimers({ now: START })
  vi.spyOn(Math, 'random').mockReturnValue(0.37)
  const { turns } = options
  const world = new World(options)
  vi.stubGlobal('fetch', world.fetch)
  const connect = net.connect
  net.connect = world.connect
  // the previous blocks dial through `import('node:net')`, whose exports are a copy
  syncBuiltinESMExports()
  try {
    const log = (level: string) => (message: string, extras?: unknown) =>
      world.note(`log ${level}: ${message}`, withoutStepNumber(extras))
    const stop = block({
      id: 'core-block-parity',
      logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
      eventBus: {
        subscribe: (filter: { category: string; deviceId?: number }, handler: Handler) => {
          world.note(`subscribe ${filter.category}`, filter)
          const entry: Subscription = { ...filter, handler }
          world.subscriptions.push(entry)
          return () => void world.subscriptions.splice(world.subscriptions.indexOf(entry), 1)
        },
      },
      api: world.api(),
    })
    await settle(turns)
    for (const step of steps) {
      world.play(step)
      await settle(turns, step.do === 'advance' ? step.ms : 0)
    }
    await settle(turns, 20_000)
    const deeds = [...world.deeds]
    stop()
    await settle(turns)
    return {
      deeds,
      timersLeft: vi.getTimerCount(),
      subscriptionsLeft: world.subscriptions.length,
    }
  } finally {
    net.connect = connect
    syncBuiltinESMExports()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
}
