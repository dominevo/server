/**
 * planning#1445: the provider's own wiring of the fold. Adoption stamps the actuator facts, the
 * `device-removal-hook` carries a folded child's settings, the manifest declares the cap, and
 * the whole sequence (facts write -> rebuild -> confirmation -> declare -> fold applied ->
 * child removed -> reload -> restart from the persisted row) runs on the REAL container
 * device, restore path and provider code.
 *
 * Faked, and only here: the kernel. Its register / `applyDerivedSpec` / fold application
 * (`runContainerFold`, the device-manager meta store) live in `packages/system`, which an
 * addon package never imports; `packages/system/.../container-fold.spec.ts` drives that side
 * with a fake provider that declares a fold. The CCU library is a facade stub.
 */
import { readFileSync } from 'node:fs'
import {
  type AddonContext,
  type ContainerFoldDeclaration,
  type ContainerFoldRecord,
  type DeviceConstructor,
  DeviceType,
  type IDevice,
  type IDeviceRemovalHookProvider,
  type SavedDevice,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { HomematicProviderAddon } from '../addon.js'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  INTEGRATION_ID,
  kindFixture,
  makeDeviceCtx,
  makeFacade,
  twoSwitchesFixture,
} from './hm-container-fold-harness.js'

const ACTUATOR_KEY = `act-${ACTUATOR_CHANNEL}`
const CONTAINER_ID = 100
const CHILD_ID = 101

interface CreatedConfig {
  readonly stableId: string
  readonly config: Record<string, unknown>
}

interface PersistedRow {
  readonly id: number
  readonly parentDeviceId: number | null
}

class WiringProbe extends HomematicProviderAddon {
  readonly created: CreatedConfig[] = []
  readonly createdClasses: DeviceConstructor<IDevice>[] = []
  readonly stores = new Map<number, Record<string, unknown>>()
  rows: readonly PersistedRow[] = []
  private readonly fakeCtx: AddonContext

  constructor() {
    super()
    const logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      child: () => logger,
      withTags: () => logger,
    }
    // Only what adoption and the hook touch; widened at this one boundary, as the restore spec does.
    this.fakeCtx = {
      id: 'provider-homematic',
      logger,
      kernel: {
        devices: {
          create: async (
            stableId: string,
            Class: DeviceConstructor<IDevice>,
            config: Record<string, unknown>,
          ) => {
            this.createdClasses.push(Class)
            this.created.push({ stableId, config })
            return { id: CONTAINER_ID, stableId }
          },
          getChildren: async () => [],
          getAll: async () => [],
        },
      },
      api: {
        deviceManager: {
          listPersistedByAddon: { query: async () => this.rows },
        },
      },
      settings: {
        readDeviceStore: async (deviceId: number) => this.stores.get(deviceId) ?? {},
        writeDeviceStore: async (deviceId: number, patch: Record<string, unknown>) => {
          this.stores.set(deviceId, { ...(this.stores.get(deviceId) ?? {}), ...patch })
        },
      },
    } as unknown as AddonContext
  }

  override get ctx(): AddonContext {
    return this.fakeCtx
  }

  adopt(name: string) {
    return this.adoptContainerDevice({ hmAddress: ADDRESS, integrationId: INTEGRATION_ID, name })
  }

  removalHook(): IDeviceRemovalHookProvider {
    return this.buildRemovalHook()
  }

  restore(rows: readonly SavedDevice[]) {
    return this.onRestoreDevices(rows)
  }
}

afterEach(() => {
  homematicFacades.set(INTEGRATION_ID, null)
})

describe('adoption stamps the actuator facts', () => {
  it('a device with one actuator is created with its facts', async () => {
    const fixture = kindFixture('cover')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const probe = new WiringProbe()
    await probe.adopt('Blind')
    const facts = probe.created[0]?.config['actuators']
    expect(facts).toEqual([
      expect.objectContaining({ key: ACTUATOR_KEY, channel: ACTUATOR_CHANNEL, kind: 'cover' }),
    ])
    // The read that stamped them is not a confirmation.
    expect(probe.created[0]?.config['actuatorsConfirmed']).toBeUndefined()
  })

  it('a device with two actuators is created without facts', async () => {
    const two = twoSwitchesFixture()
    homematicFacades.set(INTEGRATION_ID, makeFacade(two.device, two.entities).facade)
    const probe = new WiringProbe()
    await probe.adopt('Double relay')
    expect(probe.created[0]?.config).not.toHaveProperty('actuators')
  })

  it('a library that is down leaves the facts to the first activation', async () => {
    const probe = new WiringProbe()
    await probe.adopt('Blind')
    expect(probe.created[0]?.config).not.toHaveProperty('actuators')
  })
})

describe('the provider is a device-removal-hook owner', () => {
  it('declares the cap in its manifest', () => {
    const manifest = readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
    const parsed: unknown = JSON.parse(manifest)
    expect(JSON.stringify(parsed)).toContain('"device-removal-hook"')
  })

  it('carries the settings of the folded child through the provider stores', async () => {
    const probe = new WiringProbe()
    probe.rows = [
      { id: CONTAINER_ID, parentDeviceId: null },
      { id: CHILD_ID, parentDeviceId: CONTAINER_ID },
    ]
    probe.stores.set(CHILD_ID, { sensitivity: 3, label: 'child' })
    probe.stores.set(CONTAINER_ID, { label: 'parent' })
    const hook = probe.removalHook()
    if (hook.repointDeviceReferences === undefined) throw new Error('the hook cannot re-point')
    const result = await hook.repointDeviceReferences({
      fromDeviceId: CHILD_ID,
      toDeviceId: CONTAINER_ID,
      dryRun: false,
    })
    expect(result.read).toBe('ok')
    // The child's value moved, the container's own value was kept.
    expect(probe.stores.get(CONTAINER_ID)).toEqual({ sensitivity: 3, label: 'parent' })
  })
})

describe('the whole fold sequence, restart included', () => {
  interface Row {
    type: DeviceType
    config: Record<string, unknown>
    fold: ContainerFoldRecord | undefined
  }

  /** The kernel's rebuild: a fresh instance from the persisted row. */
  function build(row: Row, onApply: (patch: Record<string, unknown>) => Promise<void>) {
    const harness = makeDeviceCtx({
      id: CONTAINER_ID,
      stableId: `hm:${INTEGRATION_ID}:${ADDRESS}`,
      type: row.type,
      config: row.config,
      ...(row.fold !== undefined ? { fold: row.fold } : {}),
      onApplyDerived: async (_id, derived) => onApply(derived.config ?? {}),
    })
    return { device: new HmContainerDevice(harness.ctx), harness }
  }

  it('adopts, confirms by a second read, folds, and comes back from the persisted row', async () => {
    const fixture = kindFixture('switch')
    const handle = makeFacade(fixture.device, fixture.entities)
    homematicFacades.set(INTEGRATION_ID, handle.facade)

    // 1. adoption creates the row.
    const probe = new WiringProbe()
    await probe.adopt('Fold Device')
    const row: Row = {
      type: DeviceType.Container,
      config: { ...(probe.created[0]?.config ?? {}) },
      fold: undefined,
    }

    // 2. the provider activates the device; every config change rebuilds it, and each
    //    register asks the instance for its fold declaration.
    const registered: Array<ContainerFoldDeclaration | null> = []
    const live: HmContainerDevice[] = []
    const start = async (): Promise<void> => {
      const built = build(row, async (patch) => {
        row.config = { ...row.config, ...patch }
        await live[live.length - 1]?.removeDevice()
        await start()
      })
      live.push(built.device)
      registered.push(built.device.getContainerFold())
      await built.device.onActivate()
    }
    await start()

    // facts are there, a second read confirmed them, and only the LAST register declared it.
    expect(row.config['actuatorsConfirmed']).toBe(true)
    expect(registered.slice(0, -1).every((declared) => declared === null)).toBe(true)
    const declared = registered[registered.length - 1]
    expect(declared).toEqual({ type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY })
    expect(handle.listenerCount('valueChanged')).toBe(1)

    // 3. the kernel applies the fold: the type changes, appliedAt is stamped, the child goes.
    await live[live.length - 1]?.removeDevice()
    row.type = DeviceType.Switch
    if (declared === null || declared === undefined) throw new Error('no fold was declared')
    row.fold = { ...declared, appliedAt: 1 }

    // 4. RESTART: the provider restores the stored row, through its real restore path.
    const restored: SavedDevice = {
      id: CONTAINER_ID,
      stableId: `hm:${INTEGRATION_ID}:${ADDRESS}`,
      type: row.type,
      name: 'Fold Device',
      location: null,
      disabled: false,
      parentDeviceId: null,
      config: row.config,
    }
    const restoreProbe = new WiringProbe()
    await restoreProbe.restore([restored])
    expect(restoreProbe.createdClasses[0]).toBe(HmContainerDevice)

    const after = build(row, async () => undefined)
    expect(after.device.type).toBe(DeviceType.Switch)
    expect(after.harness.providers.has('switch')).toBe(true)
    await after.device.onActivate()
    expect(after.harness.derivedSpecs).toEqual([])
    expect(after.device.getContainerFold()).toEqual({
      type: DeviceType.Switch,
      primaryChildKey: ACTUATOR_KEY,
    })
    expect(after.device.getAccessoryChildren().map((spec) => spec.stableIdSuffix)).not.toContain(
      ACTUATOR_KEY,
    )
    await after.device.removeDevice()
  })
})
