/**
 * planning#1458: a Velux window container (a cover and its rain sensor) becomes the cover itself,
 * and the rain sensor stays its child. The specs drive the real classes and the provider's REAL
 * restore path, with no gateway connected.
 */
import {
  type AddonContext,
  type ContainerFoldRecord,
  type DeviceConstructor,
  type DeviceContext,
  DeviceFeature,
  DeviceType,
  type IDevice,
  type IDeviceRuntimeState,
  type SavedDevice,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { VeluxProviderAddon } from '../addon.js'
import { VeluxCoverDevice } from '../devices/velux-cover-device.js'
import { VeluxFoldedWindowDevice } from '../devices/velux-folded-window-device.js'
import { veluxProductClass } from '../devices/velux-product-class.js'
import { VeluxWindowDevice } from '../devices/velux-window-device.js'
import type { VeluxGatewayClient, VeluxNode } from '../velux-client-contract.js'
import { VeluxClientRegistry } from '../velux-client-registry.js'
import { veluxGateways } from '../velux-node-resolver.js'
import { RecordingLogger } from './recording-logger.js'

const STABLE_ID = 'velux:int-1:aabbccddeeff0011'
const FOLD: ContainerFoldRecord = { type: DeviceType.Cover, primaryChildKey: 'cover', appliedAt: 1 }
const NODE: VeluxNode = {
  nodeId: 3,
  serial: 'aabbccddeeff0011',
  name: 'Window',
  position: 40,
  targetPosition: 40,
  moving: false,
  coverClass: 'window',
  online: true,
  rainSensor: true,
  raining: false,
}

class StubClient implements VeluxGatewayClient {
  readonly sent: string[] = []
  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  listNodes(): readonly VeluxNode[] {
    return [NODE]
  }
  async readVersion(): Promise<string> {
    return '0.2.0.0.71.0'
  }
  async reboot(): Promise<void> {}
  open = async (nodeId: number) => {
    this.sent.push(`open ${nodeId}`)
  }
  close = async (nodeId: number) => {
    this.sent.push(`close ${nodeId}`)
  }
  stop = async (nodeId: number) => {
    this.sent.push(`stop ${nodeId}`)
  }
  setPosition = async (nodeId: number, position: number) => {
    this.sent.push(`setPosition ${nodeId} ${position}`)
  }
  onNodeChanged(): () => void {
    return () => undefined
  }
  onDisconnected(): () => void {
    return () => undefined
  }
}

interface CoverCommands {
  open(input: object): Promise<void>
  setPosition(input: { position: number }): Promise<void>
}

interface Built {
  readonly ctx: DeviceContext
  readonly caps: Map<string, unknown>
}

/** The kernel's DeviceContext is far wider than the devices read: the one documented spec boundary. */
function contextFor(type: DeviceType, fold?: ContainerFoldRecord): Built {
  let runtime: IDeviceRuntimeState | null = null
  const caps = new Map<string, unknown>()
  const ctx = {
    id: 5,
    stableId: STABLE_ID,
    parentDeviceId: null,
    deviceMeta: {
      id: 5,
      stableId: STABLE_ID,
      addonId: 'provider-velux',
      type,
      name: 'Window',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
      ...(fold !== undefined ? { fold } : {}),
    },
    persistedConfig: {
      integrationId: 'int-1',
      system: 'velux',
      nodeId: 3,
      serial: NODE.serial,
      nativeId: 'n1',
      coverClass: 'window',
    },
    initialRuntimeState: {},
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }, provider: unknown) => {
      caps.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger: new RecordingLogger(),
    api: {},
  } as unknown as DeviceContext
  return { ctx, caps }
}

async function liveGateway(): Promise<StubClient> {
  const client = new StubClient()
  const registry = new VeluxClientRegistry(new RecordingLogger(), { makeClient: () => client })
  await registry.upsert('int-1', 'KLF', { host: '10.0.0.5', password: 'x' })
  return client
}

afterEach(() => {
  veluxGateways.clear()
})

describe('the fold a Velux window declares', () => {
  it('declares its cover as the primary child, with no gateway connected', () => {
    const { ctx } = contextFor(DeviceType.Container)
    expect(new VeluxWindowDevice(ctx).getContainerFold()).toEqual({
      type: DeviceType.Cover,
      primaryChildKey: 'cover',
    })
  })

  it('keeps declaring the stored fold once it was applied', () => {
    const { ctx } = contextFor(DeviceType.Container, FOLD)
    expect(new VeluxWindowDevice(ctx).getContainerFold()).toEqual({
      type: DeviceType.Cover,
      primaryChildKey: 'cover',
    })
  })
})

describe('the class a Velux row is built with', () => {
  it('an unfolded container is the window container', () => {
    const { ctx } = contextFor(DeviceType.Container)
    expect(new veluxProductClass(ctx)).toBeInstanceOf(VeluxWindowDevice)
  })

  it('an unfolded cover is a plain cover, not a folded window', () => {
    const { ctx } = contextFor(DeviceType.Cover)
    const device = new veluxProductClass(ctx)
    expect(device).toBeInstanceOf(VeluxCoverDevice)
    expect(device).not.toBeInstanceOf(VeluxFoldedWindowDevice)
  })

  it('a folded row is the folded window, whether it still says container or already cover', () => {
    for (const type of [DeviceType.Container, DeviceType.Cover]) {
      const { ctx } = contextFor(type, FOLD)
      expect(new veluxProductClass(ctx)).toBeInstanceOf(VeluxFoldedWindowDevice)
    }
  })
})

describe('the folded window is the cover on the container row', () => {
  it('has the cover type, features, cap and a live command path', async () => {
    const client = await liveGateway()
    const { ctx, caps } = contextFor(DeviceType.Container, FOLD)
    const device = new VeluxFoldedWindowDevice(ctx)
    await device.onActivate()
    expect(device.type).toBe(DeviceType.Cover)
    expect(device.features).toEqual([DeviceFeature.CoverPositionable, DeviceFeature.CoverStoppable])
    const cover = caps.get('cover') as CoverCommands
    await cover.setPosition({ position: 20 })
    await cover.open({})
    expect(client.sent).toEqual(['setPosition 3 20', 'open 3'])
    expect(device.online).toBe(true)
  })

  it('is built with no gateway answer: offline, the cover cap still registered', () => {
    const { ctx, caps } = contextFor(DeviceType.Cover, FOLD)
    const device = new VeluxFoldedWindowDevice(ctx)
    expect(device.online).toBe(false)
    expect(caps.has('cover')).toBe(true)
  })

  it('keeps the rain sensor as its child and builds no child for the absorbed cover', () => {
    const { ctx } = contextFor(DeviceType.Cover, FOLD)
    const specs = new VeluxFoldedWindowDevice(ctx).getAccessoryChildren()
    expect(specs.map((spec) => spec.stableIdSuffix)).toEqual(['rain'])
  })

  it('declares the stored fold, frozen', () => {
    const { ctx } = contextFor(DeviceType.Cover, FOLD)
    expect(new VeluxFoldedWindowDevice(ctx).getContainerFold()).toEqual({
      type: DeviceType.Cover,
      primaryChildKey: 'cover',
    })
  })
})

interface Created {
  readonly stableId: string
  readonly Class: DeviceConstructor<IDevice>
}

class RestoreProbe extends VeluxProviderAddon {
  readonly created: Created[] = []
  private readonly fakeCtx: AddonContext

  constructor() {
    super()
    const created = this.created
    const logger = new RecordingLogger()
    // The restore touches `kernel.devices` and the logger only; widened at this one boundary.
    this.fakeCtx = {
      id: 'provider-velux',
      logger,
      kernel: {
        devices: {
          getAll: async () => [],
          create: async (stableId: string, Class: DeviceConstructor<IDevice>) => {
            created.push({ stableId, Class })
            return { id: 1, stableId }
          },
        },
      },
    } as unknown as AddonContext
  }

  override get ctx(): AddonContext {
    return this.fakeCtx
  }

  restore(rows: readonly SavedDevice[]): Promise<unknown> {
    return this.onRestoreDevices(rows)
  }
}

describe('Velux restore: a folded window is rebuilt before any gateway answer', () => {
  it('a cover-typed row of a folded window is rebuilt through the fold-aware class', async () => {
    const addon = new RestoreProbe()
    await addon.restore([
      {
        id: 100,
        stableId: STABLE_ID,
        type: DeviceType.Cover,
        name: 'Window',
        location: null,
        disabled: false,
        parentDeviceId: null,
        config: { integrationId: 'int-1', system: 'velux', nodeId: 3, serial: NODE.serial },
      },
    ])
    expect(addon.created).toEqual([{ stableId: STABLE_ID, Class: veluxProductClass }])
    const { ctx } = contextFor(DeviceType.Cover, FOLD)
    const first = addon.created[0]
    if (first === undefined) throw new Error('the restore created nothing')
    expect(new first.Class(ctx)).toBeInstanceOf(VeluxFoldedWindowDevice)
  })
})
