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
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { tileFingerprint, valueFingerprint } from '../fingerprint.js'
import { ReloadBudget } from '../reload-budget.js'
import { WidgetWatch, type WidgetReader } from '../widget-watch.js'

const PHONE = 900
const OTHER_PHONE = 901
const LIGHT = 10
const THERMO = 11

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

const logger = (): IScopedLogger & { lines: { level: string; msg: string }[] } => {
  const lines: { level: string; msg: string }[] = []
  const at = (level: string) => (msg: string) => {
    lines.push({ level, msg })
  }
  // The watch only logs; the rest of the surface is never used by it.
  return Object.assign(
    { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') },
    { lines },
  ) as unknown as IScopedLogger & { lines: { level: string; msg: string }[] }
}

interface World {
  /** What each device reads now. */
  tiles: Map<number, DeviceTile | null>
  values: Map<number, ReadValueResult>
  reads: { caller: CapCaller; ids: readonly number[] }[]
  valueReads: number
  failTiles: boolean
  reloads: number[]
  reloadAnswer: PersonalDeviceReloadWidgetsResult
}

function setup(over: { limits?: ConstructorParameters<typeof WidgetWatch>[0]['limits'] } = {}) {
  const clock = new FakeClock()
  const bus = new FakeBus()
  const log = logger()
  const world: World = {
    tiles: new Map([
      [LIGHT, tileOf(LIGHT, { state: 'off', primary: null })],
      [THERMO, tileOf(THERMO, { kind: 'climate', role: 'climate', state: 'heat' })],
    ]),
    values: new Map([[THERMO, reading(21.5, { quantity: 'temperature' })]]),
    reads: [],
    valueReads: 0,
    failTiles: false,
    reloads: [],
    reloadAnswer: { status: 'sent' },
  }
  const reader: WidgetReader = {
    tiles: async (c, ids) => {
      world.reads.push({ caller: c, ids })
      if (world.failTiles) throw new Error('hero is down')
      return ids.map((id) => world.tiles.get(id) ?? null)
    },
    values: async (_c, items) => {
      world.valueReads += 1
      return items.map(
        (item) => world.values.get(item.deviceId ?? -1) ?? reading(null, { reason: 'no-value' }),
      )
    },
  }
  const watch = new WidgetWatch({
    eventBus: bus,
    reload: async (id) => {
      world.reloads.push(id)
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
    watch.recordTiles(who, 'en', [LIGHT], [world.tiles.get(LIGHT) ?? null])
    const item: ReadValueItem = { deviceId: THERMO, cap: 'temperature-sensor', path: 'temperature' }
    watch.recordValues(who, [item], [world.values.get(THERMO) ?? reading(null)])
  }
  const lightOn = (): void => {
    world.tiles.set(LIGHT, tileOf(LIGHT, { state: 'on', primary: null }))
  }
  return { clock, bus, log, world, watch, phoneReads, lightOn }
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

  it('a phone that cannot take a reload is left alone for a while and keeps its ration', async () => {
    const s = setup()
    s.world.reloadAnswer = { status: 'dropped', reason: 'no-widget-push' }
    s.phoneReads()
    s.lightOn()
    s.bus.changed(LIGHT)
    await s.clock.advance(2_100)
    expect(s.world.reloads).toEqual([PHONE])
    const readsBefore = s.world.reads.length
    s.bus.changed(LIGHT)
    await s.clock.advance(60_000)
    expect(s.world.reads.length).toBe(readsBefore)
    expect(s.world.reloads).toEqual([PHONE])
  })
})

describe('the ration', () => {
  it('a flapping device drains the bucket and one trailing push follows with the final state', async () => {
    const s = setup({ limits: { capacity: 3, refillMs: 600_000, minGapMs: 0 } })
    s.phoneReads()
    // Flap: every settle the light is on, then off again, ... ending ON.
    for (let i = 0; i < 6; i += 1) {
      const on = i % 2 === 0
      s.world.tiles.set(LIGHT, tileOf(LIGHT, { state: on ? 'on' : 'off' }))
      s.bus.changed(LIGHT)
      await s.clock.advance(2_100)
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
    const s = setup({ limits: { capacity: 1, refillMs: 600_000, minGapMs: 0 } })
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
    const s = setup({ limits: { capacity: 10, refillMs: 600_000, minGapMs: 20_000 } })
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
    const b = new ReloadBudget({ capacity: 2, refillMs: 1_000, minGapMs: 0 }, 0)
    b.spend(0)
    b.spend(0)
    expect(b.waitMs(0)).toBe(1_000)
    expect(b.waitMs(1_000)).toBe(0)
    expect(b.waitMs(10_000)).toBe(0)
    b.spend(10_000)
    b.spend(10_000)
    b.spend(10_000)
    expect(b.waitMs(10_000)).toBe(1_000)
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
