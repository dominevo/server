/**
 * A batch that arrives hours late, over the REAL device history (planning#1317): the phone device
 * hands its trail to the history runtime on a real `history.db`, and the stays are read back from
 * it. Only the hub plumbing around the device is a stand-in. Every coordinate is invented.
 */
import {
  type CapCaller,
  DeviceType,
  type DeviceContext,
  type IDeviceRuntimeState,
  type LocationStatus,
  type NetworkLinkStatus,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness as HistoryHarness,
  makeHarness,
} from '../../device-history/__tests__/support/harness.js'
import { PersonalDevice } from '../devices/personal-device.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { personalDeviceStayRecordKinds } from '../stays/stay-record-kinds.js'
import { StayRecorder } from '../stays/stay-recorder.js'
import { StayStore } from '../stays/stay-store.js'
import { StayService } from '../stays/stay-service.js'
import { type CoordinateRead, STAY_LATITUDE_KEY, STAY_LONGITUDE_KEY } from '../stays/stay-trail.js'

const DEVICE_ID = 42
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const owner: CapCaller = { userId: 'u1', isAdmin: false }

let history: HistoryHarness | null = null
afterEach(async () => {
  personalDeviceRegistry.removeDevice(DEVICE_ID)
  await history?.close()
  history = null
})

const silent = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

/** What device-manager holds of the phone. */
interface PhoneRow {
  readonly ownerUserId: string
  readonly ownerSince?: number
}

async function phoneOver(
  h: HistoryHarness,
  row: () => PhoneRow = () => ({ ownerUserId: 'u1' }),
  restored: Record<string, Record<string, unknown>> = {},
): Promise<PersonalDevice> {
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: DEVICE_ID,
    stableId: 'personal-late',
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.PersonalDevice,
      name: 'Test phone',
      location: null,
      disabled: false,
      addonId: 'provider-personal-devices',
      metadata: {},
    },
    persistedConfig: { installationId: 'inst-1', userId: 'u1', kind: 'phone', model: 'Test' },
    initialRuntimeState: restored,
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: vi.fn(() => []) },
    persistConfig: vi.fn(async () => {}),
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }) => {
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    unregisterNativeCap: vi.fn(),
    api: {
      deviceManager: {
        registerDevice: { mutate: vi.fn(async () => ({})) },
        setMetadata: { mutate: vi.fn(async () => {}) },
        getDevice: { query: async () => row() },
      },
      deviceHistory: {
        recordCapSamples: {
          mutate: (input: Parameters<typeof backfill>[1]) => backfill(h, input),
        },
      },
    },
    logger: silent,
  } as unknown as DeviceContext
  const device = new PersonalDevice(ctx)
  await device.onActivate()
  return device
}

function backfill(
  h: HistoryHarness,
  input: {
    readonly deviceId: number
    readonly capName: string
    readonly samples: readonly { readonly at: number; readonly slice: Record<string, unknown> }[]
  },
) {
  return h.runtime.capture.backfill(input.deviceId, input.capName, input.samples, h.now())
}

async function readCoordinate(
  h: HistoryHarness,
  key: string,
  from: number,
  to: number,
): Promise<CoordinateRead> {
  const answer = await h.runtime.query.query({
    key,
    subject: { kind: 'device', deviceId: DEVICE_ID },
    from,
    to,
    resolution: 'raw',
    maxPoints: 5000,
  })
  const series = answer.series[0]
  return {
    held: series?.before?.value ?? null,
    heldAtMs: series?.before?.t ?? null,
    points: (series?.points ?? []).flatMap((p) =>
      p.last === null ? [] : [{ atMs: p.t, value: p.last }],
    ),
    truncated: answer.truncated,
  }
}

describe('a trail delivered hours late', () => {
  it('keeps every fix and every stay at its own time, moves the live position to the newest, and adds nothing the second time', async () => {
    const h = await makeHarness({ devices: { [DEVICE_ID]: DeviceType.PersonalDevice } })
    history = h
    const device = await phoneOver(h)
    const now = h.now()
    // Six hours out of reach: 30 minutes at A, a drive, an hour at B, then a fresh fix at C.
    const at = {
      a: now - 6 * HOUR,
      road: now - 6 * HOUR + 30 * MINUTE,
      b: now - 5 * HOUR,
      road2: now - 4 * HOUR,
      c: now - 1 * MINUTE,
    }
    const locations = [
      { latitude: 10.0, longitude: 20.0, fixAt: at.a },
      { latitude: 10.05, longitude: 20.05, fixAt: at.road },
      { latitude: 10.052, longitude: 20.05, fixAt: at.road + MINUTE },
      { latitude: 10.1, longitude: 20.1, fixAt: at.b },
      { latitude: 10.15, longitude: 20.15, fixAt: at.road2 },
      { latitude: 10.152, longitude: 20.15, fixAt: at.road2 + MINUTE },
      { latitude: 10.2, longitude: 20.2, fixAt: at.c },
    ]
    const report = { deviceId: DEVICE_ID, installationId: 'inst-1', at: now, locations }
    expect((await device.applyReport(report, now)).trail).toBe('recorded')
    await h.settle()

    const latitudes = async () =>
      (await readCoordinate(h, STAY_LATITUDE_KEY, now - 7 * HOUR, now)).points
    const longitudes = async () =>
      (await readCoordinate(h, STAY_LONGITUDE_KEY, now - 7 * HOUR, now)).points
    const wanted = locations.map((l) => ({ atMs: l.fixAt, value: l.latitude }))
    expect(await latitudes()).toEqual(wanted)
    expect(device.runtimeState.getCapState<LocationStatus>('location')).toMatchObject({
      latitude: 10.2,
      fixAt: at.c,
    })

    const stays = new StayService({
      logger: silent as unknown as ConstructorParameters<typeof StayService>[0]['logger'],
      now: () => h.now(),
      ownerOf: async () => 'u1',
      ownerSinceOf: async () => null,
      readCoordinate: (_id, key, from, to) => readCoordinate(h, key, from, to),
      saved: { first: async () => null, last: async () => null, overlapping: async () => [] },
      places: async () => [],
      reverse: async () => ({ state: 'none' }),
    })
    const window = { deviceId: DEVICE_ID, sinceMs: now - 7 * HOUR, untilMs: now, locale: 'en' }
    const first = (await stays.listStays({ ...window, caller: owner })).stays
    expect(first.slice(0, 2).map((s) => [s.startMs, s.endMs])).toEqual([
      [at.a, at.road],
      [at.road + MINUTE, at.b],
    ])
    expect(first.map((s) => s.startMs)).toContain(at.b)

    const longitudesBefore = await longitudes()
    h.advance(11_000)
    const again = await device.applyReport({ ...report, at: h.now() }, h.now())
    expect(again.trail).not.toBe('not-recorded')
    await h.settle()
    expect(await latitudes()).toEqual(wanted)
    expect(await longitudes()).toEqual(longitudesBefore)
    expect((await stays.listStays({ ...window, caller: owner })).stays).toEqual(first)
  })

  it('saves the stays of a late batch from the history itself, once it has written the trail', async () => {
    const h = await makeHarness({ devices: { [DEVICE_ID]: DeviceType.PersonalDevice } })
    history = h
    const device = await phoneOver(h)
    const now = h.now()
    const a = now - 6 * HOUR
    const locations = [
      { latitude: 10.0, longitude: 20.0, fixAt: a },
      { latitude: 10.1, longitude: 20.1, fixAt: a + HOUR },
      { latitude: 10.2, longitude: 20.2, fixAt: now - MINUTE },
    ]
    const records = await makeRecordsAccessForOwner('provider-personal-devices')
    await records.declare(personalDeviceStayRecordKinds)
    const store = new StayStore(records)
    const recorder = new StayRecorder({
      logger: silent as unknown as ConstructorParameters<typeof StayService>[0]['logger'],
      now: () => h.now(),
      store,
      readCoordinate: (_id, key, from, to) => readCoordinate(h, key, from, to),
      places: async () => [],
      reverse: async () => ({ state: 'none' }),
      language: async () => 'en',
      devices: () => [DEVICE_ID],
      schedule: () => () => {},
    })
    const report = { deviceId: DEVICE_ID, installationId: 'inst-1', at: now, locations }
    expect((await device.applyReport(report, now)).trail).toBe('recorded')
    await h.settle()
    await recorder.run(DEVICE_ID)
    const saved = await store.overlapping(DEVICE_ID, 0, now)
    expect(saved.map((s) => [s.startMs, s.body.endMs, s.body.addressState])).toEqual([
      [a, a + HOUR, 'none'],
      [a + HOUR, now - MINUTE, 'none'],
    ])
    h.advance(11_000)
    await device.applyReport({ ...report, at: h.now() }, h.now())
    await h.settle()
    await recorder.run(DEVICE_ID)
    expect(await store.overlapping(DEVICE_ID, 0, now)).toEqual(saved)
  })

  it('records the trail of a phone the history has not listed yet: it asks the hub', async () => {
    const h = await makeHarness({ devices: {} })
    history = h
    h.devices.set(DEVICE_ID, DeviceType.PersonalDevice)
    const result = await backfill(h, {
      deviceId: DEVICE_ID,
      capName: 'location',
      samples: [{ at: h.now() - HOUR, slice: { latitude: 10, longitude: 20 } }],
    })
    expect(result).toMatchObject({ accepted: 1, refused: [] })
  })

  describe('after a change of owner', () => {
    const live = (device: PersonalDevice) =>
      device.runtimeState.getCapState<LocationStatus>('location')

    async function changedHands() {
      const h = await makeHarness({ devices: { [DEVICE_ID]: DeviceType.PersonalDevice } })
      history = h
      const row: { now: PhoneRow } = { now: { ownerUserId: 'u1' } }
      const device = await phoneOver(h, () => row.now)
      const report = (locations: { latitude: number; longitude: number; fixAt: number }[]) =>
        device.applyReport(
          { deviceId: DEVICE_ID, installationId: 'inst-1', at: h.now(), locations },
          h.now(),
        )
      const oldPlace = { latitude: 10, longitude: 20, fixAt: h.now() - HOUR }
      await report([oldPlace])
      h.advance(MINUTE)
      const since = h.now()
      row.now = { ownerUserId: 'u2', ownerSince: since }
      h.advance(MINUTE)
      /** The position history as the new owner reads it: everything from the change on. */
      const asNewOwner = async () => {
        await h.settle()
        const answer = await h.runtime.query.query({
          key: STAY_LATITUDE_KEY,
          subject: { kind: 'device', deviceId: DEVICE_ID },
          from: 0,
          to: h.now(),
          resolution: 'raw',
          maxPoints: 5000,
          notBefore: since,
        })
        return answer.series.flatMap((s) => [
          ...(s.before === null ? [] : [s.before.value]),
          ...s.points.map((p) => p.last),
        ])
      }
      return { h, row, device, report, since, oldPlace, asNewOwner }
    }

    it('the live position is emptied, and the history records nothing of it afterwards', async () => {
      const w = await changedHands()
      const oldSlice = { ...live(w.device) }
      expect(await w.device.dropFormerOwnerPosition()).toBe(true)
      expect(live(w.device)).toMatchObject({ latitude: null, longitude: null, fixAt: null })
      expect(await w.device.dropFormerOwnerPosition()).toBe(false)
      // The history lost the old point, and its reconcile still finds the old slice in the mirror.
      w.h.runtime.capture.forgetSeries({
        key: STAY_LATITUDE_KEY,
        subject: `d:${DEVICE_ID}`,
        scope: '',
      })
      w.h.setSnapshots({ [DEVICE_ID]: { location: oldSlice } })
      await w.h.runtime.reconcile()
      expect(await w.asNewOwner()).toEqual([])
    })

    it('the name of the Wi-Fi the former owner was on goes with the position, the kind of link stays', async () => {
      const w = await changedHands()
      const link = () => w.device.runtimeState.getCapState<NetworkLinkStatus>('network-link')
      w.device.runtimeState.setCapState('network-link', {
        type: 'wifi',
        signal: null,
        linkUp: true,
        ssid: 'Old house',
        lastUpdated: w.since - 1,
      })
      await w.device.dropFormerOwnerPosition()
      expect(link()).not.toHaveProperty('ssid')
      expect(link()).toMatchObject({ type: 'wifi', linkUp: true, lastUpdated: w.since - 1 })
      await w.device.applyReport(
        {
          deviceId: DEVICE_ID,
          installationId: 'inst-1',
          at: w.h.now(),
          network: { type: 'wifi', ssid: 'New house' },
        },
        w.h.now(),
      )
      await w.device.dropFormerOwnerPosition()
      expect(link()?.ssid).toBe('New house')
    })

    it('a phone started again after a change nobody told it about empties what it restored', async () => {
      const w = await changedHands()
      const again = await phoneOver(w.h, () => w.row.now, { location: { ...live(w.device) } })
      await vi.waitFor(() => expect(live(again)?.latitude).toBeNull())
    })

    it('a late trail from before the change never moves the live position; the first fix after it does', async () => {
      const w = await changedHands()
      await w.device.dropFormerOwnerPosition()
      const late = { latitude: 11, longitude: 21, fixAt: w.since - 1 }
      expect((await w.report([w.oldPlace, late])).trail).not.toBe('not-recorded')
      expect(live(w.device)?.latitude).toBeNull()
      expect(await w.asNewOwner()).toEqual([])
      w.h.advance(MINUTE)
      await w.report([late, { latitude: 12, longitude: 22, fixAt: w.h.now() }])
      expect(live(w.device)?.latitude).toBe(12)
      expect(await w.asNewOwner()).toEqual([12])
    })

    it('an owner that cannot be read empties nothing', async () => {
      const w = await changedHands()
      const device = await phoneOver(
        w.h,
        () => {
          throw new Error('hub down')
        },
        { location: { ...live(w.device) } },
      )
      expect(await device.dropFormerOwnerPosition()).toBe(false)
      expect(live(device)?.latitude).toBe(10)
    })
  })
})
