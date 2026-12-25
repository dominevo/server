import {
  DeviceType,
  type DeviceContext,
  type IDeviceRuntimeState,
  type LocationStatus,
  type NetworkLinkStatus,
  type BatteryStatus,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TRAIL_FAILURE_GRACE_MS } from '../devices/live-position.js'
import { PersonalDevice } from '../devices/personal-device.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import type { PersonalReadingSink } from '../personal-device-registry.js'

const quiet = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

type RecordCall = {
  deviceId: number
  capName: string
  samples: { at: number; slice: Record<string, unknown> }[]
}
type RecordResult = {
  accepted: number
  refused: { key: string; reason: string; count: number }[]
}
const recordCapSamples = vi.fn(
  async (_call: RecordCall): Promise<RecordResult> => ({ accepted: 0, refused: [] }),
)

const getDevice = vi.fn(
  async (_input: { deviceId: number }): Promise<{ ownerUserId: string; ownerSince?: number }> => ({
    ownerUserId: 'u1',
  }),
)

async function phone() {
  getDevice.mockReset()
  getDevice.mockResolvedValue({ ownerUserId: 'u1' })
  recordCapSamples.mockReset()
  recordCapSamples.mockImplementation(async (call) => ({
    accepted: call.samples.length,
    refused: [],
  }))
  let runtime: IDeviceRuntimeState | null = null
  const stored: Record<string, unknown> = {
    installationId: 'inst-1',
    userId: 'u1',
    kind: 'phone',
    model: 'Pixel',
  }
  const ctx = {
    id: 42,
    stableId: 'personal-x',
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.PersonalDevice,
      name: 'Gianluca phone',
      location: null,
      disabled: false,
      addonId: 'provider-personal-devices',
      metadata: {},
    },
    persistedConfig: stored,
    initialRuntimeState: {},
    eventBus: {
      emit: vi.fn(),
      subscribe: vi.fn(() => () => {}),
      getRecent: vi.fn(() => []),
    },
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
        getDevice: { query: getDevice },
      },
      deviceHistory: { recordCapSamples: { mutate: recordCapSamples } },
    },
    logger: quiet,
  } as unknown as DeviceContext
  const device = new PersonalDevice(ctx)
  const reprobe = vi.spyOn(device, 'reprobe').mockResolvedValue(undefined)
  await device.onActivate()
  return { device, reprobe }
}

const BASE = { deviceId: 42, installationId: 'inst-1' }

afterEach(() => {
  personalDeviceRegistry.removeDevice(42)
  personalDeviceRegistry.onTrailRecorded(null)
  vi.useRealTimers()
})

describe('PersonalDevice', () => {
  it('starts with unknown slices, never a fake fix or a 0 level', async () => {
    const { device } = await phone()
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.fixAt).toBeNull()
    expect(device.runtimeState.getCapState<BatteryStatus>('battery')?.level).toBeNull()
  })

  it('writes location, battery and network from a report', async () => {
    const { device } = await phone()
    await device.applyReport(
      {
        ...BASE,
        at: 10,
        locations: [{ latitude: 45, longitude: 9, fixAt: 100 }],
        battery: { level: 55, charging: true },
        network: { type: 'wifi', ssid: 'home' },
      },
      1_000,
    )
    expect(device.runtimeState.getCapState<LocationStatus>('location')).toMatchObject({
      latitude: 45,
      fixAt: 100,
    })
    expect(device.runtimeState.getCapState<BatteryStatus>('battery')).toMatchObject({
      level: 55,
      charging: 'dc',
    })
    expect(device.runtimeState.getCapState<NetworkLinkStatus>('network-link')).toMatchObject({
      linkUp: true,
    })
    expect(device.snapshot().lastReportAt).toBe(1_000)
  })

  it('keeps the stored fix when an older one arrives, and says so', async () => {
    const { device } = await phone()
    await device.applyReport(
      {
        ...BASE,
        at: 10,
        locations: [{ latitude: 45, longitude: 9, fixAt: 200 }],
      },
      1_000,
    )
    const out = await device.applyReport(
      {
        ...BASE,
        at: 11,
        locations: [{ latitude: 1, longitude: 1, fixAt: 100 }],
      },
      2_000,
    )
    expect(out.locationsIgnored).toEqual({ stale: 1, future: 0 })
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.latitude).toBe(45)
  })

  it('applies a batch in order: the state is the newest fix, the history holds every fix at its own time', async () => {
    const { device } = await phone()
    const stateWhenRecorded: (number | null | undefined)[] = []
    recordCapSamples.mockImplementation(async () => {
      stateWhenRecorded.push(device.runtimeState.getCapState<LocationStatus>('location')?.fixAt)
      return { accepted: 3, refused: [] }
    })
    const out = await device.applyReport(
      {
        ...BASE,
        at: 10,
        locations: [
          { latitude: 45.0, longitude: 9, fixAt: 100 },
          { latitude: 45.1, longitude: 9, fixAt: 200 },
          { latitude: 45.2, longitude: 9, fixAt: 300 },
        ],
      },
      1_000,
    )
    expect(device.runtimeState.getCapState<LocationStatus>('location')).toMatchObject({
      latitude: 45.2,
      fixAt: 300,
    })
    expect(out.locationsApplied).toBe(3)
    expect(recordCapSamples).toHaveBeenCalledTimes(1)
    const call = recordCapSamples.mock.calls[0]?.[0]
    expect(call?.deviceId).toBe(42)
    expect(call?.capName).toBe('location')
    expect(call?.samples.map((s) => [s.at, s.slice['latitude']])).toEqual([
      [100, 45.0],
      [200, 45.1],
      [300, 45.2],
    ])
    // The trail is handed over BEFORE the live state moves: the live event at report time would
    // otherwise be the newest point and the trail would be refused as out of order.
    expect(stateWhenRecorded).toEqual([null])
  })

  it('sorts a batch that is not in ascending order, and says so', async () => {
    const { device } = await phone()
    const out = await device.applyReport(
      {
        ...BASE,
        at: 10,
        locations: [
          { latitude: 3, longitude: 9, fixAt: 300 },
          { latitude: 1, longitude: 9, fixAt: 100 },
          { latitude: 2, longitude: 9, fixAt: 200 },
        ],
      },
      1_000,
    )
    expect(out.locationsSorted).toBe(true)
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.fixAt).toBe(300)
    expect(recordCapSamples.mock.calls[0]?.[0].samples.map((s) => s.at)).toEqual([100, 200, 300])
  })

  it('ignores the stale and the future fixes inside a batch and applies the rest', async () => {
    const { device } = await phone()
    await device.applyReport(
      {
        ...BASE,
        at: 10,
        locations: [{ latitude: 45, longitude: 9, fixAt: 200 }],
      },
      1_000,
    )
    recordCapSamples.mockClear()
    const out = await device.applyReport(
      {
        ...BASE,
        at: 11,
        locations: [
          { latitude: 1, longitude: 9, fixAt: 100 },
          { latitude: 2, longitude: 9, fixAt: 150 },
          { latitude: 3, longitude: 9, fixAt: 400 },
          { latitude: 4, longitude: 9, fixAt: 2_000 + 10 * 60_000 },
        ],
      },
      2_000,
    )
    expect(out.locationsIgnored).toEqual({ stale: 2, future: 1 })
    expect(out.locationsApplied).toBe(1)
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.fixAt).toBe(400)
    expect(recordCapSamples.mock.calls[0]?.[0].samples.map((s) => s.at)).toEqual([400])
  })

  it('warns once, with the counts per reason, when the history answers but refuses fixes', async () => {
    const { device } = await phone()
    recordCapSamples.mockResolvedValue({
      accepted: 1,
      refused: [
        { key: 'cap:location.latitude', reason: 'out-of-order', count: 1 },
        { key: 'cap:location.longitude', reason: 'out-of-order', count: 1 },
      ],
    })
    quiet.warn.mockClear()
    await device.applyReport(
      {
        ...BASE,
        at: 10,
        locations: [
          { latitude: 45, longitude: 9, fixAt: 100 },
          { latitude: 46, longitude: 9, fixAt: 200 },
        ],
      },
      1_000,
    )
    const lines = quiet.warn.mock.calls.filter(([m]) =>
      String(m).includes('refused by the history'),
    )
    expect(lines).toHaveLength(1)
    expect(lines[0]).toEqual([
      expect.any(String),
      expect.objectContaining({
        tags: { deviceId: 42 },
        meta: { sent: 2, accepted: 1, refused: { 'out-of-order': 2 } },
      }),
    ])
  })

  it('stays quiet when the history takes every fix', async () => {
    const { device } = await phone()
    recordCapSamples.mockResolvedValue({ accepted: 1, refused: [] })
    quiet.warn.mockClear()
    await device.applyReport(
      { ...BASE, at: 10, locations: [{ latitude: 45, longitude: 9, fixAt: 100 }] },
      1_000,
    )
    expect(quiet.warn.mock.calls.filter(([m]) => String(m).includes('history'))).toEqual([])
  })

  /** The three ways a history says "not now": the call fails, or it could not check the batch. */
  const NOT_NOW: ReadonlyArray<readonly [string, () => void]> = [
    ['the call fails', () => recordCapSamples.mockRejectedValue(new Error('history is starting'))],
    [
      'the newest stored point cannot be read',
      () =>
        recordCapSamples.mockResolvedValue({
          accepted: 0,
          refused: [{ key: 'cap:location.latitude', reason: 'unverifiable', count: 1 }],
        }),
    ],
    [
      'the history does not know the device yet',
      () =>
        recordCapSamples.mockResolvedValue({
          accepted: 0,
          refused: [{ key: 'cap:location', reason: 'not-a-real-device', count: 1 }],
        }),
    ],
  ]

  it.each(
    NOT_NOW,
  )('leaves the live position alone when %s, and still applies battery and network (planning#1317)', async (_name, arrange) => {
    const { device } = await phone()
    arrange()
    quiet.warn.mockClear()
    const out = await device.applyReport(
      {
        ...BASE,
        at: 10,
        locations: [{ latitude: 45, longitude: 9, fixAt: 100 }],
        battery: { level: 55, charging: false },
        network: { type: 'wifi' },
        positionAccess: { background: true, permission: 'always' },
      },
      1_000,
    )
    expect(out.trail).toBe('not-recorded')
    expect(out.locationsApplied).toBe(0)
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.fixAt).toBeNull()
    expect(device.runtimeState.getCapState<BatteryStatus>('battery')?.level).toBe(55)
    expect(device.runtimeState.getCapState<NetworkLinkStatus>('network-link')?.linkUp).toBe(true)
    expect(device.snapshot().positionAccess).toEqual({ background: true, permission: 'always' })
    expect(quiet.warn).toHaveBeenCalledWith(
      expect.stringContaining('history'),
      expect.objectContaining({ tags: { deviceId: 42 } }),
    )
  })

  it('takes the same trail on the next report: nothing of it became stale', async () => {
    const { device } = await phone()
    const locations = [
      { latitude: 45, longitude: 9, fixAt: 100 },
      { latitude: 46, longitude: 9, fixAt: 200 },
    ]
    recordCapSamples.mockRejectedValueOnce(new Error('history is starting'))
    await device.applyReport({ ...BASE, at: 10, locations }, 1_000)
    const out = await device.applyReport({ ...BASE, at: 11, locations }, 20_000)
    expect(out).toMatchObject({ trail: 'recorded', locationsApplied: 2, locationsIgnored: null })
    expect(recordCapSamples.mock.calls[1]?.[0].samples.map((s) => s.at)).toEqual([100, 200])
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.fixAt).toBe(200)
  })

  it('moves the live position after a bounded time of failure, says that the trail loses points, and starts a new count', async () => {
    const { device } = await phone()
    recordCapSamples.mockRejectedValue(new Error('history is down'))
    quiet.warn.mockClear()
    const at = (now: number, fixAt: number) =>
      device.applyReport(
        { ...BASE, at: now, locations: [{ latitude: 45, longitude: 9, fixAt }] },
        now,
      )
    const live = () => device.runtimeState.getCapState<LocationStatus>('location')?.fixAt
    const lost = () => quiet.warn.mock.calls.filter(([m]) => String(m).includes('losing points'))
    const start = 10_000_000
    expect((await at(start, start)).trail).toBe('not-recorded')
    expect((await at(start + TRAIL_FAILURE_GRACE_MS - 1, start + 1)).trail).toBe('not-recorded')
    expect(live()).toBeNull()
    expect(lost()).toEqual([])
    // The bound: the phone is told not to send these again, they would be stale.
    const late = start + TRAIL_FAILURE_GRACE_MS
    expect(await at(late, late)).toMatchObject({ trail: 'refused', locationsApplied: 1 })
    expect(live()).toBe(late)
    expect(lost()).toEqual([
      [expect.any(String), expect.objectContaining({ tags: { deviceId: 42 } })],
    ])
    // The count ended with those fixes: a failure hours later is a new one, with its own bound.
    const hoursLater = late + 5 * 3_600_000
    expect((await at(hoursLater, hoursLater)).trail).toBe('not-recorded')
    expect(live()).toBe(late)
    // So is one after the history took a trail.
    recordCapSamples.mockResolvedValueOnce({ accepted: 1, refused: [] })
    await at(hoursLater + 60_000, hoursLater + 60_000)
    expect((await at(hoursLater + 200_000, hoursLater + 200_000)).trail).toBe('not-recorded')
    expect(live()).toBe(hoursLater + 60_000)
  })

  it.each([
    'opted-out',
    'out-of-order',
    'unknown-cap',
    'no-history-field',
    'out-of-range',
  ])('takes a refusal that will never change (%s) as done: the phone must not resend it', async (reason) => {
    const { device } = await phone()
    recordCapSamples.mockResolvedValue({
      accepted: 0,
      refused: [{ key: 'cap:location', reason, count: 1 }],
    })
    const out = await device.applyReport(
      { ...BASE, at: 10, locations: [{ latitude: 45, longitude: 9, fixAt: 100 }] },
      1_000,
    )
    expect(out.trail).toBe('refused')
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.fixAt).toBe(100)
  })

  it('keeps what the phone last said about background position; null until it says so', async () => {
    const { device } = await phone()
    expect(device.snapshot().positionAccess).toBeNull()
    await device.applyReport(
      {
        ...BASE,
        at: 10,
        positionAccess: { background: false, permission: 'when-in-use', precise: true },
      },
      1_000,
    )
    await device.applyReport({ ...BASE, at: 11 }, 20_000)
    expect(device.snapshot().positionAccess).toEqual({
      background: false,
      permission: 'when-in-use',
      precise: true,
    })
  })

  it('creates the reading child once: reprobe on the first report that carries it only', async () => {
    const { device, reprobe } = await phone()
    expect(device.getAccessoryChildren()).toHaveLength(0)
    const first = await device.applyReport({ ...BASE, at: 10, readings: { steps: 5 } }, 1_000)
    expect(first.newReadings).toEqual(['steps'])
    expect(reprobe).toHaveBeenCalledTimes(1)
    expect(device.getAccessoryChildren().map((c) => c.stableIdSuffix)).toEqual(['steps'])
    const second = await device.applyReport({ ...BASE, at: 11, readings: { steps: 9 } }, 2_000)
    expect(second.newReadings).toEqual([])
    expect(reprobe).toHaveBeenCalledTimes(1)
    expect(device.getAccessoryChildren()).toHaveLength(1)
  })

  it('pushes a reading to its child, and warns with the device tag when the child is missing', async () => {
    const { device } = await phone()
    const write = vi.fn()
    const sink: PersonalReadingSink = { write }
    personalDeviceRegistry.addReading(42, 'steps', sink)
    await device.applyReport({ ...BASE, at: 10, readings: { steps: 5, freeStorage: 7 } }, 1_000)
    expect(write).toHaveBeenCalledWith(5, 1_000)
    expect(quiet.warn).toHaveBeenCalledWith(
      expect.stringContaining('dropped'),
      expect.objectContaining({ tags: { deviceId: 42 } }),
    )
    personalDeviceRegistry.removeReading(42, 'steps', sink)
  })

  describe('a refused trail with no report after it', () => {
    const NOW = 1_800_000_000_000
    const fixes = (...at: number[]) => at.map((fixAt) => ({ latitude: 45, longitude: 9, fixAt }))
    const live = (device: PersonalDevice) =>
      device.runtimeState.getCapState<LocationStatus>('location')?.fixAt

    async function refused() {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      vi.setSystemTime(NOW)
      const { device } = await phone()
      const told = vi.fn()
      personalDeviceRegistry.onTrailRecorded(told)
      recordCapSamples.mockRejectedValue(new Error('history is down'))
      await device.applyReport({ ...BASE, at: NOW, locations: fixes(NOW - 2, NOW - 1) }, NOW)
      return { device, told }
    }

    it('is tried once more at the bound; taken, the position moves and the stays are told', async () => {
      const { device, told } = await refused()
      recordCapSamples.mockClear()
      recordCapSamples.mockResolvedValue({ accepted: 2, refused: [] })
      await vi.advanceTimersByTimeAsync(TRAIL_FAILURE_GRACE_MS - 1)
      expect(live(device)).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      expect(recordCapSamples.mock.calls.map(([c]) => c.samples.map((s) => s.at))).toEqual([
        [NOW - 2, NOW - 1],
      ])
      expect(live(device)).toBe(NOW - 1)
      expect(told).toHaveBeenCalledExactlyOnceWith(42)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('still refused, the position moves without it and says so', async () => {
      const { device, told } = await refused()
      quiet.warn.mockClear()
      await vi.advanceTimersByTimeAsync(TRAIL_FAILURE_GRACE_MS)
      expect(live(device)).toBe(NOW - 1)
      expect(told).not.toHaveBeenCalled()
      expect(quiet.warn.mock.calls.some(([m]) => String(m).includes('losing points'))).toBe(true)
    })

    it('keeps the newest of the refused batches, counted from the first', async () => {
      const { device } = await refused()
      await vi.advanceTimersByTimeAsync(60_000)
      const later = NOW + 60_000
      await device.applyReport({ ...BASE, at: later, locations: fixes(later) }, later)
      await vi.advanceTimersByTimeAsync(TRAIL_FAILURE_GRACE_MS - 60_000)
      expect(live(device)).toBe(later)
    })

    it('leaves no timer behind on a removal or a shutdown', async () => {
      const { device } = await refused()
      await device.removeDevice()
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(TRAIL_FAILURE_GRACE_MS)
      expect(live(device)).toBeNull()
    })

    it('does not move while the owner cannot be read, and tries again', async () => {
      const { device } = await refused()
      getDevice.mockRejectedValue(new Error('hub down'))
      await vi.advanceTimersByTimeAsync(TRAIL_FAILURE_GRACE_MS)
      expect(live(device)).toBeNull()
      getDevice.mockResolvedValue({ ownerUserId: 'u1' })
      await vi.advanceTimersByTimeAsync(TRAIL_FAILURE_GRACE_MS)
      expect(live(device)).toBe(NOW - 1)
    })

    it('does not move to a fix of the former owner', async () => {
      const { device } = await refused()
      getDevice.mockResolvedValue({ ownerUserId: 'u2', ownerSince: NOW })
      await vi.advanceTimersByTimeAsync(TRAIL_FAILURE_GRACE_MS)
      expect(live(device)).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    })
  })
})
