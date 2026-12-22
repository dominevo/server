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
  const open = (extra: { maxRows?: number; trimEvery?: number } = {}): ParkedRegistryEventStore =>
    new ParkedRegistryEventStore({
      logger: recorder.logger,
      ledger: wireParkedRegistryEventLedger({ records: world.records }),
      ...extra,
    })
  const held = (): number => kindRows(world, 'parked-registry-events').length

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

  it('a window that predates the first row is not complete; one after it is; a cut read is not', async () => {
    const store = open()
    expect((await store.window({ deviceId: 3, from: T0, to: T0 + 10, limit: 5 })).complete).toBe(
      false,
    )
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
    expect((await store.window({ deviceId: 3, from: T0, to: T0 + 5000, limit: 5 })).complete).toBe(
      false,
    )
    expect(
      (await store.window({ deviceId: 3, from: T0 + 1000, to: T0 + 5000, limit: 5 })).complete,
    ).toBe(true)
    expect(
      (await store.window({ deviceId: 3, from: T0 + 1000, to: T0 + 5000, limit: 3 })).complete,
    ).toBe(false)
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
