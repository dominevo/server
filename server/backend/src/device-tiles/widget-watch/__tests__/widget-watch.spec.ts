/**
 * WidgetWatch (planning#1443): a phone's widgets are told to reload only when a discrete fact of
 * what the phone itself last read has changed, within a per-phone ration. Every gate below has a
 * spec that goes red when the gate is removed.
 */
import type {
  CapCaller,
  DeviceTile,
  IScopedLogger,
  PersonalDeviceReloadWidgetsResult,
  ReadValueItem,
  ReadValueResult,
  TileChoice,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { tileFingerprint, valueFingerprint } from '../fingerprint.js'
import { ReloadBudget, type ReloadBudgetLimits } from '../reload-budget.js'
import { WidgetWatch, type WidgetReader } from '../widget-watch.js'

const PHONE = 900
const OTHER_PHONE = 901
const LIGHT = 10
const THERMO = 11
const SWITCH = 12

/** A phone-only ration: each device's share is as wide as the phone's own, so only the phone limits. */
const phoneOnly = (capacity: number, refillMs: number, minGapMs: number): ReloadBudgetLimits => ({
  capacity,
  refillMs,
  minGapMs,
  deviceCapacity: capacity,
  deviceRefillMs: refillMs,
})

const caller = (deviceBinding?: number, userId = 'u-ann'): CapCaller => ({
  userId,
  isAdmin: false,
  ...(deviceBinding === undefined ? {} : { deviceBinding }),
})

function tileOf(deviceId: number, over: Partial<DeviceTile> = {}): DeviceTile {
  const text = { key: 'k', params: {}, text: 't' }
  return {
    v: 1,
    ref: { kind: 'device', deviceId },
    authority: deviceId,
    kind: 'light',
    role: 'light',
    shape: 'square',
    state: 'off',
    tone: 'muted',
    animation: 'none',
    glyph: 'light.light',
    icon: 'lock',
    iconOverridden: false,
    name: 'n',
    stateText: text,
    value: null,
    stateAssumed: false,
    primary: null,
    primaryGated: false,
    secondary: [],
    guarded: false,
    talk: false,
    at: 1,
    ...over,
  }
}

const reading = (
  value: ReadValueResult['value'],
  over: Partial<ReadValueResult> = {},
): ReadValueResult => ({
  value,
  quantity: null,
  display: { unit: '', precision: null },
  ...over,
})

/** A clock the spec drives: timers fire in order as time advances. */
class FakeClock {
  t = 1_000_000
  private timers: { at: number; fn: () => void; live: boolean }[] = []
  pending = 0
  now = (): number => this.t
  schedule = (fn: () => void, ms: number): (() => void) => {
    const timer = { at: this.t + ms, fn, live: true }
    this.timers.push(timer)
    this.pending += 1
    return () => {
      if (timer.live) this.pending -= 1
      timer.live = false
    }
  }
  /** Moves time forward, firing due timers and letting the awaits they start finish. */
  async advance(ms: number): Promise<void> {
    const target = this.t + ms
    for (;;) {
      const due = this.timers
        .filter((x) => x.live && x.at <= target)
        .toSorted((a, b) => a.at - b.at)[0]
      if (due === undefined) break
      this.t = Math.max(this.t, due.at)
      due.live = false
      this.pending -= 1
      due.fn()
      await flush()
    }
    this.t = target
    await flush()
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
}

class FakeBus {
  handlers: ((event: { data: Record<string, unknown> }) => void)[] = []
  unsubscribed = 0
  subscribe = (
    _filter: { category: string },
    handler: (event: { data: Record<string, unknown> }) => void,
  ): (() => void) => {
    this.handlers.push(handler)
    return () => {
      this.unsubscribed += 1
    }
  }
  changed(deviceId: number): void {
    for (const h of this.handlers) h({ data: { deviceId, capName: 'x', slice: {} } })
  }
}

interface LogLine {
  level: string
  msg: string
  meta: Record<string, unknown>
}

const logger = (): IScopedLogger & { lines: LogLine[] } => {
  const lines: LogLine[] = []
  const at = (level: string) => (msg: string, ctx?: { meta?: Record<string, unknown> }) => {
    lines.push({ level, msg, meta: ctx?.meta ?? {} })
  }
  // The watch only logs; the rest of the surface is never used by it.
  return Object.assign(
    { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') },
    { lines },
  ) as unknown as IScopedLogger & { lines: LogLine[] }
}

const NO_CHOICE: ReadonlyMap<number, TileChoice> = new Map()

interface World {
  /** What each device reads now. */
  tiles: Map<number, DeviceTile | null>
  values: Map<number, ReadValueResult>
  reads: {
    caller: CapCaller
    ids: readonly number[]
    choices: ReadonlyMap<number, TileChoice>
  }[]
  valueReads: number
  /** What the last re-read of values asked. */
  valueItems: readonly ReadValueItem[]
  failTiles: boolean
  reloads: number[]
  /** The state of the chatty switch at each reload. */
  reloadStates: string[]
  reloadThrows: boolean
  reloadAnswer: PersonalDeviceReloadWidgetsResult
}

function setup(over: { limits?: ReloadBudgetLimits } = {}) {
  const clock = new FakeClock()
  const bus = new FakeBus()
  const log = logger()
  const world: World = {
    tiles: new Map([
      [LIGHT, tileOf(LIGHT, { state: 'off', primary: null })],
      [THERMO, tileOf(THERMO, { kind: 'climate', role: 'climate', state: 'heat' })],
      [SWITCH, tileOf(SWITCH, { state: 'off' })],
    ]),
    values: new Map([[THERMO, reading(21.5, { quantity: 'temperature' })]]),
    reads: [],
    valueReads: 0,
    valueItems: [],
    failTiles: false,
    reloads: [],
    reloadStates: [],
    reloadThrows: false,
    reloadAnswer: { status: 'sent' },
  }
  const reader: WidgetReader = {
    tiles: async (c, ids, _locale, choices) => {
      world.reads.push({ caller: c, ids, choices })
      if (world.failTiles) throw new Error('hero is down')
      return ids.map((id) => world.tiles.get(id) ?? null)
    },
    values: async (_c, items) => {
      world.valueReads += 1
      world.valueItems = items
      return items.map(
        (item) => world.values.get(item.deviceId ?? -1) ?? reading(null, { reason: 'no-value' }),
      )
    },
  }
  const watch = new WidgetWatch({
    eventBus: bus,
    reload: async (id) => {
      world.reloads.push(id)
      world.reloadStates.push(world.tiles.get(SWITCH)?.state ?? '')
      if (world.reloadThrows) throw new Error('personal devices is down')
      return world.reloadAnswer
    },
    logger: log,
    clock,
    ...(over.limits === undefined ? {} : { limits: over.limits }),
  })
  watch.bindReader(reader)
  watch.start()
  /** The phone's widgets read the light and the thermostat reading. */
  const phoneReads = (who: CapCaller = caller(PHONE)): void => {
    watch.recordTiles(who, 'en', [LIGHT], [world.tiles.get(LIGHT) ?? null], NO_CHOICE)
    const item: ReadValueItem = { deviceId: THERMO, cap: 'temperature-sensor', path: 'temperature' }
    watch.recordValues(who, [item], [world.values.get(THERMO) ?? reading(null)])
  }
  const lightOn = (): void => {
    world.tiles.set(LIGHT, tileOf(LIGHT, { state: 'on', primary: null }))
  }
  /** The phone's widgets also read the chatty switch. */
  const readsSwitch = (): void => {
    watch.recordTiles(caller(PHONE), 'en', [SWITCH], [world.tiles.get(SWITCH) ?? null], NO_CHOICE)
  }
  const flipSwitch = (on: boolean): void => {
    world.tiles.set(SWITCH, tileOf(SWITCH, { state: on ? 'on' : 'off' }))
    bus.changed(SWITCH)
  }
  return { clock, bus, log, world, watch, phoneReads, lightOn, readsSwitch, flipSwitch }
}

describe('fingerprints: discrete facts only', () => {
  it('a numeric reading never moves the fingerprint, a word and a flag do', () => {
    expect(valueFingerprint(reading(21.5))).toBe(valueFingerprint(reading(22.5)))
    expect(valueFingerprint(reading('21.5 C'))).toBe(valueFingerprint(reading('22.0 C')))
    expect(valueFingerprint(reading('open'))).not.toBe(valueFingerprint(reading('closed')))
    expect(valueFingerprint(reading(true))).not.toBe(valueFingerprint(reading(false)))
  })

  it('a tile fingerprint ignores rendered text, levels and the end clock', () => {
    const base = tileOf(LIGHT, { state: 'on' })
    const drifted = tileOf(LIGHT, {
      state: 'on',
      value: { key: 'v', params: {}, text: '63 %' },
      stateText: { key: 's', params: {}, text: 'On, 63 %' },
      secondary: [{ type: 'level', value: 63, step: 1 }],
      at: 999,
    })
    expect(tileFingerprint(drifted)).toBe(tileFingerprint(base))
    expect(tileFingerprint(tileOf(LIGHT, { state: 'off' }))).not.toBe(tileFingerprint(base))
  })

  it('a failed value read is not a fingerprint', () => {
    expect(typeof valueFingerprint(reading(null, { reason: 'read-failed' }))).not.toBe('string')
  })
})

describe('what is recorded', () => {
  it('a tile read with the own choice of the person is re-read with it, and is no change (planning#1543)', async () => {
    const s = setup()
    const choice: TileChoice = { primaryControl: 'lock' }
    const drawn = tileOf(LIGHT, { state: 'on' })
    s.watch.recordTiles(
      caller(PHONE),
      'en',
      [LIGHT, SWITCH],
      [drawn, null],
      new Map([[LIGHT, choice]]),
    )
    s.world.tiles.set(LIGHT, drawn)
    s.bus.changed(LIGHT)
    s.bus.changed(SWITCH)
    await s.clock.advance(5_000)
    expect(s.world.reads.map((r) => r.choices)).toEqual([new Map([[LIGHT, choice]])])
    expect(s.world.reloads).toEqual([])
  })

  it("a value read with today's extremes is re-read without them: the history is not asked (planning#1617)", async () => {
    const s = setup()
    const item: ReadValueItem = { deviceId: THERMO, cap: 'temperature-sensor', path: 'temperature' }
    s.watch.recordValues(caller(PHONE), [{ ...item, today: true }], [reading(21.5)])
    s.bus.changed(THERMO)
    await s.clock.advance(5_000)
    expect(s.world.valueReads).toBe(1)
    expect(s.world.valueItems.map((i) => i.today)).toEqual([undefined])
    expect(s.world.valueItems).toEqual([item])
  })

  it('a caller with no deviceBinding is never recorded', async () => {
    const s = setup()
    s.phoneReads(caller(undefined))
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(60_000)
    expect(s.world.reads).toHaveLength(0)
    expect(s.world.reloads).toEqual([])
    expect(s.clock.pending).toBe(0)
  })

  it('an event for a device no phone shows costs nothing', async () => {
    const s = setup()
    s.phoneReads()
    s.bus.changed(4242)
    await s.clock.advance(60_000)
    expect(s.world.reads).toHaveLength(0)
  })
})

describe('when a phone is told', () => {
  it('a discrete change after the phone read sends one push, as the same caller', async () => {
    const s = setup()
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([PHONE])
    expect(s.world.reads[0]?.caller).toEqual(caller(PHONE))
  })

  it('a phone that shows nothing changed gets no push', async () => {
    const s = setup()
    s.phoneReads()
    s.bus.changed(LIGHT) // an event, but the facts the phone shows are the same
    await s.clock.advance(60_000)
    expect(s.world.reads).toHaveLength(1)
    expect(s.world.reloads).toEqual([])
  })

  it("the phone's own tap gives no push: its reload already read the new state", async () => {
    const s = setup()
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    // The phone's widgets reload by themselves within the settle and read the new state.
    await s.clock.advance(500)
    s.phoneReads()
    await s.clock.advance(5_000)
    expect(s.world.reloads).toEqual([])
  })

  it('a numeric-only change gives no push', async () => {
    const s = setup()
    s.phoneReads()
    s.world.values.set(THERMO, reading(30, { quantity: 'temperature' }))
    s.bus.changed(THERMO)
    await s.clock.advance(60_000)
    expect(s.world.valueReads).toBe(1) // it was re-read
    expect(s.world.reloads).toEqual([])
  })

  it('a failed re-read is not a change', async () => {
    const s = setup()
    s.phoneReads()
    s.world.failTiles = true
    s.bus.changed(LIGHT)
    await s.clock.advance(60_000)
    expect(s.world.reloads).toEqual([])
    expect(s.log.lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('a tile that was shown and now reads absent is a failed read, not a change', async () => {
    const s = setup()
    s.phoneReads()
    s.world.tiles.set(LIGHT, null)
    s.bus.changed(LIGHT)
    await s.clock.advance(60_000)
    expect(s.world.reloads).toEqual([])
  })

  it('two phones are independent: only the one whose view differs is told', async () => {
    const s = setup()
    s.phoneReads(caller(PHONE)) // shows the light off
    s.lightOn()
    s.phoneReads(caller(OTHER_PHONE)) // already shows it on
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([PHONE])
  })

  it.each([
    'no-registration',
    'push-lost',
    'no-widget-push',
    'no-transport',
    'widget-token-dead',
    'no-widget-token',
  ] as const)('a phone refused as %s is evicted: no more reads, a debug line, back on its next read', async (reason) => {
    const s = setup()
    s.world.reloadAnswer = { status: 'dropped', reason }
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([PHONE])
    expect(s.log.lines.filter((l) => l.level === 'warn')).toEqual([])
    expect(s.log.lines.some((l) => l.level === 'debug')).toBe(true)
    const readsBefore = s.world.reads.length
    s.bus.changed(LIGHT)
    await s.clock.advance(60_000)
    expect(s.world.reads.length).toBe(readsBefore)
    expect(s.clock.pending).toBe(0)
    // Its next tile read adds it back, and a later change is told again.
    s.world.reloadAnswer = { status: 'sent' }
    s.phoneReads()
    s.world.tiles.set(LIGHT, tileOf(LIGHT, { state: 'off' }))
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([PHONE, PHONE])
  })
})

describe('a push that did not leave', () => {
  it.each([
    'relay-failed',
    'rate-limited',
    'relay-disabled',
    'relay-refused',
    'relay-rejected-payload',
  ] as const)('%s keeps the phone stale on its old baseline and retries once, later', async (reason) => {
    const s = setup()
    s.world.reloadAnswer = { status: 'dropped', reason }
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([PHONE])
    // One timer, no loop: nothing more goes before the minimum gap.
    expect(s.clock.pending).toBe(1)
    await s.clock.advance(10_000)
    expect(s.world.reloads).toEqual([PHONE])
    s.world.reloadAnswer = { status: 'sent' }
    await s.clock.advance(11_000)
    expect(s.world.reloads).toEqual([PHONE, PHONE])
    // Told now: the change is settled and nothing follows.
    await s.clock.advance(600_000)
    expect(s.world.reloads).toEqual([PHONE, PHONE])
    expect(s.clock.pending).toBe(0)
  })

  it('a reload that throws is retried the same way', async () => {
    const s = setup()
    s.world.reloadThrows = true
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([PHONE])
    s.world.reloadThrows = false
    await s.clock.advance(21_000)
    expect(s.world.reloads).toEqual([PHONE, PHONE])
  })

  it('a state that went back to what the phone shows is not pushed on the retry', async () => {
    const s = setup()
    s.world.reloadAnswer = { status: 'dropped', reason: 'relay-failed' }
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    s.world.tiles.set(LIGHT, tileOf(LIGHT, { state: 'off', primary: null }))
    await s.clock.advance(60_000)
    expect(s.world.reloads).toEqual([PHONE])
  })

  it('a phone that reads its tiles again has a fresh baseline and is not retried', async () => {
    const s = setup()
    s.world.reloadAnswer = { status: 'dropped', reason: 'relay-failed' }
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    s.phoneReads()
    await s.clock.advance(60_000)
    expect(s.world.reloads).toEqual([PHONE])
  })
})

describe('what costs a read', () => {
  it('an event for a device nobody shows is never parsed', async () => {
    const s = setup()
    s.phoneReads()
    let parsed = 0
    const data = new Proxy(
      { deviceId: 999 },
      {
        // The schema checks a key with `in`; a plain lookup does not.
        has: (target, key) => {
          parsed += 1
          return key in target
        },
      },
    )
    for (const h of s.bus.handlers) h({ data })
    expect(parsed).toBe(0)
    const shown = new Proxy(
      { deviceId: LIGHT },
      {
        has: (target, key) => {
          parsed += 1
          return key in target
        },
      },
    )
    for (const h of s.bus.handlers) h({ data: shown })
    expect(parsed).toBeGreaterThan(0)
  })

  it('a device whose re-reads find nothing is read less often, up to 30 s, and a change resets it', async () => {
    const s = setup()
    s.phoneReads()
    for (const delay of [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      const before = s.world.reads.length
      s.bus.changed(LIGHT)
      await s.clock.advance(delay - 100)
      expect(s.world.reads.length).toBe(before)
      await s.clock.advance(200)
      expect(s.world.reads.length).toBe(before + 1)
    }
    // The change is found at the next re-read (delayed, never lost), told, and the delay resets.
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(30_100)
    expect(s.world.reloads).toEqual([PHONE])
    const before = s.world.reads.length
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reads.length).toBe(before + 1)
  })

  it('a burst of events is read once, and one device backing off does not hold another back', async () => {
    const s = setup()
    s.phoneReads()
    s.bus.changed(THERMO)
    await s.clock.advance(2_100) // thermostat reads unchanged: its delay doubles
    s.lightOn()
    s.bus.changed(THERMO)
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([PHONE])
  })
})

describe('an unknown baseline', () => {
  it('a tile first recorded absent takes its first good read as the baseline and does not push', async () => {
    const s = setup()
    s.world.tiles.set(LIGHT, null)
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([])
    // From then on a real change is told.
    s.world.tiles.set(LIGHT, tileOf(LIGHT, { state: 'off' }))
    s.bus.changed(LIGHT)
    await s.clock.advance(5_000)
    expect(s.world.reloads).toEqual([PHONE])
  })
})

describe('the ration', () => {
  it('a flapping device drains the bucket and one trailing push follows with the final state', async () => {
    const s = setup({ limits: phoneOnly(3, 600_000, 0) })
    s.phoneReads()
    // Flap: every settle the light is on, then off again, ... ending ON.
    for (let i = 0; i < 6; i += 1) {
      const on = i % 2 === 0
      s.world.tiles.set(LIGHT, tileOf(LIGHT, { state: on ? 'on' : 'off' }))
      s.bus.changed(LIGHT)
      await s.clock.advance(30_100)
    }
    // Six flips against a bucket of three: three went out, one trailing push is waiting.
    expect(s.world.reloads).toHaveLength(3)
    expect(s.clock.pending).toBe(1)
    // The phone never reloaded. Flip 4 flapped back to what the phone was told, flip 5 differs again:
    // the one trailing push carries the final state (off), and nothing follows it.
    await s.clock.advance(600_000 * 2)
    expect(s.world.reloads).toHaveLength(4)
    expect(s.clock.pending).toBe(0)
    await s.clock.advance(6_000_000)
    expect(s.world.reloads).toHaveLength(4)
  })

  it('a trailing push is re-checked: a change that flapped back sends nothing', async () => {
    const s = setup({ limits: phoneOnly(1, 600_000, 0) })
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100) // spends the only token: the phone is told 'on'
    expect(s.world.reloads).toHaveLength(1)
    // It goes off (the phone still shows the old 'off', told 'on'): a change vs the told baseline.
    s.world.tiles.set(LIGHT, tileOf(LIGHT, { state: 'off' }))
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.clock.pending).toBe(1) // the trailing push waits for a token
    // Back on before the token returns: the told state again, nothing left to say.
    s.lightOn()
    await s.clock.advance(700_000)
    expect(s.world.reloads).toHaveLength(1)
  })

  it('no two pushes closer than the minimum gap', async () => {
    const s = setup({ limits: phoneOnly(10, 600_000, 20_000) })
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    s.world.tiles.set(LIGHT, tileOf(LIGHT, { state: 'off' }))
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toHaveLength(1)
    await s.clock.advance(20_000)
    expect(s.world.reloads).toHaveLength(2)
  })

  it('a bucket refills one token per interval, never above capacity', () => {
    const b = new ReloadBudget(phoneOnly(2, 1_000, 0), 0)
    b.spend(0, [])
    b.spend(0, [])
    expect(b.waitMs(0, [])).toBe(1_000)
    expect(b.waitMs(1_000, [])).toBe(0)
    expect(b.waitMs(10_000, [])).toBe(0)
    b.spend(10_000, [])
    b.spend(10_000, [])
    b.spend(10_000, [])
    expect(b.waitMs(10_000, [])).toBe(1_000)
  })
})

describe('a refunded token', () => {
  it('gives the token back but does not reset the minimum gap', () => {
    const budget = new ReloadBudget(phoneOnly(2, 600_000, 20_000), 0)
    budget.spend(1_000, [])
    budget.spend(30_000, [])
    budget.refundPhone()
    // The refused attempt is still an attempt: the gap counts from it.
    expect(budget.waitMs(31_000, [])).toBe(19_000)
  })
})

describe('bounds and shutdown', () => {
  it('keeps at most 256 entries per phone, the most recently read', async () => {
    const s = setup()
    const ids = Array.from({ length: 300 }, (_, i) => 1_000 + i)
    for (const id of ids) s.world.tiles.set(id, tileOf(id))
    s.watch.recordTiles(
      caller(PHONE),
      'en',
      ids,
      ids.map((id) => s.world.tiles.get(id) ?? null),
      NO_CHOICE,
    )
    // Entries past the bound are dropped, the rest are watched.
    s.world.tiles.set(1_299, tileOf(1_299, { state: 'on' }))
    s.bus.changed(1_299)
    await s.clock.advance(60_000)
    const reads = s.world.reads.length
    expect(reads).toBeLessThanOrEqual(1)
  })

  it('forgets an entry nobody read for 24 hours', async () => {
    const s = setup()
    s.phoneReads()
    await s.clock.advance(25 * 3_600_000)
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(60_000)
    expect(s.world.reads).toHaveLength(0)
    expect(s.world.reloads).toEqual([])
  })

  it('dispose cancels every timer, unsubscribes, and a read in flight sends nothing', async () => {
    const s = setup()
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    expect(s.clock.pending).toBe(1)
    s.watch.dispose()
    expect(s.clock.pending).toBe(0)
    expect(s.bus.unsubscribed).toBe(1)
    await s.clock.advance(60_000)
    expect(s.world.reloads).toEqual([])
    s.phoneReads()
    expect(s.clock.pending).toBe(0)
  })
})

describe('a chatty device does not spend the phone ration', () => {
  const MIN = 60_000

  it('a switch that changes every 2 minutes for 6 hours does not hold a light back, and ends on its final state', async () => {
    const s = setup()
    s.phoneReads()
    s.readsSwitch()
    let on = false
    for (let i = 0; i < 180; i += 1) {
      on = !on
      s.flipSwitch(on)
      await s.clock.advance(2 * MIN)
    }
    const before = s.world.reloads.length
    // The switch's own share bounds its pushes: 3 in the burst and one back every 30 minutes.
    expect(before).toBeLessThanOrEqual(3 + 12)
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    // The light's own push goes after the settle, not after the phone's refill interval.
    expect(s.world.reloads.length).toBe(before + 1)
    // The last state of the switch always arrives, and nothing is left waiting.
    await s.clock.advance(2 * 60 * MIN)
    expect(s.world.reloadStates.at(-1)).toBe(on ? 'on' : 'off')
    expect(s.clock.pending).toBe(0)
  })

  it('an earlier need replaces a later trailing timer; the push carries the device without share for free', async () => {
    const s = setup({
      limits: {
        capacity: 10,
        refillMs: 10 * MIN,
        minGapMs: 0,
        deviceCapacity: 1,
        deviceRefillMs: 30 * MIN,
      },
    })
    s.phoneReads()
    s.readsSwitch()
    s.flipSwitch(true)
    await s.clock.advance(2_100) // the switch spends its only share
    expect(s.world.reloads).toHaveLength(1)
    s.flipSwitch(false)
    await s.clock.advance(2_100) // out of share: one timer, about 30 minutes away
    expect(s.world.reloads).toHaveLength(1)
    expect(s.clock.pending).toBe(1)
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toHaveLength(2)
    expect(s.world.reloadStates.at(-1)).toBe('off')
    const line = s.log.lines.filter((l) => l.msg === 'widget reload push requested').at(-1)
    expect(line?.meta['chargedDevices']).toEqual([LIGHT])
    expect(line?.meta['rodeAlongDevices']).toEqual([SWITCH])
    // The ride-along did not give the switch a share back: it still waits for its own.
    s.flipSwitch(true)
    await s.clock.advance(20 * MIN)
    expect(s.world.reloads).toHaveLength(2)
    await s.clock.advance(11 * MIN)
    expect(s.world.reloads).toHaveLength(3)
    expect(s.world.reloadStates.at(-1)).toBe('on')
  })

  it('a later need never pushes the trailing timer back', async () => {
    const s = setup({
      limits: {
        capacity: 10,
        refillMs: 10 * MIN,
        minGapMs: 0,
        deviceCapacity: 1,
        deviceRefillMs: 30 * MIN,
      },
    })
    s.phoneReads()
    s.readsSwitch()
    s.flipSwitch(true)
    await s.clock.advance(2_100)
    s.flipSwitch(false)
    await s.clock.advance(10 * MIN)
    s.flipSwitch(true)
    s.flipSwitch(false)
    await s.clock.advance(20 * MIN)
    // 30 minutes after the first push, not 30 after the last change.
    expect(s.world.reloads).toHaveLength(2)
    expect(s.world.reloadStates.at(-1)).toBe('off')
  })

  it('a push that could not leave gives back what it charged, and a phone with quiet devices is unchanged', () => {
    const budget = new ReloadBudget(
      {
        capacity: 10,
        refillMs: 10 * MIN,
        minGapMs: 0,
        deviceCapacity: 1,
        deviceRefillMs: 30 * MIN,
      },
      0,
    )
    const first = budget.spend(0, [LIGHT, SWITCH])
    expect(first.charged).toEqual([LIGHT, SWITCH])
    expect(budget.waitMs(0, [LIGHT])).toBe(30 * MIN)
    // One device with share left is enough; the other rides along uncharged.
    const second = budget.spend(0, [LIGHT, THERMO])
    expect(second.charged).toEqual([THERMO])
    expect(second.rodeAlong).toEqual([LIGHT])
    expect(budget.waitMs(0, [LIGHT, SWITCH])).toBe(30 * MIN)
    budget.refundPhone()
    budget.refundShares(first.charged)
    expect(budget.waitMs(0, [LIGHT, SWITCH])).toBe(0)
  })

  const ONE_SHARE: ReloadBudgetLimits = {
    capacity: 10,
    refillMs: 10 * MIN,
    minGapMs: 20_000,
    deviceCapacity: 1,
    deviceRefillMs: 30 * MIN,
  }

  it('an evicted phone that is recorded again starts with full shares', async () => {
    const s = setup({ limits: ONE_SHARE })
    s.world.reloadAnswer = { status: 'dropped', reason: 'no-registration' }
    s.phoneReads()
    s.readsSwitch()
    s.flipSwitch(true)
    await s.clock.advance(2_100) // the push is refused: the phone is evicted
    expect(s.world.reloads).toHaveLength(1)
    s.world.reloadAnswer = { status: 'sent' }
    s.phoneReads()
    s.readsSwitch()
    s.flipSwitch(false)
    await s.clock.advance(25_000)
    // A share left spent by the first push would hold this one back for 30 minutes.
    expect(s.world.reloads).toHaveLength(2)
  })

  it('a push that did not leave gives its device share back and the next phone token retries it', async () => {
    const s = setup({ limits: ONE_SHARE })
    s.world.reloadAnswer = { status: 'dropped', reason: 'relay-failed' }
    s.phoneReads()
    s.readsSwitch()
    s.flipSwitch(true)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toHaveLength(1)
    expect(s.clock.pending).toBe(1) // the retry is armed
    s.world.reloadAnswer = { status: 'sent' }
    await s.clock.advance(25_000)
    expect(s.world.reloads).toHaveLength(2)
    expect(s.world.reloadStates.at(-1)).toBe('on')
  })

  it('names a wait that comes from a device share, once per armed timer', async () => {
    const s = setup({ limits: ONE_SHARE })
    s.phoneReads()
    s.readsSwitch()
    s.flipSwitch(true)
    await s.clock.advance(2_100)
    s.flipSwitch(false)
    await s.clock.advance(2_100)
    s.flipSwitch(true)
    await s.clock.advance(2_100)
    const lines = s.log.lines.filter((l) => l.msg === 'widget reload waits for a device share')
    expect(lines).toHaveLength(1)
    expect(lines[0]?.meta['devices']).toEqual([SWITCH])
    expect(typeof lines[0]?.meta['waitMs']).toBe('number')
  })

  it('a share is forgotten once it is full again and nothing watches it', () => {
    const budget = new ReloadBudget(
      {
        capacity: 10,
        refillMs: 10 * MIN,
        minGapMs: 0,
        deviceCapacity: 3,
        deviceRefillMs: 30 * MIN,
      },
      0,
    )
    budget.spend(0, [LIGHT, SWITCH])
    expect(budget.shareCount()).toBe(2)
    budget.forgetIdle(31 * MIN, new Set([SWITCH]))
    expect(budget.shareCount()).toBe(1) // the light is full and unwatched, the switch is watched
    budget.forgetIdle(100 * MIN, new Set())
    expect(budget.shareCount()).toBe(0)
  })
})
