/**
 * A restart publishes each accessory ONCE, with the shape HomeKit already holds
 * (planning#1340).
 *
 * The addon comes up before the providers and the composer. Measured on a hub
 * restart: the camera-streams provider is not registered yet, the vendor caps
 * bind about 8 s later, and the composer grafts the doorbell about 80 s later.
 * The start built the accessory from what it could read, so one camera was
 * published three times per start — bare, then with its vendor caps, then as a
 * doorbell with recording — and each publish is a new accessory database for
 * every paired controller.
 *
 * These drive the real start → reconcile path over a store that survives the
 * "restart"; only the HAP build is faked, and it reports the caps it saw.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Accessory } from '@homebridge/hap-nodejs'
import { EventCategory } from '@dominevo/types'
import type {
  DurableState,
  IScopedLogger,
  LogExtras,
  LogTags,
  RtspEntryLike,
  SystemEvent,
} from '@dominevo/types'
import type { z } from 'zod'
import { BridgeHost } from '../bridge-host.js'
import { BridgeInstance } from '../bridge-instance.js'
import type { ExposedConfigEntry } from '../hap-export-records.js'
import {
  ExportHapAddon,
  type ExportSyncStateSchema,
  type LastPublishedShapesSchema,
} from '../hap-export.addon.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import { accessoryUuidFor } from '../mappers/kind.js'
import type { DeviceMapper } from '../mappers/types.js'
import { SHAPE_REMOVAL_CONFIRM_MS, shapeCapsFor } from '../reconcile/accessory-shape.js'

type ExportSyncState = z.infer<typeof ExportSyncStateSchema>
type LastPublishedShapes = z.infer<typeof LastPublishedShapesSchema>
type Handler = (event: SystemEvent) => void

const CAM = 615

/** What survives a restart: the addon store. */
interface Store {
  sync: ExportSyncState
  shapes: LastPublishedShapes
}

interface LogLine {
  readonly msg: string
  readonly tags: LogTags
  readonly meta: LogExtras['meta']
}

function recordingLogger(sink: LogLine[], tags: LogTags = {}): IScopedLogger {
  const noop = (): void => {}
  return {
    debug: noop,
    info: (msg, extras) => {
      sink.push({ msg, tags, meta: extras?.meta })
    },
    warn: noop,
    error: noop,
    child: () => recordingLogger(sink, tags),
    withTags: (more) => recordingLogger(sink, { ...tags, ...more }),
  }
}

const profile = (slot: 'mid' | 'low', width: number, height: number): RtspEntryLike => ({
  brokerId: slot,
  profile: slot,
  enabled: true,
  codec: 'h264',
  url: `rtsp://camera.example.com/${slot}`,
  mutedUrl: `rtsp://camera.example.com/${slot}?muted=1`,
  resolution: { width, height },
})

const VENDOR_CAPS = ['camera-streams', 'motion-detection', 'intercom', 'privacy-mask']
const ALL_CAPS = [...VENDOR_CAPS, 'doorbell']
const PROFILES = [profile('low', 640, 360), profile('mid', 1280, 720)]

class TestAddon extends ExportHapAddon {
  probed = true
  features: readonly string[] = ['doorbell-button', 'motion-trigger']
  bindings: string[] = [...ALL_CAPS]
  /** The camera's RTSP profiles; `null` = the camera-streams provider does not answer. */
  profiles: readonly RtspEntryLike[] | null = PROFILES
  builds: (readonly string[])[] = []
  infos: LogLine[] = []
  private handlers = new Map<EventCategory, Handler>()

  readonly inst = new BridgeInstance(
    HAP_DEFAULT_INSTANCE_ID,
    'Test bridge',
    { username: 'AA:BB:CC:DD:EE:FF', uuid: 'u', pincode: '031-45-154' },
    new BridgeHost({
      displayName: 'Test bridge',
      uuid: 'u',
      pincode: '031-45-154',
      logger: recordingLogger([]),
    }),
    {
      name: 'HomeKit exposure',
      devices: [{ deviceId: String(CAM), displayName: 'Camera', mapperKind: 'camera' }],
      actions: [],
    },
  )

  constructor(private readonly store: Store) {
    super()
    this.bridges.set(HAP_DEFAULT_INSTANCE_ID, this.inst)
  }

  override get ctx() {
    const fake = {
      api: {
        deviceManager: {
          getDevice: {
            query: async () => ({
              type: 'camera',
              name: 'Camera',
              features: this.features,
              probed: this.probed,
            }),
          },
        },
      },
      fetchDevice: async () => ({
        binding: { entries: this.bindings.map((capName) => ({ capName })) },
        cameraStreams: {
          getProfileRtspEntries: async () => {
            if (this.profiles === null) throw new Error('no provider registered for camera-streams')
            return this.profiles
          },
        },
      }),
      settings: { readDeviceStore: async () => ({}), writeDeviceStore: async () => {} },
      logger: recordingLogger(this.infos),
      eventBus: {
        subscribe: (filter: { category: EventCategory }, handler: Handler) => {
          this.handlers.set(filter.category, handler)
          return () => this.handlers.delete(filter.category)
        },
      },
      addDisposer: () => () => {},
    }
    // The one type boundary of this harness: no `AddonContext` test double exists.
    return fake as unknown as ExportHapAddon['ctx']
  }

  protected override readonly exportSyncState: DurableState<ExportSyncState> = {
    get: async () => this.store.sync,
    set: async (next) => {
      this.store.sync = next
    },
    update: async (fn) => {
      this.store.sync = fn(this.store.sync)
    },
  }

  protected override readonly lastPublishedShapes: DurableState<LastPublishedShapes> = {
    get: async () => this.store.shapes,
    set: async (next) => {
      this.store.shapes = next
    },
    update: async (fn) => {
      this.store.shapes = fn(this.store.shapes)
    },
  }

  protected override async buildMapper(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
  ): Promise<DeviceMapper> {
    const caps = shapeCapsFor(entry.mapperKind, this.bindings)
    this.builds.push(caps)
    return {
      accessory: new Accessory(entry.displayName, accessoryUuidFor(entry.mapperKind, CAM, inst.id)),
      accessories: [],
      builtFrom: { caps, role: null },
      dispose: async () => {},
    }
  }

  protected override async setExposedDevices(
    inst: BridgeInstance,
    devices: readonly ExposedConfigEntry[],
  ): Promise<void> {
    inst.exposure = { ...inst.exposure, devices: [...devices] }
  }

  /** What `startInstance` does for each exposed entry. */
  async start(): Promise<void> {
    const entry = this.inst.findEntry(CAM)
    if (entry === null) throw new Error('no entry')
    await this.reattachOnBoot(this.inst, entry)
    this.subscribeDeviceChangesForReconcile()
  }

  emit(category: EventCategory): void {
    this.handlers.get(category)?.({
      id: `evt-${category}`,
      timestamp: new Date(),
      source: { type: 'device', id: CAM },
      category,
      data: { deviceId: CAM },
    })
  }

  lines(fragment: string): LogLine[] {
    return this.infos.filter((line) => line.msg.includes(fragment))
  }
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(500)
  await vi.advanceTimersByTimeAsync(0)
}

/** A first process that published the whole accessory, then the process after a restart. */
async function restarted(store: Store = { sync: {}, shapes: {} }): Promise<TestAddon> {
  const before = new TestAddon(store)
  await before.start()
  expect(before.builds).toHaveLength(1)
  return new TestAddon(store)
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a restart publishes an accessory once, with the shape HomeKit already holds', () => {
  it('caps and profiles that arrive in pieces after the start publish ONE accessory, whole', async () => {
    const addon = await restarted()
    // The start reads the device before the providers answer.
    addon.bindings = ['camera-streams']
    addon.profiles = null
    await addon.start()
    expect(addon.builds).toHaveLength(0)
    const held = addon.lines('publish held')
    expect(held).toHaveLength(1)
    expect(held[0]?.tags).toEqual({ deviceId: CAM })
    expect(held[0]?.meta?.['removed']).toBe(
      'caps -doorbell,-intercom,-motion-detection,-privacy-mask; recordability -rec:mid',
    )

    // The vendor provider binds its caps; its profiles are still empty.
    addon.bindings = [...VENDOR_CAPS]
    addon.profiles = []
    addon.emit(EventCategory.DeviceBindingsChanged)
    await settle()
    expect(addon.builds).toHaveLength(0)

    // The composer grafts the doorbell and the profiles are served.
    addon.bindings = [...ALL_CAPS]
    addon.profiles = PROFILES
    addon.emit(EventCategory.DeviceBindingsChanged)
    await settle()
    expect(addon.builds).toEqual([shapeCapsFor('camera', ALL_CAPS)])
    expect(addon.lines('rebuilding accessory')).toHaveLength(0)

    // Nothing is left waiting: the window ending rebuilds nothing.
    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS * 2)
    expect(addon.builds).toHaveLength(1)
  })

  it('a device still probing at the start is held on its missing caps too', async () => {
    const addon = await restarted()
    addon.probed = false
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    addon.emit(EventCategory.DeviceReady)
    await settle()
    expect(addon.builds).toHaveLength(0)

    addon.probed = true
    addon.bindings = [...ALL_CAPS]
    addon.emit(EventCategory.DeviceBindingsChanged)
    await settle()
    expect(addon.builds).toEqual([shapeCapsFor('camera', ALL_CAPS)])
  })

  it('a shape that cannot be read at the start is held, and published when it answers', async () => {
    const addon = await restarted()
    addon.bindings = []
    await addon.start()
    expect(addon.builds).toHaveLength(0)
    expect(addon.lines('publish held')[0]?.meta?.['removed']).toBe('shape unreadable at start')

    addon.bindings = [...ALL_CAPS]
    addon.emit(EventCategory.DeviceBindingsChanged)
    await settle()
    expect(addon.builds).toEqual([shapeCapsFor('camera', ALL_CAPS)])
  })

  it('what stays gone is published without it after the confirming read, and the line names it', async () => {
    const addon = await restarted()
    // The doorbell block was removed while the addon was down.
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    expect(addon.builds).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS - 1)
    expect(addon.builds).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(addon.builds).toEqual([shapeCapsFor('camera', VENDOR_CAPS)])
    const line = addon.lines('shape changed since it was last published')
    expect(line).toHaveLength(1)
    expect(line[0]?.tags).toEqual({ deviceId: CAM })
    expect(line[0]?.meta?.['changed']).toBe('caps -doorbell')
  })

  it('a shape that only GAINED something while the addon was down is published at once', async () => {
    const addon = await restarted()
    addon.bindings = [...ALL_CAPS, 'ptz']
    await addon.start()
    expect(addon.builds).toEqual([shapeCapsFor('camera', [...ALL_CAPS, 'ptz'])])
    expect(addon.lines('publish held')).toHaveLength(0)
  })

  it('an unchanged device is published at once', async () => {
    const addon = await restarted()
    await addon.start()
    expect(addon.builds).toHaveLength(1)
    expect(addon.lines('publish held')).toHaveLength(0)
  })

  it('a device never published has nothing to wait for', async () => {
    const addon = new TestAddon({ sync: {}, shapes: {} })
    addon.bindings = ['camera-streams']
    addon.profiles = null
    await addon.start()
    expect(addon.builds).toHaveLength(1)
  })
})

describe('a live accessory keeps its recording service while the profiles are away', () => {
  it('profiles that go empty and are back within the window rebuild nothing', async () => {
    const addon = new TestAddon({ sync: {}, shapes: {} })
    await addon.start()
    addon.profiles = []
    addon.emit(EventCategory.DeviceReady)
    await settle()
    expect(addon.builds).toHaveLength(1)
    expect(addon.lines('shape removal deferred')[0]?.meta?.['removed']).toBe(
      'recordability -rec:mid',
    )

    addon.profiles = PROFILES
    addon.emit(EventCategory.DeviceReady)
    await settle()
    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS * 2)
    expect(addon.builds).toHaveLength(1)
  })

  it('profiles that stay empty rebuild the accessory once, after the window', async () => {
    const addon = new TestAddon({ sync: {}, shapes: {} })
    await addon.start()
    addon.profiles = []
    addon.emit(EventCategory.DeviceReady)
    await settle()
    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS)
    await vi.advanceTimersByTimeAsync(0)
    expect(addon.builds).toHaveLength(2)
    expect(addon.lines('rebuilding accessory')[0]?.meta?.['changed']).toBe(
      'recordability rec:mid→rec:none',
    )
  })
})
