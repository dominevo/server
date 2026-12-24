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
import { stubOf } from './hap-pairing-fixture.js'
import { accessoryUuidFor } from '../mappers/kind.js'
import type { DeviceMapper } from '../mappers/types.js'
import {
  PUBLISH_HOLD_MAX_WINDOWS,
  SHAPE_REMOVAL_CONFIRM_MS,
  shapeCapsFor,
} from '../reconcile/accessory-shape.js'

type ExportSyncState = z.infer<typeof ExportSyncStateSchema>
type LastPublishedShapes = z.infer<typeof LastPublishedShapesSchema>
type Handler = (event: SystemEvent) => void

const CAM = 615
const CAM_B = 616

const camera = (id: number): ExposedConfigEntry => ({
  deviceId: String(id),
  displayName: `Camera ${id}`,
  mapperKind: 'camera',
})
const shapeKeyOf = (id: number): string => `${HAP_DEFAULT_INSTANCE_ID}:${id}`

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
    warn: (msg, extras) => {
      sink.push({ msg, tags, meta: extras?.meta })
    },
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
  /** Bindings of one device, when they differ from `bindings`. */
  bindingsOf = new Map<number, string[]>()
  builtIds: number[] = []
  /** How many of the next builds throw. */
  failingBuilds = 0
  /** While set, a device read waits for it: a reconcile held in flight. */
  readGate: Promise<void> | null = null
  bridgeAdds: Accessory[] = []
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
      devices: [],
      actions: [],
    },
  )

  constructor(
    private readonly store: Store,
    devices: readonly ExposedConfigEntry[] = [camera(CAM)],
  ) {
    super()
    this.inst.exposure = { ...this.inst.exposure, devices: [...devices] }
    this.bridges.set(HAP_DEFAULT_INSTANCE_ID, this.inst)
    vi.spyOn(this.inst.bridgeHost, 'add').mockImplementation(async (accessory) => {
      this.bridgeAdds.push(accessory)
      return true
    })
  }

  override get ctx() {
    const fake = {
      api: {
        deviceManager: {
          getDevice: {
            query: async ({ deviceId }: { deviceId: number }) => ({
              type: 'camera',
              name: `Camera ${deviceId}`,
              features: this.features,
              probed: this.probed,
            }),
          },
        },
      },
      fetchDevice: async (deviceId: number) => {
        if (this.readGate !== null) await this.readGate
        return this.deviceProxy(deviceId)
      },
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

  private deviceProxy(deviceId: number) {
    return {
      binding: {
        entries: (this.bindingsOf.get(deviceId) ?? this.bindings).map((capName) => ({ capName })),
      },
      cameraStreams: {
        getProfileRtspEntries: async () => {
          if (this.profiles === null) throw new Error('no provider registered for camera-streams')
          return this.profiles
        },
      },
    }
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
    const id = Number.parseInt(entry.deviceId, 10)
    if (this.failingBuilds > 0) {
      this.failingBuilds -= 1
      throw new Error('build failed')
    }
    const caps = shapeCapsFor(entry.mapperKind, this.bindingsOf.get(id) ?? this.bindings)
    this.builds.push(caps)
    this.builtIds.push(id)
    const accessory = new Accessory(
      entry.displayName,
      accessoryUuidFor(entry.mapperKind, id, inst.id),
    )
    return {
      accessory,
      // Only a bridged accessory is handed on: the bridge is faked, the network is not.
      accessories: entry.mapperKind === 'generic' ? [accessory] : [],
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
    for (const entry of this.inst.exposure.devices) await this.reattachOnBoot(this.inst, entry)
    this.subscribeDeviceChangesForReconcile()
  }

  emit(category: EventCategory, deviceId: number = CAM): void {
    this.handlers.get(category)?.({
      id: `evt-${category}`,
      timestamp: new Date(),
      source: { type: 'device', id: deviceId },
      category,
      data: { deviceId },
    })
  }

  protected override exposureHandle() {
    // Only `get` of the record handle is reached here, and the record is absent.
    return stubOf<ReturnType<ExportHapAddon['exposureHandle']>>({ get: async () => null })
  }

  deviceRemoved(deviceId: number): Promise<void> {
    return this.forgetRemovedDevice(HAP_DEFAULT_INSTANCE_ID, deviceId)
  }

  stop(): Promise<void> {
    return this.stopInstance(HAP_DEFAULT_INSTANCE_ID)
  }

  /** The bridge is disabled: its record stays, its runtime is gone. */
  bridgeNotRunning(): void {
    this.bridges.delete(HAP_DEFAULT_INSTANCE_ID)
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
async function restarted(
  store: Store = { sync: {}, shapes: {} },
  devices: readonly ExposedConfigEntry[] = [camera(CAM)],
): Promise<TestAddon> {
  const before = new TestAddon(store, devices)
  await before.start()
  expect(before.builds).toHaveLength(devices.length)
  return new TestAddon(store, devices)
}

/** One confirmation window ends and its confirming reconcile runs. */
async function windowEnds(): Promise<void> {
  await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS)
  await vi.advanceTimersByTimeAsync(0)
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

describe('a held publish ends: it is never left unpublished for ever', () => {
  it('bindings that stay empty are re-read each window, then what is readable is published', async () => {
    const addon = await restarted()
    addon.bindings = []
    await addon.start()

    for (let window = 2; window <= PUBLISH_HOLD_MAX_WINDOWS; window += 1) {
      await windowEnds()
      expect(addon.builds).toHaveLength(0)
      const extended = addon.lines('publish hold extended')
      expect(extended).toHaveLength(window - 1)
      expect(extended.at(-1)?.tags).toEqual({ deviceId: CAM })
      expect(extended.at(-1)?.meta?.['window']).toBe(window)
    }
    await windowEnds()
    expect(addon.builtIds).toEqual([CAM])
    const ended = addon.lines('publish hold ended')
    expect(ended).toHaveLength(1)
    expect(ended[0]?.tags).toEqual({ deviceId: CAM })
    expect(ended[0]?.meta?.['waitedMs']).toBe(PUBLISH_HOLD_MAX_WINDOWS * SHAPE_REMOVAL_CONFIRM_MS)

    // Nothing is left armed.
    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS * 2)
    expect(addon.builds).toHaveLength(1)
  })

  it('a cap really removed is published without it even when the confirming read finds no bindings', async () => {
    const addon = await restarted()
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    // The confirming read lands on a moment with no bindings at all.
    addon.bindings = []
    await windowEnds()
    expect(addon.builds).toHaveLength(0)
    expect(addon.lines('publish hold extended')).toHaveLength(1)

    // No event announces that the bindings are back: the next window reads them.
    addon.bindings = [...VENDOR_CAPS]
    await windowEnds()
    expect(addon.builds).toEqual([shapeCapsFor('camera', VENDOR_CAPS)])
    expect(addon.lines('shape removal confirmed')[0]?.meta?.['removed']).toBe('caps -doorbell')
  })

  it('a shape that keeps losing something else is published at the bound', async () => {
    const addon = await restarted()
    const losing = [
      VENDOR_CAPS,
      VENDOR_CAPS.slice(0, 3),
      VENDOR_CAPS.slice(0, 2),
      ['camera-streams'],
    ]
    addon.bindings = [...(losing[0] ?? [])]
    await addon.start()
    for (let window = 1; window < PUBLISH_HOLD_MAX_WINDOWS; window += 1) {
      addon.bindings = [...(losing[window] ?? [])]
      await windowEnds()
      expect(addon.builds).toHaveLength(0)
    }
    addon.bindings = ['camera-streams']
    await windowEnds()
    expect(addon.builds).toEqual([shapeCapsFor('camera', ['camera-streams'])])
    expect(addon.lines('publish hold ended')).toHaveLength(1)
  })
})

describe('a bridged accessory is never held', () => {
  it('it is on the bridge at the start, whatever its shape lacks', async () => {
    const store: Store = { sync: {}, shapes: {} }
    await restarted(store)
    // The same remembered shape, on an entry that rides the bridge.
    const addon = new TestAddon(store, [{ ...camera(CAM), mapperKind: 'generic' }])
    addon.bindings = ['camera-streams']
    addon.profiles = null
    await addon.start()
    expect(addon.builtIds).toEqual([CAM])
    expect(addon.bridgeAdds).toHaveLength(1)
    expect(addon.lines('publish held')).toHaveLength(0)
  })
})

describe('what the addon remembers of a device follows the device', () => {
  it('a device removed while its bridge is not running takes its remembered shape with it', async () => {
    const store: Store = { sync: {}, shapes: {} }
    const addon = await restarted(store, [camera(CAM), camera(CAM_B)])
    addon.bridgeNotRunning()
    await addon.deviceRemoved(CAM)
    expect(Object.keys(store.shapes)).toEqual([shapeKeyOf(CAM_B)])
  })

  it('one stored entry that does not parse is dropped alone: the other device is still held', async () => {
    const store: Store = { sync: {}, shapes: {} }
    const addon = await restarted(store, [camera(CAM), camera(CAM_B)])
    store.shapes = { ...store.shapes, [shapeKeyOf(CAM)]: { inputs: 'not a shape' } }
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    expect(addon.builtIds).toEqual([CAM])
    const dropped = addon.lines('last published shape dropped')
    expect(dropped).toHaveLength(1)
    expect(dropped[0]?.tags).toEqual({ deviceId: CAM })
    const held = addon.lines('publish held')
    expect(held).toHaveLength(1)
    expect(held[0]?.tags).toEqual({ deviceId: CAM_B })
  })
})

describe('a hold ends with what it was holding', () => {
  it('a device removed while held is never published', async () => {
    const addon = await restarted()
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    await addon.deviceRemoved(CAM)
    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS * (PUBLISH_HOLD_MAX_WINDOWS + 1))
    expect(addon.builds).toHaveLength(0)
    expect(addon.inst.deferredRemovals.size).toBe(0)
  })

  it('a bridge stopped while holding publishes nothing afterwards', async () => {
    const addon = await restarted()
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    await addon.stop()
    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS * (PUBLISH_HOLD_MAX_WINDOWS + 1))
    expect(addon.builds).toHaveLength(0)
    expect(addon.inst.deferredRemovals.size).toBe(0)
  })

  it('two holds at once end separately', async () => {
    const addon = await restarted({ sync: {}, shapes: {} }, [camera(CAM), camera(CAM_B)])
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    expect(addon.lines('publish held')).toHaveLength(2)

    // The second camera gets its doorbell back; the first never does.
    addon.bindingsOf.set(CAM_B, [...ALL_CAPS])
    addon.emit(EventCategory.DeviceBindingsChanged, CAM_B)
    await settle()
    expect(addon.builtIds).toEqual([CAM_B])

    await windowEnds()
    expect(addon.builtIds).toEqual([CAM_B, CAM])
    expect(addon.builds[1]).toEqual(shapeCapsFor('camera', VENDOR_CAPS))
  })
})

describe('a hold belongs to the bridge runtime that opened it', () => {
  it('a reconcile in flight when its bridge stops opens no window and publishes nothing', async () => {
    const addon = await restarted()
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    expect(addon.lines('publish held')).toHaveLength(1)

    // A reconcile starts and waits on its device read; the bridge stops under it.
    let release: () => void = () => {}
    addon.readGate = new Promise<void>((resolve) => {
      release = resolve
    })
    addon.emit(EventCategory.DeviceBindingsChanged)
    await settle()
    await addon.stop()
    addon.readGate = null
    release()
    await vi.advanceTimersByTimeAsync(0)

    expect(addon.inst.deferredRemovals.size).toBe(0)
    expect(addon.lines('publish held')).toHaveLength(1)
    const dropped = addon.lines('reconcile dropped')
    expect(dropped).toHaveLength(1)
    expect(dropped[0]?.tags).toEqual({ deviceId: CAM })
    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS * (PUBLISH_HOLD_MAX_WINDOWS + 1))
    expect(addon.builds).toHaveLength(0)
  })
})

describe('a publish that fails at the end of a hold is tried again', () => {
  it('one more window per failure, then the accessory is published', async () => {
    const addon = await restarted()
    addon.bindings = []
    await addon.start()
    addon.failingBuilds = 2
    for (let window = 1; window <= PUBLISH_HOLD_MAX_WINDOWS; window += 1) await windowEnds()
    expect(addon.builds).toHaveLength(0)
    expect(addon.lines('publish after a hold failed')).toHaveLength(1)

    await windowEnds()
    expect(addon.builds).toHaveLength(0)
    const retries = addon.lines('publish after a hold failed')
    expect(retries).toHaveLength(2)
    expect(retries[1]?.tags).toEqual({ deviceId: CAM })

    await windowEnds()
    expect(addon.builtIds).toEqual([CAM])
    await vi.advanceTimersByTimeAsync(SHAPE_REMOVAL_CONFIRM_MS * 2)
    expect(addon.builds).toHaveLength(1)
  })

  it('a confirmed removal whose publish fails is tried again after one window', async () => {
    const addon = await restarted()
    addon.bindings = [...VENDOR_CAPS]
    await addon.start()
    addon.failingBuilds = 1
    await windowEnds()
    expect(addon.builds).toHaveLength(0)
    expect(addon.lines('publish after a hold failed')).toHaveLength(1)
    await windowEnds()
    expect(addon.builds).toEqual([shapeCapsFor('camera', VENDOR_CAPS)])
  })
})
