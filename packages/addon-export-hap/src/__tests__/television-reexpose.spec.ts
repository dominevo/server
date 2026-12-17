/**
 * A Television's input identifiers survive a re-expose (planning#1315 review).
 *
 * The mapper saves identifiers while it BUILDS; the entry the addon writes after
 * the build used to be composed from the copy it carried in before it, and
 * overwrote what the build had just saved. These drive the real `exposeDevice`
 * path and the real `saveTelevisionSettings`; only the HAP build is faked, and
 * it does what the real mapper does: read the stored settings, plan the inputs,
 * save.
 */
import type { IScopedLogger } from '@dominevo/types'
import { Accessory } from '@homebridge/hap-nodejs'
import { describe, expect, it } from 'vitest'
import { boundaryFake } from './boundary-fake.js'
import { BridgeHost } from '../bridge-host.js'
import { BridgeInstance } from '../bridge-instance.js'
import type { ExposedConfigEntry, HapBridgeExportsBody } from '../hap-export-records.js'
import { ExportHapAddon } from '../hap-export.addon.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import {
  planInputs,
  type TelevisionSettings,
} from '../mappers/builders/television/television-inputs.js'
import { accessoryUuidFor } from '../mappers/kind.js'
import type { DeviceMapper } from '../mappers/types.js'

const TV = 77

function silent(): IScopedLogger {
  const noop = (): void => {}
  const self: IScopedLogger = {
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    child: () => self,
    withTags: () => self,
  }
  return self
}

class TestAddon extends ExportHapAddon {
  sources: string[] = ['HDMI 1']
  private readonly logger = silent()
  readonly inst = new BridgeInstance(
    HAP_DEFAULT_INSTANCE_ID,
    'Test bridge',
    { username: 'AA:BB:CC:DD:EE:FF', uuid: 'u', pincode: '031-45-154' },
    new BridgeHost({
      displayName: 'Test bridge',
      uuid: 'u',
      pincode: '031-45-154',
      logger: silent(),
    }),
    { name: 'HomeKit exposure', devices: [], actions: [] },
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
              name: 'Salotto',
              features: [],
              probed: true,
            }),
          },
        },
      },
      settings: { readDeviceStore: async () => ({}), writeDeviceStore: async () => {} },
      logger: this.logger,
      eventBus: { subscribe: () => () => {} },
      addDisposer: () => () => {},
    }
    return boundaryFake<ExportHapAddon['ctx']>(fake)
  }

  protected override async buildMapper(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
  ): Promise<DeviceMapper> {
    const plan = planInputs(this.sources, entry.settings?.television)
    if (plan.changed) await this.saveTelevisionSettings(inst, entry.deviceId, plan.settings)
    return {
      accessory: new Accessory(entry.displayName, accessoryUuidFor('television', TV, inst.id)),
      accessories: [],
      builtFrom: { caps: ['media-player'], role: null },
      dispose: async () => {},
    }
  }

  protected override async writeExposureNow(
    inst: BridgeInstance,
    next: HapBridgeExportsBody,
  ): Promise<void> {
    inst.exposure = next
  }

  expose(): Promise<void> {
    return this.exposeDevice(this.inst, String(TV))
  }

  save(settings: TelevisionSettings): Promise<void> {
    return this.saveTelevisionSettings(this.inst, String(TV), settings)
  }

  identifiers(): Record<string, number> {
    const inputs = this.inst.findEntry(TV)?.settings?.television?.inputs ?? {}
    return Object.fromEntries(Object.entries(inputs).map(([name, r]) => [name, r.identifier]))
  }
}

describe('a television entry across a re-expose', () => {
  it('assigns identifiers on the first expose, when the entry does not exist yet', async () => {
    const addon = new TestAddon()
    addon.sources = ['HDMI 1', 'HDMI 2']
    await addon.expose()
    expect(addon.identifiers()).toEqual({ 'HDMI 1': 1, 'HDMI 2': 2 })
  })

  it('keeps the stored identifiers and numbers a new source past them, never reusing one', async () => {
    const addon = new TestAddon()
    addon.sources = ['HDMI 1', 'HDMI 2']
    await addon.expose()
    addon.sources = ['HDMI 2']
    await addon.expose()
    expect(addon.identifiers()).toEqual({ 'HDMI 1': 1, 'HDMI 2': 2 })
    addon.sources = ['HDMI 2', 'Apple TV']
    await addon.expose()
    expect(addon.identifiers()).toEqual({ 'HDMI 1': 1, 'HDMI 2': 2, 'Apple TV': 3 })
  })

  it('two saves at once both land', async () => {
    const addon = new TestAddon()
    await addon.expose()
    const settings = (name: string) => ({ inputs: { [name]: { identifier: 9 } } })
    await Promise.all([addon.save(settings('A')), addon.save(settings('B'))])
    expect(Object.keys(addon.inst.findEntry(TV)?.settings?.television?.inputs ?? {})).toEqual(['B'])
  })
})
