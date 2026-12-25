/**
 * The mirror must not re-read a thousand rows because one device changed.
 *
 * The census this pins, live hub 2026-08-27, 120-second boot window:
 *
 *     DeviceRowStore.list < DeviceRowStore.listFleet < listAll
 *     calls 4 904      rows 4 987 368      perMin 2 451     (= 1 017.0 rows/call)
 *
 * Every assertion is on WHAT THE MIRROR ASKED THE FLEET FOR, never on the
 * state it ended up in. A full-fleet read and a one-id read leave the mirror
 * holding the same values, so asserting on the values passes either way —
 * which is exactly how a 4 904-call storm survived a single-flight gate and a
 * green suite.
 *
 * Disarm checks, for the record:
 *  - make `classifyDeviceEvent` always return `{kind:'fleet'}` → the first two
 *    tests fail with `null` (the whole fleet) where an id set is required.
 *  - drop the `MIRROR_IRRELEVANT_META_FIELDS` branch → the `name` test fails
 *    with one read where zero are correct.
 *  - drop the "asked for and did not come back ⇒ delete" branch → the removal
 *    test fails, still reporting the dead device's parent.
 */

import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { MAX_CONFIRMED_ABSENT } from '../confirmed-absence.js'
import { classifyDeviceEvent, DeviceMetaMirror } from '../device-meta-mirror.js'

interface FleetRow {
  readonly id: number
  readonly type: string
  readonly location: string | null
  readonly parentDeviceId: number | null
}

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

const NO_LIVE_DEVICES = {
  parentDeviceId: (): number | null => null,
  type: (): string | null => null,
  location: (): string | null => null,
}

/** A fleet of `size` devices, every one a child of device 1. */
function fleetOf(size: number): FleetRow[] {
  const out: FleetRow[] = [{ id: 1, type: 'container', location: 'hall', parentDeviceId: null }]
  for (let id = 2; id <= size; id++) {
    out.push({ id, type: 'camera', location: 'hall', parentDeviceId: 1 })
  }
  return out
}

function makeMirror(rows: FleetRow[]): {
  mirror: DeviceMetaMirror
  asked: Array<readonly number[] | null>
  setFleet: (next: FleetRow[]) => void
} {
  let fleet = rows
  const asked: Array<readonly number[] | null> = []
  const mirror = new DeviceMetaMirror(
    async (deviceIds) => {
      asked.push(deviceIds === null ? null : [...deviceIds])
      if (deviceIds === null) return fleet
      const wanted = new Set(deviceIds)
      return fleet.filter((r) => wanted.has(r.id))
    },
    NO_LIVE_DEVICES,
    makeLogger(),
  )
  return {
    mirror,
    asked,
    setFleet: (next: FleetRow[]) => {
      fleet = next
    },
  }
}

describe('DeviceMetaMirror — ownership (planning#946)', () => {
  function ownedMirror(rows: readonly Record<string, unknown>[], grantees: Map<number, string[]>) {
    const read = vi.fn<(id: number) => Promise<readonly string[]>>(async (id) => [
      ...(grantees.get(id) ?? []),
    ])
    const mirror = new DeviceMetaMirror(async () => rows, NO_LIVE_DEVICES, makeLogger(), read)
    return { mirror, read }
  }

  it('mirrors the owner and the grantees of an owned device, and only reads those', async () => {
    const h = ownedMirror(
      [
        { id: 7, type: 'camera', location: null, parentDeviceId: null, ownerUserId: 'owner' },
        { id: 9, type: 'camera', location: null, parentDeviceId: null },
      ],
      new Map([[7, ['grantee']]]),
    )
    await h.mirror.refreshAll()
    expect(h.mirror.ownerOf(7)).toBe('owner')
    expect(h.mirror.granteesOf(7)).toEqual(['grantee'])
    expect(h.mirror.ownerOf(9)).toBeNull()
    expect(h.mirror.granteesOf(9)).toEqual([])
    expect(h.read.mock.calls.map(([id]) => id)).toEqual([7])
  })

  it('a device the mirror has not warmed is UNKNOWN (undefined), never unowned', async () => {
    const h = ownedMirror(
      [{ id: 9, type: 'camera', location: null, parentDeviceId: null }],
      new Map(),
    )
    expect(h.mirror.ownerOf(9)).toBeUndefined()
    await h.mirror.refreshAll()
    expect(h.mirror.ownerOf(9)).toBeNull()
    expect(h.mirror.ownerOf(404)).toBeUndefined()
  })

  it('a share event re-reads the grantees at once: a revoked grantee is gone', async () => {
    const grantees = new Map<number, string[]>([[7, ['grantee']]])
    const h = ownedMirror(
      [{ id: 7, type: 'camera', location: null, parentDeviceId: null, ownerUserId: 'owner' }],
      grantees,
    )
    await h.mirror.refreshAll()
    expect(h.mirror.granteesOf(7)).toEqual(['grantee'])
    grantees.set(7, [])
    h.mirror.onDeviceEvent({ deviceId: 7, field: 'sharing' })
    await vi.waitFor(() => expect(h.mirror.granteesOf(7)).toEqual([]))
  })

  it('a failed grantee read keeps the previous answer (D49)', async () => {
    let fail = false
    const mirror = new DeviceMetaMirror(
      async () => [
        { id: 7, type: 'camera', location: null, parentDeviceId: null, ownerUserId: 'o' },
      ],
      NO_LIVE_DEVICES,
      makeLogger(),
      async () => {
        if (fail) throw new Error('boom')
        return ['grantee']
      },
    )
    await mirror.refreshAll()
    fail = true
    await mirror.refreshAll()
    expect(mirror.granteesOf(7)).toEqual(['grantee'])
  })
})

describe('DeviceMetaMirror — the read is as narrow as the event', () => {
  it('one device event asks for ONE device, not the fleet', async () => {
    const h = makeMirror(fleetOf(1017))
    await h.mirror.refreshAll()
    h.asked.length = 0

    h.mirror.onDeviceEvent({ deviceId: 102, name: 'Front door', parentDeviceId: 1 })
    await vi.waitFor(() => expect(h.asked).toHaveLength(1))

    expect(h.asked[0], 'a device event must never widen to the whole fleet').toEqual([102])
  })

  it('a burst of device events collapses into ONE read of the union', async () => {
    // Hold the first read open so the burst has something to collapse into.
    let release = (): void => {}
    const gateOpen = new Promise<void>((resolve) => {
      release = resolve
    })
    const asked: Array<readonly number[] | null> = []
    let first = true
    const mirror = new DeviceMetaMirror(
      async (deviceIds) => {
        asked.push(deviceIds === null ? null : [...deviceIds])
        if (first) {
          first = false
          await gateOpen
        }
        return []
      },
      NO_LIVE_DEVICES,
      makeLogger(),
    )
    mirror.onDeviceEvent({ deviceId: 10 })
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    mirror.onDeviceEvent({ deviceId: 11 })
    mirror.onDeviceEvent({ deviceId: 12 })
    mirror.onDeviceEvent({ deviceId: 11 })
    expect(asked, 'the burst must not start reads of its own').toHaveLength(1)

    release()
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    expect([...(asked[1] ?? [])].sort((a, b) => Number(a) - Number(b))).toEqual([11, 12])
  })

  it('an event naming a field the mirror does not hold reads NOTHING', async () => {
    const h = makeMirror(fleetOf(1017))
    await h.mirror.refreshAll()
    h.asked.length = 0

    for (const field of ['name', 'role', 'display', 'metadata', 'integrationId', 'disabled']) {
      h.mirror.onDeviceEvent({ deviceId: 102, field, value: 'whatever' })
    }
    await Promise.resolve()
    await Promise.resolve()

    expect(h.asked, 'a rename cannot change parent/type/location — it must cost nothing').toEqual(
      [],
    )
  })

  it('an event naming a field the mirror DOES hold reads that one device', async () => {
    const h = makeMirror(fleetOf(1017))
    await h.mirror.refreshAll()
    h.asked.length = 0

    h.mirror.onDeviceEvent({ deviceId: 102, field: 'location', value: 'Garage' })
    await vi.waitFor(() => expect(h.asked).toHaveLength(1))

    expect(h.asked[0]).toEqual([102])
  })

  it('an unrecognised field still reads that one device — the list is a DENYLIST', async () => {
    const h = makeMirror(fleetOf(1017))
    await h.mirror.refreshAll()
    h.asked.length = 0

    h.mirror.onDeviceEvent({ deviceId: 102, field: 'someFieldAddedNextYear', value: 1 })
    await vi.waitFor(() => expect(h.asked).toHaveLength(1))

    expect(h.asked[0], 'a field nobody classified must cost a row, never correctness').toEqual([
      102,
    ])
  })

  it('only the warm reads the whole fleet', async () => {
    const h = makeMirror(fleetOf(1017))

    await h.mirror.refreshAll()

    expect(h.asked).toEqual([null])
    expect(h.mirror.list()).toHaveLength(1017)
  })
})

describe('DeviceMetaMirror — a scoped refresh keeps what a full rebuild guaranteed', () => {
  it('an id asked for that does NOT come back is removed from the mirror', async () => {
    const h = makeMirror(fleetOf(5))
    await h.mirror.refreshAll()
    expect(h.mirror.parentOf(4)).toBe(1)
    expect(h.mirror.typeOf(4)).toBe('camera')

    h.setFleet(fleetOf(5).filter((r) => r.id !== 4))
    h.mirror.onDeviceEvent({ deviceId: 4, providerId: 'addon-a', parentDeviceId: 1 })
    await vi.waitFor(() => expect(h.mirror.typeOf(4)).toBeNull())

    expect(h.mirror.parentOf(4), 'a removed device must not keep inheriting a grant').toBeNull()
    expect(h.mirror.list().map((d) => d.id)).not.toContain(4)
    expect(h.mirror.typeOf(3), 'the rest of the fleet is untouched').toBe('camera')
  })

  it('a scoped refresh never touches a device it was not asked about', async () => {
    const h = makeMirror(fleetOf(5))
    await h.mirror.refreshAll()

    h.setFleet([{ id: 3, type: 'doorbell', location: 'Porta', parentDeviceId: 2 }])
    h.mirror.onDeviceEvent({ deviceId: 3, field: 'type', value: 'doorbell' })
    await vi.waitFor(() => expect(h.mirror.typeOf(3)).toBe('doorbell'))

    expect(h.mirror.parentOf(3)).toBe(2)
    expect(h.mirror.typeOf(5), 'device 5 was not in the answer and was not asked about').toBe(
      'camera',
    )
    expect(h.mirror.list()).toHaveLength(5)
  })

  it('a read that THROWS changes nothing (D49)', async () => {
    const asked: Array<readonly number[] | null> = []
    let fail = false
    const mirror = new DeviceMetaMirror(
      async (deviceIds) => {
        asked.push(deviceIds === null ? null : [...deviceIds])
        if (fail) throw new Error('listAll timed out')
        return fleetOf(5)
      },
      NO_LIVE_DEVICES,
      makeLogger(),
    )
    await mirror.refreshAll()
    expect(mirror.parentOf(4)).toBe(1)

    fail = true
    mirror.onDeviceEvent({ deviceId: 4 })
    await vi.waitFor(() => expect(asked).toHaveLength(2))

    expect(mirror.parentOf(4), 'a failed read must never look like a removal').toBe(1)
    expect(mirror.typeOf(4)).toBe('camera')
  })

  it('the ancestor chain is bounded even when the persisted parentage cycles', async () => {
    const asked: Array<readonly number[] | null> = []
    const mirror = new DeviceMetaMirror(
      async (deviceIds) => {
        asked.push(deviceIds === null ? null : [...deviceIds])
        return [
          { id: 1, type: 'container', location: null, parentDeviceId: 2 },
          { id: 2, type: 'container', location: null, parentDeviceId: 1 },
        ]
      },
      NO_LIVE_DEVICES,
      makeLogger(),
    )
    await mirror.refreshAll()

    expect(mirror.ancestorsOf(1).length).toBeLessThanOrEqual(8)
  })
})

describe('classifyDeviceEvent', () => {
  it('an unreadable payload widens to the fleet — never a silent skip', () => {
    expect(classifyDeviceEvent(undefined)).toEqual({ kind: 'fleet' })
    expect(classifyDeviceEvent('nope')).toEqual({ kind: 'fleet' })
    expect(classifyDeviceEvent({ providerId: 'x' })).toEqual({ kind: 'fleet' })
    expect(classifyDeviceEvent({ deviceId: Number.NaN })).toEqual({ kind: 'fleet' })
  })

  it('a mirrored-field payload names its one device', () => {
    expect(classifyDeviceEvent({ deviceId: 7, field: 'location', value: null })).toEqual({
      kind: 'device',
      deviceId: 7,
    })
  })

  it('an irrelevant field is refused BEFORE the deviceId is even read', () => {
    // The order matters: a `name` change on an unreadable payload must still be
    // free, not a fleet read.
    expect(classifyDeviceEvent({ field: 'name' })).toEqual({ kind: 'none' })
  })
})

describe('DeviceMetaMirror — unknown ownership recovers (planning#946)', () => {
  const ROW = { id: 7, type: 'camera', location: null, parentDeviceId: null, ownerUserId: 'owner' }
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

  function recovering(read: (ids: readonly number[] | null) => Promise<unknown>) {
    const scheduled: Array<() => void> = []
    const logger = makeLogger()
    let clock = 0
    const mirror = new DeviceMetaMirror(read, NO_LIVE_DEVICES, logger, async () => [], {
      retryDelaysMs: [10, 20],
      schedule: (fn) => scheduled.push(fn),
      now: () => clock,
      probeIntervalMs: 1_000,
    })
    return {
      mirror,
      scheduled,
      logger,
      tick: (ms: number) => {
        clock += ms
      },
    }
  }

  it('a failed warm is warned and retried until it succeeds: the device becomes known again', async () => {
    let healthy = false
    const read = vi.fn(async () => {
      if (!healthy) throw new Error('listAll unreachable')
      return [ROW]
    })
    const h = recovering(read)
    await h.mirror.refreshAll()
    expect(h.mirror.ownerOf(7)).toBeUndefined()
    expect(h.logger.warn).toHaveBeenCalledTimes(1)
    expect(h.scheduled.length).toBe(1)
    healthy = true
    h.scheduled.shift()?.()
    await vi.waitFor(() => expect(h.mirror.ownerOf(7)).toBe('owner'))
  })

  it('the retries are bounded: after the last delay it gives up loudly', async () => {
    const read = vi.fn(async () => {
      throw new Error('down')
    })
    const h = recovering(read)
    await h.mirror.refreshAll()
    for (let i = 0; i < 2; i++) {
      h.scheduled.shift()?.()
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(i + 2))
    }
    await vi.waitFor(() => expect(h.logger.error).toHaveBeenCalledTimes(1))
    expect(h.scheduled.length).toBe(0)
  })

  it('an unknown id on a request asks for that one device once, then it is visible', async () => {
    const read = vi.fn(async (ids: readonly number[] | null) =>
      ids !== null && ids.includes(7) ? [ROW] : [],
    )
    const h = recovering(read)
    expect(h.mirror.ownerOf(7)).toBeUndefined()
    expect(h.mirror.ownerOf(7)).toBeUndefined()
    expect(h.mirror.ownerOf(7)).toBeUndefined()
    await vi.waitFor(() => expect(h.mirror.ownerOf(7)).toBe('owner'))
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith([7])
  })

  it('a device that does not exist is asked for once per window, not once per request', async () => {
    const read = vi.fn(async () => [])
    const h = recovering(read)
    for (let i = 0; i < 5; i++) h.mirror.ownerOf(404)
    await settle()
    expect(read).toHaveBeenCalledTimes(1)
    h.tick(500)
    h.mirror.ownerOf(404)
    await settle()
    expect(read).toHaveBeenCalledTimes(1)
    h.tick(1_000)
    h.mirror.ownerOf(404)
    await settle()
    expect(read).toHaveBeenCalledTimes(2)
  })
})

describe('DeviceMetaMirror — a device is absent only when a read confirmed it (planning#765, D49)', () => {
  const GONE = 404
  const row = (id: number): FleetRow => ({
    id,
    type: 'camera',
    location: null,
    parentDeviceId: null,
  })
  type Reader = (ids: readonly number[] | null) => Promise<readonly FleetRow[]>

  function store(ids: readonly number[]) {
    let held = ids
    const answer: Reader = async (asked) =>
      held.filter((id) => asked === null || asked.includes(id)).map(row)
    const read = vi.fn<Reader>(answer)
    let clock = 0
    const mirror = new DeviceMetaMirror(read, NO_LIVE_DEVICES, makeLogger(), async () => [], {
      retryDelaysMs: [],
      now: () => clock,
      probeIntervalMs: 1_000,
    })
    return {
      mirror,
      read,
      holds: (next: readonly number[]) => {
        held = next
      },
      /** One request that names the device: what has it fetched. */
      ask: async (id: number) => {
        clock += 1_000
        mirror.ownerOf(id)
        await new Promise((resolve) => setTimeout(resolve, 5))
      },
    }
  }

  it('after the fleet was read, a device a scoped read does not hold', async () => {
    const h = store([1, 2])
    await h.mirror.refreshAll()
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(true)
    expect(h.mirror.isConfirmedAbsent(1)).toBe(false)
  })

  it('never before a fleet read succeeded', async () => {
    const h = store([1, 2])
    await h.ask(1)
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
    h.read.mockRejectedValueOnce(new Error('down'))
    await h.mirror.refreshAll()
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
  })

  it('never from a read that failed', async () => {
    const h = store([1])
    await h.mirror.refreshAll()
    h.read.mockRejectedValue(new Error('down'))
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
  })

  it('never from a store that answers nothing at all, known devices included', async () => {
    const h = store([1])
    await h.mirror.refreshAll()
    h.holds([])
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
    // An empty fleet says nothing about any device, and takes back what was confirmed.
    h.holds([1])
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(true)
    h.holds([])
    await h.mirror.refreshAll()
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
  })

  it('also when known devices were removed and their events were lost', async () => {
    const h = store([1, 2, 3])
    await h.mirror.refreshAll()
    h.holds([3])
    for (let i = 0; i < 3; i += 1) await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(true)
    // They are read again once the store has proved that it answers, and are gone as well.
    await vi.waitFor(() => expect(h.mirror.list().map(({ id }) => id)).toEqual([3]))
    expect(h.mirror.isConfirmedAbsent(1)).toBe(true)
  })

  it('a store that stops answering takes no known device out of the mirror', async () => {
    const h = store([1, 2, 3])
    await h.mirror.refreshAll()
    h.holds([])
    for (let i = 0; i < 8; i += 1) await h.ask(GONE)
    expect(h.mirror.list().map(({ id }) => id)).toEqual([1, 2, 3])
    h.holds([1, 2, 3])
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(h.mirror.list().map(({ id }) => id)).toEqual([1, 2, 3])
  })

  it('until its row comes back, in a scoped read or a fleet read', async () => {
    const h = store([1])
    await h.mirror.refreshAll()
    await h.ask(GONE)
    h.holds([1, GONE])
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
    h.holds([1])
    h.mirror.onDeviceEvent({ deviceId: GONE })
    await vi.waitFor(() => expect(h.mirror.isConfirmedAbsent(GONE)).toBe(true))
    h.holds([1, GONE])
    await h.mirror.refreshAll()
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
  })

  it.each<[string, unknown]>([
    ['names it', { deviceId: GONE }],
    ['names it with a field the mirror does not hold', { deviceId: GONE, field: 'name' }],
    ['cannot be read', null],
  ])('until an event %s, at once', async (_what, data) => {
    const h = store([1])
    await h.mirror.refreshAll()
    await h.ask(GONE)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(true)
    h.read.mockRejectedValue(new Error('down'))
    h.mirror.onDeviceEvent(data)
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
  })

  it.each([
    ['named it', { deviceId: GONE }],
    ['could not be read', null],
  ])('never from a read that was already running when an event %s', async (_, event) => {
    const h = store([1])
    await h.mirror.refreshAll()
    let release = (): void => {}
    const slow: Reader = async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return [row(1)]
    }
    h.read.mockImplementationOnce(slow)
    h.mirror.onDeviceEvent({ deviceId: GONE })
    h.read.mockRejectedValue(new Error('down')) // the read the second event asks for
    h.mirror.onDeviceEvent(event)
    release()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(h.mirror.isConfirmedAbsent(GONE)).toBe(false)
  })

  it('a bounded number of them: the oldest is forgotten first', async () => {
    const h = store([1])
    await h.mirror.refreshAll()
    const first = 10_000
    for (let i = 0; i <= MAX_CONFIRMED_ABSENT; i += 1)
      h.mirror.onDeviceEvent({ deviceId: first + i })
    const last = first + MAX_CONFIRMED_ABSENT
    await vi.waitFor(() => expect(h.mirror.isConfirmedAbsent(last)).toBe(true))
    expect(h.mirror.isConfirmedAbsent(first)).toBe(false)
    expect(h.mirror.isConfirmedAbsent(first + 1)).toBe(true)
  })
})
