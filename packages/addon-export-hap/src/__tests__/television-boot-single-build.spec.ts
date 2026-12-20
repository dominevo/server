/**
 * A composed television is published to Home ONCE at boot, with its full shape
 * (planning#1340). The composer grafts the media-player binding, then writes the
 * features a moment later; the boot attach has nothing to build from, and the
 * reconcile must neither publish on bindings alone nor rebuild a never-built
 * accessory in place.
 */
import { Accessory } from '@homebridge/hap-nodejs'
import { EventCategory } from '@dominevo/types'
import type { IScopedLogger, LogExtras, LogTags, SystemEvent } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BridgeHost } from '../bridge-host.js'
import { BridgeInstance } from '../bridge-instance.js'
import type { ExposedConfigEntry } from '../hap-export-records.js'
import { ExportHapAddon } from '../hap-export.addon.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import { accessoryUuidFor } from '../mappers/kind.js'
import { MediaPlayerNotBoundError } from '../mappers/television-accessory.js'
import type { DeviceMapper } from '../mappers/types.js'

const TV = 5478

interface Line {
  readonly level: 'info' | 'warn'
  readonly msg: string
  readonly tags: LogTags
}

function recorder(sink: Line[], tags: LogTags = {}): IScopedLogger {
  const noop = (): void => {}
  return {
    debug: noop,
    info: (msg: string, _e?: LogExtras) => void sink.push({ level: 'info', msg, tags }),
    warn: (msg: string, _e?: LogExtras) => void sink.push({ level: 'warn', msg, tags }),
    error: noop,
    child: () => recorder(sink, tags),
    withTags: (more) => recorder(sink, { ...tags, ...more }),
  }
}

class TestAddon extends ExportHapAddon {
  features: string[] = []
  bindings: string[] = []
  builds: { features: string[] }[] = []
  lines: Line[] = []
  private handlers = new Map<EventCategory, (e: SystemEvent) => void>()
  readonly inst = new BridgeInstance(
    HAP_DEFAULT_INSTANCE_ID,
    'Test bridge',
    { username: 'AA:BB:CC:DD:EE:FF', uuid: 'u', pincode: '031-45-154' },
    new BridgeHost({
      displayName: 'Test bridge',
      uuid: 'u',
      pincode: '031-45-154',
      logger: recorder([]),
    }),
    {
      name: 'HomeKit exposure',
      devices: [{ deviceId: String(TV), displayName: 'TV', mapperKind: 'television' }],
      actions: [],
    },
  )

  constructor() {
    super()
    this.bridges.set(HAP_DEFAULT_INSTANCE_ID, this.inst)
  }

  override get ctx() {
    const fake = {
      api: {
        deviceManager: {
          getDevice: {
            query: async () => ({
              type: 'media-player',
              name: 'TV',
              features: this.features,
              probed: true,
            }),
          },
        },
      },
      fetchDevice: async () => ({
        binding: { entries: this.bindings.map((capName) => ({ capName })) },
      }),
      settings: { readDeviceStore: async () => ({}), writeDeviceStore: async () => {} },
      logger: recorder(this.lines),
      eventBus: {
        subscribe: (f: { category: EventCategory }, h: (e: SystemEvent) => void) => {
          this.handlers.set(f.category, h)
          return () => this.handlers.delete(f.category)
        },
      },
      addDisposer: () => () => {},
    }
    // The one type boundary of this harness: no `AddonContext` test double exists.
    return fake as unknown as ExportHapAddon['ctx']
  }

  protected override async buildMapper(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
  ): Promise<DeviceMapper> {
    if (this.bindings.length === 0) throw new MediaPlayerNotBoundError(TV)
    this.builds.push({ features: [...this.features] })
    const uuid = accessoryUuidFor('television', TV, inst.id)
    return {
      accessory: new Accessory(entry.displayName, uuid),
      accessories: [],
      builtFrom: { caps: ['media-player'], role: null },
      dispose: async () => {},
    }
  }

  protected override async setExposedDevices(
    inst: BridgeInstance,
    devices: readonly ExposedConfigEntry[],
  ): Promise<void> {
    inst.exposure = { ...inst.exposure, devices: [...devices] }
  }

  async boot(): Promise<void> {
    const entry = this.inst.findEntry(TV)
    if (entry === null) throw new Error('no entry')
    await this.reattachOnBoot(this.inst, entry)
    this.subscribeDeviceChangesForReconcile()
  }

  emit(category: EventCategory): void {
    this.handlers.get(category)?.({
      id: 'e',
      timestamp: new Date(),
      source: { type: 'device', id: TV },
      category,
      data: { deviceId: TV },
    })
  }
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(500)
  await vi.advanceTimersByTimeAsync(0)
}

let addon: TestAddon
beforeEach(() => {
  vi.useFakeTimers()
  addon = new TestAddon()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a composed television is published once, with its full shape', () => {
  it('the boot with no media-player binding yet logs INFO with the device tag, not WARN', async () => {
    await addon.boot()
    expect(addon.lines.some((l) => l.level === 'warn')).toBe(false)
    const info = addon.lines.find((l) => l.msg.includes('no media-player binding yet'))
    expect(info?.tags).toEqual({ deviceId: TV })
  })

  it('bindings arriving with empty features publish nothing; the features then build once, in full', async () => {
    await addon.boot()
    addon.bindings = ['media-player']
    addon.emit(EventCategory.DeviceBindingsChanged)
    await settle()
    expect(addon.builds).toHaveLength(0)

    addon.features = ['media-player-input', 'media-player-speaker']
    addon.emit(EventCategory.DeviceMetaChanged)
    await settle()
    expect(addon.builds).toEqual([{ features: ['media-player-input', 'media-player-speaker'] }])
  })

  it('an exposed device with no built shape is attached, not rebuilt in place', async () => {
    await addon.boot()
    addon.bindings = ['media-player']
    addon.features = ['media-player-input']
    const spy = vi.spyOn(
      addon as unknown as { rebuildInPlace: () => Promise<void> },
      'rebuildInPlace',
    )
    addon.emit(EventCategory.DeviceBindingsChanged)
    await settle()
    expect(addon.builds).toHaveLength(1)
    expect(spy).not.toHaveBeenCalled()
  })
})
