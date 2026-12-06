import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import {
  ClimateWindowWatcher,
  type ClimateLinks,
  type ClimateWindowOpenEvent,
  type WatcherDeps,
} from '../watcher.js'
import type { HoldState } from '../watch.js'

const MIN = 60_000

function logger(): IScopedLogger & { warns: { msg: string; tags: unknown }[] } {
  const warns: { msg: string; tags: unknown }[] = []
  const self: IScopedLogger & { warns: { msg: string; tags: unknown }[] } = {
    warns,
    debug: () => undefined,
    info: () => undefined,
    warn: (msg, extras) => {
      warns.push({ msg, tags: extras?.tags })
    },
    error: () => undefined,
    child: () => self,
    withTags: () => self,
  }
  return self
}

interface Rig {
  readonly watcher: ClimateWindowWatcher
  readonly events: ClimateWindowOpenEvent[]
  readonly saved: Map<number, HoldState | null>
  readonly log: ReturnType<typeof logger>
  readonly slices: Map<string, Record<string, unknown> | 'throw'>
  links: ClimateLinks
}

function rig(opts: { held?: HoldState } = {}): Rig {
  const events: ClimateWindowOpenEvent[] = []
  const saved = new Map<number, HoldState | null>()
  const slices = new Map<string, Record<string, unknown> | 'throw'>()
  const log = logger()
  const state: { links: ClimateLinks } = {
    links: { contactIds: [10], minutes: 45 },
  }
  const deps: WatcherDeps = {
    logger: log,
    now: () => Date.now(),
    listClimateIds: async () => [1],
    readLinks: async () => state.links,
    readSlice: async (id, cap) => {
      const v = slices.get(`${id}:${cap}`)
      if (v === 'throw') throw new Error('rpc down')
      return v ?? null
    },
    loadHold: async () => opts.held ?? null,
    saveHold: async (id, s) => {
      saved.set(id, s)
    },
    emit: (e) => events.push(e),
  }
  const r = {
    watcher: new ClimateWindowWatcher(deps),
    events,
    saved,
    log,
    slices,
    get links() {
      return state.links
    },
    set links(v: ClimateLinks) {
      state.links = v
    },
  }
  return r
}

describe('ClimateWindowWatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => vi.useRealTimers())

  it('raises one event with the device payload after the alert minutes, then no more', async () => {
    const r = rig()
    r.slices.set('1:climate-control', { mode: 'heat' })
    r.slices.set('10:contact', { entryOpen: true })
    await r.watcher.refresh()
    expect(r.events).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(44 * MIN)
    expect(r.events).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(MIN)
    expect(r.events).toEqual([
      {
        deviceId: 1,
        openContactIds: [10],
        openSinceMs: 1_000_000,
        minutes: 45,
      },
    ])
    await vi.advanceTimersByTimeAsync(120 * MIN)
    expect(r.events).toHaveLength(1)
  })

  it('a close before the deadline cancels the timer', async () => {
    const r = rig()
    r.slices.set('1:climate-control', { mode: 'heat' })
    r.slices.set('10:contact', { entryOpen: true })
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(30 * MIN)
    r.watcher.onState(10, 'contact', { entryOpen: false })
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(r.events).toHaveLength(0)
    expect(r.saved.get(1)).toBeNull()
  })

  it('persists the hold start and restores it after a restart, firing at the original deadline', async () => {
    const first = rig()
    first.slices.set('1:climate-control', { mode: 'heat' })
    first.slices.set('10:contact', { entryOpen: true })
    await first.watcher.refresh()
    expect(first.saved.get(1)).toEqual({ since: 1_000_000, fired: false })
    first.watcher.stop()
    await vi.advanceTimersByTimeAsync(40 * MIN)

    const second = rig({ held: { since: 1_000_000, fired: false } })
    second.slices.set('1:climate-control', { mode: 'heat' })
    second.slices.set('10:contact', { entryOpen: true })
    await second.watcher.refresh()
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect(second.events).toHaveLength(1)
    expect(second.events[0]?.openSinceMs).toBe(1_000_000)
  })

  it('a restored hold that already fired does not fire again', async () => {
    const r = rig({ held: { since: 900_000, fired: true } })
    r.slices.set('1:climate-control', { mode: 'heat' })
    r.slices.set('10:contact', { entryOpen: true })
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(120 * MIN)
    expect(r.events).toHaveLength(0)
  })

  it('an unreadable contact is unknown, logged with the deviceId tag, and starts nothing', async () => {
    const r = rig()
    r.slices.set('1:climate-control', { mode: 'heat' })
    r.slices.set('10:contact', 'throw')
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(120 * MIN)
    expect(r.events).toHaveLength(0)
    expect(r.log.warns.some((w) => (w.tags as { deviceId: number }).deviceId === 10)).toBe(true)
  })

  it('a contact opening later starts the hold at that moment, from the bus state', async () => {
    const r = rig()
    r.slices.set('1:climate-control', { mode: 'cool' })
    r.slices.set('10:contact', { entryOpen: false })
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(10 * MIN)
    r.watcher.onState(10, 'contact', { entryOpen: true })
    await vi.advanceTimersByTimeAsync(44 * MIN)
    expect(r.events).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(MIN)
    expect(r.events).toHaveLength(1)
  })

  it('turning the climate off before the deadline cancels the alert', async () => {
    const r = rig()
    r.slices.set('1:climate-control', { mode: 'heat' })
    r.slices.set('10:contact', { entryOpen: true })
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(20 * MIN)
    r.watcher.onState(1, 'climate-control', { mode: 'off' })
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(r.events).toHaveLength(0)
  })

  it('a contact the climate does not link is ignored', async () => {
    const r = rig()
    r.slices.set('1:climate-control', { mode: 'heat' })
    r.slices.set('10:contact', { entryOpen: false })
    await r.watcher.refresh()
    r.watcher.onState(99, 'contact', { entryOpen: true })
    await vi.advanceTimersByTimeAsync(120 * MIN)
    expect(r.events).toHaveLength(0)
  })
})
