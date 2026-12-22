/**
 * The parked-registry event ledger (D1210): what a read a week later can trust.
 *
 *  - a row keeps every column the registry decided on;
 *  - an append never throws, and a repeat of a re-arming kind is written once a minute;
 *  - the table is bounded by row count, oldest first;
 *  - a window that begins before the ledger's first row is NOT complete (not recorded);
 *  - a deleted camera's rows leave with it.
 */
import { PARKED_REGISTRY_EVENT_COALESCE_MS } from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type FakeRecords, kindRows, makeAnalyticsRecords } from '../../__tests__/fake-records.js'
import { makeLogRecorder } from '../../__tests__/test-helpers.js'
import { buildParkedRegistryEvent } from '../../pipeline/stationary/registry-event-recorder.js'
import { wireParkedRegistryEventLedger } from '../event-ledger-wiring.js'
import { ParkedRegistryEventStore } from '../parked-registry-event-store.js'

const T0 = 1_800_000_000_000

describe('ParkedRegistryEventStore', () => {
  let world: FakeRecords
  let recorder: ReturnType<typeof makeLogRecorder>
  const open = (
    extra: { maxRows?: number; trimEvery?: number; maxInFlight?: number; now?: () => number } = {},
  ): ParkedRegistryEventStore =>
    new ParkedRegistryEventStore({
      logger: recorder.logger,
      ledger: wireParkedRegistryEventLedger({ records: world.records }),
      ...extra,
    })
  const held = (): number =>
    kindRows(world, 'parked-registry-events').filter((r) => r.data['deviceId'] !== 0).length

  beforeEach(async () => {
    world = await makeAnalyticsRecords()
    recorder = makeLogRecorder()
  })

  it('keeps every column the registry decided on', async () => {
    const store = open()
    await store.append(
      buildParkedRegistryEvent({
        kind: 'retired',
        at: T0,
        deviceId: 102,
        entryId: 'e1',
        className: 'vehicle',
        cause: 'sustained-absence',
        reason: 'departed',
        absentReads: 7,
        strikeAgeMs: 3156,
        parkedForMs: 600_000,
        detail: { source: 'wake' },
      }),
    )

    const { events } = await store.window({ deviceId: 102, from: T0 - 1, to: T0 + 1, limit: 10 })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      kind: 'retired',
      deviceId: 102,
      entryId: 'e1',
      className: 'vehicle',
      cause: 'sustained-absence',
      reason: 'departed',
      absentReads: 7,
      strikeAgeMs: 3156,
      parkedForMs: 600_000,
      armedBy: null,
      look: null,
      detail: { source: 'wake' },
    })
  })

  it('writes a re-arming strike and a confirmation look once per entry per minute, never a retirement fewer times', async () => {
    const store = open()
    const armed = (at: number) =>
      buildParkedRegistryEvent({
        kind: 'strike-armed',
        at,
        deviceId: 5,
        entryId: 'e1',
        armedBy: 'departing-read',
      })
    const retired = (at: number) =>
      buildParkedRegistryEvent({
        kind: 'retired',
        at,
        deviceId: 5,
        entryId: 'e1',
        cause: 'sustained-absence',
      })

    expect(await store.append(armed(T0))).toBe(true)
    expect(await store.append(armed(T0 + 1000))).toBe(false)
    expect(await store.append(armed(T0 + PARKED_REGISTRY_EVENT_COALESCE_MS))).toBe(true)
    expect(await store.append(retired(T0 + 1000))).toBe(true)
    expect(await store.append(retired(T0 + 1001))).toBe(true)
    // Another entry on the same camera is its own key.
    expect(
      await store.append(
        buildParkedRegistryEvent({
          kind: 'strike-armed',
          at: T0 + 2000,
          deviceId: 5,
          entryId: 'e2',
        }),
      ),
    ).toBe(true)
    expect(held()).toBe(5)
  })

  it('an append that fails is logged with the device tag and never thrown', async () => {
    const ledger = wireParkedRegistryEventLedger({ records: world.records })
    vi.spyOn(ledger, 'insert').mockRejectedValue(new Error('disk full'))
    const store = new ParkedRegistryEventStore({ logger: recorder.logger, ledger })

    await expect(
      store.append(buildParkedRegistryEvent({ kind: 'retired', at: T0, deviceId: 8 })),
    ).resolves.toBe(false)
    const warn = recorder.entries.find((e) => e.level === 'warn')
    expect(warn?.extras?.tags).toEqual({ deviceId: 8 })
  })

  it('is bounded by row count, oldest evicted first', async () => {
    const store = open({ maxRows: 5, trimEvery: 1 })
    for (let i = 0; i < 9; i++) {
      await store.append(
        buildParkedRegistryEvent({ kind: 'retired', at: T0 + i, deviceId: 3, entryId: `e${i}` }),
      )
    }
    expect(held()).toBeLessThanOrEqual(5)
    const { events } = await store.window({ deviceId: 3, from: 0, to: T0 + 100, limit: 20 })
    expect(events.at(-1)?.entryId).toBe('e8')
    expect(events.some((e) => e.entryId === 'e0')).toBe(false)
  })

  it('a window is complete only when a boot marker precedes it; a cut read is not complete', async () => {
    const empty = open()
    const noMarker = await empty.window({ deviceId: 3, from: T0, to: T0 + 10, limit: 5 })
    expect(noMarker.complete).toBe(false)
    expect(noMarker.incompleteReasons.join(' ')).toContain('no start marker')

    const store = open({ now: () => T0 + 500 })
    await store.markOpen()
    for (let i = 0; i < 3; i++) {
      await store.append(
        buildParkedRegistryEvent({
          kind: 'retired',
          at: T0 + 1000 + i,
          deviceId: 3,
          entryId: `e${i}`,
        }),
      )
    }
    const before = await store.window({ deviceId: 3, from: T0, to: T0 + 5000, limit: 5 })
    expect(before.complete).toBe(false)
    expect(before.incompleteReasons.join(' ')).toContain('began at')
    expect(
      (await store.window({ deviceId: 3, from: T0 + 1000, to: T0 + 5000, limit: 5 })).complete,
    ).toBe(true)
    const cut = await store.window({ deviceId: 3, from: T0 + 1000, to: T0 + 5000, limit: 3 })
    expect(cut.complete).toBe(false)
    expect(cut.incompleteReasons.join(' ')).toContain('read cap')
  })

  it('a restart inside the window is a hole, and a marker row is never returned as an event', async () => {
    let clock = T0
    const store = open({ now: () => clock })
    await store.markOpen()
    clock = T0 + 60_000
    await store.markOpen()
    const spanning = await store.window({ deviceId: 3, from: T0 + 10, to: T0 + 120_000, limit: 50 })
    expect(spanning.complete).toBe(false)
    expect(spanning.incompleteReasons.join(' ')).toContain('restarted at')
    expect(spanning.events).toEqual([])
    // A window that starts after the restart is whole again.
    expect(
      (await store.window({ deviceId: 3, from: T0 + 60_001, to: T0 + 120_000, limit: 50 }))
        .complete,
    ).toBe(true)
  })

  it('a failed append is remembered durably and makes the windows around it incomplete', async () => {
    const ledger = wireParkedRegistryEventLedger({ records: world.records })
    const store = new ParkedRegistryEventStore({
      logger: recorder.logger,
      ledger,
      now: () => T0 + 5000,
    })
    await store.markOpen()
    const real = ledger.insert.bind(ledger)
    vi.spyOn(ledger, 'insert').mockRejectedValueOnce(new Error('disk full'))
    expect(
      await store.append(buildParkedRegistryEvent({ kind: 'retired', at: T0 + 6000, deviceId: 8 })),
    ).toBe(false)
    // In memory until a write lands.
    const pending = await store.window({ deviceId: 8, from: T0 + 4000, to: T0 + 9000, limit: 9 })
    expect(pending.complete).toBe(false)
    expect(pending.incompleteReasons.join(' ')).toContain('not yet recorded')

    vi.spyOn(ledger, 'insert').mockImplementation(real)
    expect(
      await store.append(buildParkedRegistryEvent({ kind: 'retired', at: T0 + 7000, deviceId: 8 })),
    ).toBe(true)
    // Now it is a row: a fresh store over the same ledger still knows.
    const reopened = new ParkedRegistryEventStore({ logger: recorder.logger, ledger })
    const w = await reopened.window({ deviceId: 8, from: T0 + 4000, to: T0 + 9000, limit: 9 })
    expect(w.complete).toBe(false)
    expect(w.incompleteReasons.join(' ')).toContain('appends failed')
    expect(w.events.map((e) => e.at)).toEqual([T0 + 7000])
  })

  it('a late insert with a past `at` after a trim cannot make a trimmed window look complete', async () => {
    const store = open({ maxRows: 3, trimEvery: 1, now: () => T0 })
    await store.markOpen()
    for (let i = 0; i < 6; i++) {
      await store.append(
        buildParkedRegistryEvent({
          kind: 'retired',
          at: T0 + 1000 * (i + 1),
          deviceId: 3,
          entryId: `e${i}`,
        }),
      )
    }
    // A promotion that carries the time the object became stationary arrives late.
    await store.append(
      buildParkedRegistryEvent({ kind: 'promoted', at: T0 + 100, deviceId: 3, entryId: 'late' }),
    )
    const trimmedAway = await store.window({ deviceId: 3, from: T0 + 50, to: T0 + 9000, limit: 50 })
    expect(trimmedAway.complete).toBe(false)
    expect(trimmedAway.incompleteReasons.join(' ')).toContain('row-count ceiling')
    // Past the newest deleted row the ledger is whole again.
    expect(
      (await store.window({ deviceId: 3, from: T0 + 6000, to: T0 + 9000, limit: 50 })).complete,
    ).toBe(true)
  })

  it('a repeat is coalesced only after the first row landed: a failed insert does not swallow the retry', async () => {
    const ledger = wireParkedRegistryEventLedger({ records: world.records })
    const store = new ParkedRegistryEventStore({ logger: recorder.logger, ledger })
    const armed = (at: number) =>
      buildParkedRegistryEvent({
        kind: 'strike-armed',
        at,
        deviceId: 5,
        entryId: 'e1',
        armedBy: 'departing-read',
      })
    vi.spyOn(ledger, 'insert').mockRejectedValueOnce(new Error('busy'))
    expect(await store.append(armed(T0))).toBe(false)
    expect(await store.append(armed(T0 + 1000))).toBe(true)
    expect(await store.append(armed(T0 + 2000))).toBe(false)
  })

  it('appends beyond the in-flight cap are dropped, logged with the device tag, and count as failed', async () => {
    const ledger = wireParkedRegistryEventLedger({ records: world.records })
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ledger.insert.bind(ledger)
    vi.spyOn(ledger, 'insert').mockImplementation(async (r) => {
      await gate
      return real(r)
    })
    const store = new ParkedRegistryEventStore({
      logger: recorder.logger,
      ledger,
      maxInFlight: 2,
      now: () => T0,
    })
    const draft = (n: number) =>
      buildParkedRegistryEvent({ kind: 'retired', at: T0 + n, deviceId: 6, entryId: `e${n}` })
    const first = [store.append(draft(1)), store.append(draft(2))]
    expect(await store.append(draft(3))).toBe(false)
    const warn = recorder.entries.find((e) => e.level === 'warn')
    expect(warn?.extras?.tags).toEqual({ deviceId: 6 })
    release()
    expect(await Promise.all(first)).toEqual([true, true])
    const w = await store.window({ deviceId: 6, from: T0, to: T0 + 10, limit: 9 })
    expect(w.complete).toBe(false)
    expect(w.incompleteReasons.join(' ')).toContain('appends failed')
  })

  it('a trim deletes exactly the rows over the ceiling even when rows tie on `at`', async () => {
    const store = open({ maxRows: 4, trimEvery: 1 })
    for (let i = 0; i < 8; i++) {
      await store.append(
        buildParkedRegistryEvent({ kind: 'retired', at: T0, deviceId: 3, entryId: `e${i}` }),
      )
    }
    expect(held()).toBe(4)
    const { events } = await store.window({ deviceId: 3, from: 0, to: T0 + 1, limit: 50 })
    expect(events.map((e) => e.entryId)).toHaveLength(4)
  })

  const retiredAt = (at: number, deviceId = 3, entryId = `e${at}`) =>
    buildParkedRegistryEvent({ kind: 'retired', at, deviceId, entryId })
  const markerRows = (kind: string) =>
    kindRows(world, 'parked-registry-events').filter((r) => r.data['kind'] === kind)

  it('a trim whose watermark cannot be written deletes nothing, and names that cause', async () => {
    const ledger = wireParkedRegistryEventLedger({ records: world.records })
    const store = new ParkedRegistryEventStore({
      logger: recorder.logger,
      ledger,
      maxRows: 2,
      trimEvery: 1,
      now: () => T0,
    })
    await store.markOpen()
    vi.spyOn(ledger, 'upsertRow').mockRejectedValue(new Error('disk'))
    for (let i = 1; i <= 5; i++) await store.append(retiredAt(T0 + i * 1000))
    expect(held()).toBe(5)
    expect(recorder.entries.some((e) => e.level === 'warn' && /watermark/.test(e.message))).toBe(
      true,
    )
    const w = await store.window({ deviceId: 3, from: T0, to: T0 + 9000, limit: 50 })
    expect(w.events).toHaveLength(5)
  })

  it('two overlapping trims run one at a time', async () => {
    const ledger = wireParkedRegistryEventLedger({ records: world.records })
    const store = new ParkedRegistryEventStore({
      logger: recorder.logger,
      ledger,
      maxRows: 2,
      trimEvery: 1,
      now: () => T0,
    })
    const realCount = ledger.count.bind(ledger)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    vi.spyOn(ledger, 'count').mockImplementation(async (...args) => {
      calls += 1
      if (calls === 1) await gate
      return realCount(...args)
    })
    const first = store.append(retiredAt(T0 + 1000))
    // The first trim is now waiting on its size read.
    while (calls < 1) await new Promise((resolve) => setTimeout(resolve, 1))
    await store.append(retiredAt(T0 + 2000))
    release()
    await first
    // One trim reads the size twice (markers, total); a second concurrent trim would add two more.
    expect(calls).toBe(2)
  })

  it('a second append of one coalesced key while the first is in flight is a repeat; a failure frees the key', async () => {
    const ledger = wireParkedRegistryEventLedger({ records: world.records })
    const store = new ParkedRegistryEventStore({ logger: recorder.logger, ledger })
    const armed = (at: number) =>
      buildParkedRegistryEvent({
        kind: 'strike-armed',
        at,
        deviceId: 5,
        entryId: 'e1',
        armedBy: 'departing-read',
      })
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ledger.insert.bind(ledger)
    const spy = vi.spyOn(ledger, 'insert').mockImplementationOnce(async (r) => {
      await gate
      return real(r)
    })
    const a = store.append(armed(T0))
    const b = store.append(armed(T0 + 10))
    expect(await b).toBe(false)
    release()
    expect(await a).toBe(true)
    expect(markerRows('strike-armed')).toHaveLength(1)
    spy.mockRestore()
    // A failed in-flight insert releases its key so the retry can land.
    const other = (at: number) =>
      buildParkedRegistryEvent({
        kind: 'strike-armed',
        at,
        deviceId: 5,
        entryId: 'e2',
        armedBy: 'departing-read',
      })
    vi.spyOn(ledger, 'insert').mockRejectedValueOnce(new Error('busy'))
    expect(await store.append(other(T0 + 100_000))).toBe(false)
    expect(await store.append(other(T0 + 100_010))).toBe(true)
  })

  it('two appends that follow a failure write one failure marker', async () => {
    const ledger = wireParkedRegistryEventLedger({ records: world.records })
    const store = new ParkedRegistryEventStore({ logger: recorder.logger, ledger, now: () => T0 })
    const real = ledger.insert.bind(ledger)
    vi.spyOn(ledger, 'insert').mockRejectedValueOnce(new Error('busy'))
    await store.append(retiredAt(T0 + 1))
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(ledger, 'insert').mockImplementation(async (r) => {
      if (r.kind === 'append-failed') await gate
      return real(r)
    })
    const both = Promise.all([store.append(retiredAt(T0 + 2)), store.append(retiredAt(T0 + 3))])
    await new Promise((resolve) => setTimeout(resolve, 20))
    release()
    await both
    expect(markerRows('append-failed')).toHaveLength(1)
  })

  it('more markers than one read holds: the trim watermark is still read, and the cut is named', async () => {
    let clock = T0
    const store = open({ maxRows: 1, trimEvery: 1, now: () => ++clock })
    for (let i = 0; i < 520; i++) await store.markOpen()
    await store.append(retiredAt(T0 + 1, 3, 'a'))
    await store.append(retiredAt(T0 + 2, 3, 'b'))
    const w = await store.window({ deviceId: 3, from: T0, to: T0 + 5000, limit: 50 })
    expect(w.complete).toBe(false)
    const reasons = w.incompleteReasons.join(' ')
    expect(reasons).toContain('marker rows fall after the window start')
    expect(reasons).toContain('row-count ceiling')
  })

  it('removeDevice deletes only that camera and the census counts per camera', async () => {
    const store = open()
    for (const deviceId of [1, 1, 2]) {
      await store.append(
        buildParkedRegistryEvent({
          kind: 'retired',
          at: T0,
          deviceId,
          entryId: `e${deviceId}${held()}`,
        }),
      )
    }
    expect([...(await store.countByDevice())]).toEqual(
      expect.arrayContaining([
        [1, 2],
        [2, 1],
      ]),
    )

    expect(await store.removeDevice(1)).toBe(2)
    expect(held()).toBe(1)
  })
})
