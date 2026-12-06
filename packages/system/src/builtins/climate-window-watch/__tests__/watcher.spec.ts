import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import {
  ClimateWindowWatcher,
  type ClimateLinks,
  type ClimateWindowOpenEvent,
  type WatcherDeps,
} from '../watcher.js'
import type { HoldState } from '../watch.js'
import type { ResumeEntry } from '../resume-ledger.js'

const MIN = 60_000

interface LogLine {
  msg: string
  tags: unknown
}

function logger(): IScopedLogger & { warns: LogLine[]; infos: LogLine[] } {
  const warns: LogLine[] = []
  const infos: LogLine[] = []
  const self: IScopedLogger & { warns: LogLine[]; infos: LogLine[] } = {
    warns,
    infos,
    debug: () => undefined,
    info: (msg, extras) => {
      infos.push({ msg, tags: extras?.tags })
    },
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
  ids: number[]
  loadFails: boolean
  saveFails: boolean
  gate: Promise<void> | null
  loadGate: Promise<void> | null
  readonly saves: (HoldState | null)[]
  /** The store behind the resume ledger, per climate. */
  readonly ledger: Map<number, ResumeEntry | null>
  readonly modeCalls: { id: number; mode: string }[]
  setModeFails: boolean
  setModeGate: Promise<void> | null
}

function rig(opts: { held?: HoldState; entry?: ResumeEntry } = {}): Rig {
  const events: ClimateWindowOpenEvent[] = []
  const saved = new Map<number, HoldState | null>()
  const slices = new Map<string, Record<string, unknown> | 'throw'>()
  const log = logger()
  const state = {
    links: { contactIds: [10], minutes: 45 } as ClimateLinks,
    ids: [1],
    loadFails: false,
    saveFails: false,
    setModeFails: false,
    setModeGate: null as Promise<void> | null,
    gate: null as Promise<void> | null,
    loadGate: null as Promise<void> | null,
  }
  const saves: (HoldState | null)[] = []
  const ledger = new Map<number, ResumeEntry | null>(opts.entry ? [[1, opts.entry]] : [])
  const modeCalls: { id: number; mode: string }[] = []
  const deps: WatcherDeps = {
    logger: log,
    now: () => Date.now(),
    listClimateIds: async () => state.ids,
    readLinks: async () => state.links,
    readSlice: async (id, cap) => {
      if (state.gate !== null) await state.gate
      const v = slices.get(`${id}:${cap}`)
      if (v === 'throw') throw new Error('rpc down')
      return v ?? null
    },
    loadHold: async () => {
      if (state.loadGate !== null) await state.loadGate
      if (state.loadFails) throw new Error('store down')
      return opts.held ?? null
    },
    saveHold: async (id, s) => {
      saves.push(s)
      if (state.saveFails) throw new Error('store down')
      saved.set(id, s)
    },
    loadResume: async (id) => ledger.get(id) ?? null,
    saveResume: async (id, entry) => {
      ledger.set(id, entry)
    },
    setMode: async (id, mode) => {
      if (state.setModeGate !== null) await state.setModeGate
      if (state.setModeFails) throw new Error('climate offline')
      modeCalls.push({ id, mode })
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
    get ids() {
      return state.ids
    },
    set ids(v: number[]) {
      state.ids = v
    },
    get loadFails() {
      return state.loadFails
    },
    set loadFails(v: boolean) {
      state.loadFails = v
    },
    get saveFails() {
      return state.saveFails
    },
    set saveFails(v: boolean) {
      state.saveFails = v
    },
    get gate() {
      return state.gate
    },
    set gate(v: Promise<void> | null) {
      state.gate = v
    },
    get loadGate() {
      return state.loadGate
    },
    set loadGate(v: Promise<void> | null) {
      state.loadGate = v
    },
    saves,
    ledger,
    modeCalls,
    get setModeFails() {
      return state.setModeFails
    },
    set setModeFails(v: boolean) {
      state.setModeFails = v
    },
    get setModeGate() {
      return state.setModeGate
    },
    set setModeGate(v: Promise<void> | null) {
      state.setModeGate = v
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

  const heating = (r: Rig, contactOpen: boolean): void => {
    r.slices.set('1:climate-control', { mode: 'heat' })
    r.slices.set('10:contact', { entryOpen: contactOpen })
  }

  it('a failed load of the persisted hold keeps the climate silent until a load succeeds', async () => {
    const r = rig({ held: { since: 1_000_000, fired: true } })
    heating(r, true)
    r.loadFails = true
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(120 * MIN)
    expect(r.events).toHaveLength(0)
    expect(r.saves).toHaveLength(0)
    expect(r.log.warns.some((w) => (w.tags as { deviceId: number }).deviceId === 1)).toBe(true)
    r.loadFails = false
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(120 * MIN)
    expect(r.events).toHaveLength(0) // the restored hold had already fired
  })

  it('a failed save is logged with the deviceId and retried on the next change', async () => {
    const r = rig()
    heating(r, true)
    r.saveFails = true
    await r.watcher.refresh()
    expect(r.log.warns.some((w) => w.msg.includes('persist'))).toBe(true)
    r.saveFails = false
    r.watcher.onState(10, 'contact', { entryOpen: false })
    r.watcher.onState(10, 'contact', { entryOpen: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(r.saved.get(1)).not.toBeNull()
  })

  it('boot writes nothing for a climate with no hold', async () => {
    const r = rig()
    heating(r, false)
    await r.watcher.refresh()
    expect(r.saves).toHaveLength(0)
  })

  it('a failed or empty read keeps the value the bus gave', async () => {
    const r = rig()
    heating(r, false)
    await r.watcher.refresh()
    r.watcher.onState(10, 'contact', { entryOpen: true })
    r.slices.set('10:contact', 'throw')
    await r.watcher.refresh()
    r.slices.delete('10:contact')
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(45 * MIN)
    expect(r.events).toHaveLength(1)
  })

  it('a bus value wins over a polled read that began before it', async () => {
    const r = rig()
    heating(r, false)
    let release: () => void = () => undefined
    r.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const pending = r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(10)
    r.watcher.onState(10, 'contact', { entryOpen: true })
    release()
    await pending
    await vi.advanceTimersByTimeAsync(45 * MIN)
    expect(r.events).toHaveLength(1)
  })

  it('a climate missing from one list read writes nothing and keeps its hold', async () => {
    const r = rig()
    heating(r, true)
    await r.watcher.refresh()
    const savesBefore = r.saves.length
    await vi.advanceTimersByTimeAsync(10 * MIN)
    r.ids = []
    await r.watcher.refresh()
    expect(r.saves).toHaveLength(savesBefore)
    r.ids = [1]
    await r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(35 * MIN)
    expect(r.events).toHaveLength(1)
    expect(r.events[0]?.openSinceMs).toBe(1_000_000)
  })

  it('a persisted hold whose contact is now closed is dropped', async () => {
    const r = rig({ held: { since: 1_000_000, fired: false } })
    heating(r, false)
    await r.watcher.refresh()
    expect(r.saved.get(1)).toBeNull()
    await vi.advanceTimersByTimeAsync(120 * MIN)
    expect(r.events).toHaveLength(0)
  })

  it('polls the links on the interval and picks up a Customize edit', async () => {
    const r = rig()
    heating(r, true)
    r.links = { contactIds: [99], minutes: 45 }
    r.watcher.startPolling(60_000, () => undefined)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(r.events).toHaveLength(0)
    r.links = { contactIds: [10], minutes: 45 }
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.advanceTimersByTimeAsync(45 * MIN)
    expect(r.events).toHaveLength(1)
    r.watcher.stop()
  })

  it('a bus event while the persisted hold is still loading does not start a fresh hold', async () => {
    const r = rig({ held: { since: 900_000, fired: true } })
    heating(r, true)
    let release: () => void = () => undefined
    r.loadGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const pending = r.watcher.refresh()
    await vi.advanceTimersByTimeAsync(10)
    r.watcher.onState(10, 'contact', { entryOpen: true })
    r.watcher.onState(1, 'climate-control', { mode: 'heat' })
    release()
    await pending
    expect(r.saves).not.toContainEqual({
      since: expect.any(Number),
      fired: false,
    })
    await vi.advanceTimersByTimeAsync(120 * MIN)
    expect(r.events).toHaveLength(0)
  })

  describe('resume ledger', () => {
    async function holding(r: Rig): Promise<void> {
      r.slices.set('1:climate-control', { mode: 'heat' })
      r.slices.set('10:contact', { entryOpen: true })
      await r.watcher.refresh()
      await vi.advanceTimersByTimeAsync(46 * MIN)
    }

    it('restores the previous mode when all contacts close', async () => {
      const r = rig()
      await holding(r)
      r.watcher.onState(1, 'climate-control', { mode: 'off' })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.ledger.get(1)).toEqual({ mode: 'heat' })
      expect(r.modeCalls).toEqual([])
      r.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.modeCalls).toEqual([{ id: 1, mode: 'heat' }])
      expect(r.ledger.get(1)).toBeNull()
    })

    it('does not restore after a manual mode change', async () => {
      const r = rig()
      await holding(r)
      r.watcher.onState(1, 'climate-control', { mode: 'off' })
      r.watcher.onState(1, 'climate-control', { mode: 'cool' })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.ledger.get(1)).toBeNull()
      r.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.modeCalls).toEqual([])
    })

    it('an off without an active window hold never restores', async () => {
      const r = rig()
      r.slices.set('1:climate-control', { mode: 'heat' })
      r.slices.set('10:contact', { entryOpen: false })
      await r.watcher.refresh()
      r.watcher.onState(1, 'climate-control', { mode: 'off' })
      r.watcher.onState(10, 'contact', { entryOpen: true })
      r.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.ledger.get(1) ?? null).toBeNull()
      expect(r.modeCalls).toEqual([])
    })

    it('the ledger survives a restart (store round-trip)', async () => {
      const first = rig()
      await holding(first)
      first.watcher.onState(1, 'climate-control', { mode: 'off' })
      await vi.advanceTimersByTimeAsync(0)
      const stored = first.ledger.get(1) ?? undefined
      expect(stored).toBeDefined()
      first.watcher.stop()

      const second = rig({ entry: stored })
      second.slices.set('1:climate-control', { mode: 'off' })
      second.slices.set('10:contact', { entryOpen: true })
      await second.watcher.refresh()
      expect(second.modeCalls).toEqual([])
      second.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(second.modeCalls).toEqual([{ id: 1, mode: 'heat' }])
    })

    it('a failed resume is logged once and kept, then retried on the next close', async () => {
      const r = rig()
      await holding(r)
      r.watcher.onState(1, 'climate-control', { mode: 'off' })
      r.setModeFails = true
      r.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      r.watcher.onState(10, 'contact', { entryOpen: true })
      r.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      const failures = r.log.warns.filter((w) => w.msg.includes('cannot resume'))
      expect(failures).toHaveLength(1)
      expect(failures[0]?.tags).toEqual({ deviceId: 1 })
      expect(r.ledger.get(1)).not.toBeNull()
      r.setModeFails = false
      r.watcher.onState(10, 'contact', { entryOpen: true })
      r.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.modeCalls).toEqual([{ id: 1, mode: 'heat' }])
      expect(r.ledger.get(1)).toBeNull()
    })

    it('an off during an open window before the alert fired never restores', async () => {
      const r = rig()
      r.slices.set('1:climate-control', { mode: 'heat' })
      r.slices.set('10:contact', { entryOpen: true })
      await r.watcher.refresh()
      await vi.advanceTimersByTimeAsync(10 * MIN)
      r.watcher.onState(1, 'climate-control', { mode: 'off' })
      r.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.ledger.get(1) ?? null).toBeNull()
      expect(r.modeCalls).toEqual([])
    })

    it('an entry whose climate has no linked contacts any more is dropped and logged', async () => {
      const r = rig()
      await holding(r)
      r.watcher.onState(1, 'climate-control', { mode: 'off' })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.ledger.get(1)).toEqual({ mode: 'heat' })
      r.slices.set('1:climate-control', { mode: 'off' })
      r.links = { contactIds: [], minutes: 45 }
      await r.watcher.refresh()
      await vi.advanceTimersByTimeAsync(0)
      expect(r.ledger.get(1)).toBeNull()
      expect(r.modeCalls).toEqual([])
      expect(r.log.infos.filter((l) => l.msg.includes('no linked contacts'))).toEqual([
        { msg: expect.any(String), tags: { deviceId: 1 } },
      ])
    })

    it('the bus echo of the restored mode while setMode is in flight drops and re-arms nothing', async () => {
      const r = rig()
      await holding(r)
      r.watcher.onState(1, 'climate-control', { mode: 'off' })
      let release: () => void = () => undefined
      r.setModeGate = new Promise<void>((resolve) => {
        release = resolve
      })
      r.setModeFails = true
      r.watcher.onState(10, 'contact', { entryOpen: false })
      await vi.advanceTimersByTimeAsync(0)
      // The device answers with the restored mode before the call returns.
      r.watcher.onState(1, 'climate-control', { mode: 'heat' })
      await vi.advanceTimersByTimeAsync(0)
      expect(r.ledger.get(1)).toEqual({ mode: 'heat' })
      release()
      await vi.advanceTimersByTimeAsync(0)
      // The call failed after the echo: the entry is still there for the next refresh.
      expect(r.ledger.get(1)).toEqual({ mode: 'heat' })
      expect(r.log.warns.filter((w) => w.msg.includes('cannot resume'))).toHaveLength(1)
    })

    it('an unknown contact does not resume', async () => {
      const r = rig()
      await holding(r)
      r.watcher.onState(1, 'climate-control', { mode: 'off' })
      r.watcher.onState(10, 'contact', {})
      await vi.advanceTimersByTimeAsync(0)
      expect(r.modeCalls).toEqual([])
    })
  })
})
