import { describe, expect, it, vi } from 'vitest'
import { DeviceType } from '@dominevo/types'
import type { AddonContext, IDeviceAdoptionProvider } from '@dominevo/types'
import { HaProviderAddon } from '../addon.js'
import {
  HA_ORPHAN_ENTITIES_DEVICE_ID,
  type HaDiscoveredDevice,
  type HaDiscoveredEntity,
} from '../ha-discovery-types.js'

/**
 * Groups in the adoption lists (planning#1528): a group is a row of the Devices list, adopted
 * through the standalone-entity path, under the identity that path always gave it.
 */

const BROKER_ID = 'ha_001'
const INTEGRATION_ID = 'int-abc'
const GROUP_ID = 'switch.all_pumps'
const NEW_DEVICE_ID = 31

function entity(entityId: string, extra: Partial<HaDiscoveredEntity> = {}): HaDiscoveredEntity {
  return {
    entityId,
    domain: 'switch',
    name: entityId,
    state: 'on',
    deviceClass: null,
    unitOfMeasurement: null,
    area: null,
    options: null,
    entityCategory: null,
    mappedTo: { deviceType: DeviceType.Switch, role: null, capabilities: ['switch'] },
    alreadyAdopted: false,
    adoptedCamDeviceId: null,
    ...extra,
  }
}

function haDevice(
  haDeviceId: string,
  name: string,
  entities: readonly HaDiscoveredEntity[],
): HaDiscoveredDevice {
  return {
    haDeviceId,
    name,
    area: null,
    manufacturer: null,
    model: null,
    swVersion: null,
    integration: null,
    entityCount: entities.length,
    entities,
    alreadyAdopted: false,
    adoptedCamDeviceId: null,
  }
}

const GROUP = entity(GROUP_ID, {
  name: 'All pumps',
  group: { members: ['switch.pump_a', 'switch.pump_b'] },
})

const INVENTORY: readonly HaDiscoveredDevice[] = [
  haDevice('dev-box', 'Relay box', [entity('switch.pump_a'), entity('switch.pump_b')]),
  haDevice(HA_ORPHAN_ENTITIES_DEVICE_ID, 'Standalone entities', [
    GROUP,
    entity('switch.helper_toggle', { name: 'Helper toggle' }),
    entity('switch.yaml_fans', {
      name: 'Yaml fans',
      unregistered: true,
      group: { members: ['switch.fan_a'] },
    }),
  ]),
]

interface RegisteredDevice {
  readonly id: number
  readonly stableId: string
  readonly parentDeviceId: number | null
  readonly config: Readonly<Record<string, unknown>>
}

function asDevice(row: RegisteredDevice) {
  return {
    id: row.id,
    stableId: row.stableId,
    parentDeviceId: row.parentDeviceId,
    config: {
      get: (key: string) => row.config[key],
      entries: () => Object.entries(row.config).map(([key, value]) => ({ key, value })),
    },
  }
}

function standaloneRow(id: number, entityId: string): RegisteredDevice {
  return {
    id,
    stableId: `ha:${BROKER_ID}:entity:${entityId}`,
    parentDeviceId: null,
    config: { system: 'homeassistant', brokerId: BROKER_ID, entityId, capabilities: ['switch'] },
  }
}

function childRow(id: number, entityId: string): RegisteredDevice {
  return { ...standaloneRow(id, entityId), stableId: `child:${entityId}`, parentDeviceId: 1 }
}

interface Harness {
  readonly provider: IDeviceAdoptionProvider
  readonly createDevice: ReturnType<typeof vi.fn>
  readonly kernelCreate: ReturnType<typeof vi.fn>
}

function makeHarness(registered: readonly RegisteredDevice[] = []): Harness {
  const createDevice = vi.fn(async () => ({ id: 99 }))
  const kernelCreate = vi.fn(async () => ({ id: NEW_DEVICE_ID }))
  const ctx = {
    id: 'provider-homeassistant',
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
    kernel: {
      localNodeId: 'hub',
      devices: {
        create: kernelCreate,
        getChildren: vi.fn(async () => []),
        getAll: vi.fn(async () => registered.map(asDevice)),
      },
    },
    api: {},
  } as unknown as AddonContext
  const addon = new HaProviderAddon()
  const internal = addon as unknown as {
    _ctx: AddonContext
    instances: { getResolved: (id: string) => Promise<{ name: string; brokerId: string }> }
    fetchHaDiscoveredDevices: (brokerId: string) => Promise<readonly HaDiscoveredDevice[]>
    createDevice: typeof createDevice
    buildAdoptionProvider: () => IDeviceAdoptionProvider
  }
  internal._ctx = ctx
  internal.instances = { getResolved: async () => ({ name: 'HA', brokerId: BROKER_ID }) }
  internal.fetchHaDiscoveredDevices = vi.fn(async () => INVENTORY)
  internal.createDevice = createDevice
  return { provider: internal.buildAdoptionProvider(), createDevice, kernelCreate }
}

async function listDevices(h: Harness, search?: string) {
  const res = await h.provider.listCandidates({
    integrationId: INTEGRATION_ID,
    page: 1,
    pageSize: 100,
    filter: 'devices',
    ...(search !== undefined ? { filterText: { search } } : {}),
  })
  return res.candidates
}

async function listEntities(h: Harness) {
  const res = await h.provider.listCandidates({
    integrationId: INTEGRATION_ID,
    page: 1,
    pageSize: 100,
    filter: 'entities',
  })
  return res.candidates
}

describe('groups in the Devices list', () => {
  it('lists a group as a row of its own, with its member count, next to the devices', async () => {
    const rows = await listDevices(makeHarness())
    expect(rows.map((c) => c.childNativeId)).toEqual(['dev-box', GROUP_ID, 'switch.yaml_fans'])
    const group = rows.find((c) => c.childNativeId === GROUP_ID)
    expect(group).toMatchObject({
      name: 'All pumps',
      type: DeviceType.Switch,
      alreadyAdopted: false,
      group: { memberCount: 2, allMembersAdopted: false },
    })
  })

  it('keeps device-less entities that are not groups out of the Devices list', async () => {
    const rows = await listDevices(makeHarness())
    expect(rows.some((c) => c.childNativeId === 'switch.helper_toggle')).toBe(false)
    expect(rows.some((c) => c.childNativeId === HA_ORPHAN_ENTITIES_DEVICE_ID)).toBe(false)
  })

  it('finds a group by its name or its entity id', async () => {
    const h = makeHarness()
    expect((await listDevices(h, 'all pumps')).map((c) => c.childNativeId)).toEqual([GROUP_ID])
    expect((await listDevices(h, 'all_pumps')).map((c) => c.childNativeId)).toEqual([GROUP_ID])
  })

  it('counts groups in the candidate count and answers getCandidate for one', async () => {
    const h = makeHarness()
    const status = await h.provider.refresh({ integrationId: INTEGRATION_ID })
    expect(status.candidateCount).toBe(3)
    const one = await h.provider.getCandidate({
      integrationId: INTEGRATION_ID,
      childNativeId: GROUP_ID,
    })
    expect(one?.group).toEqual({ memberCount: 2, allMembersAdopted: false })
  })

  it('flags a group without a registry row: its identity follows its name', async () => {
    const rows = await listDevices(makeHarness())
    expect(rows.find((c) => c.childNativeId === 'switch.yaml_fans')?.identityFollowsName).toBe(true)
    expect(rows.find((c) => c.childNativeId === GROUP_ID)?.identityFollowsName).toBeUndefined()
  })
})

describe('adopting a group from the Devices list', () => {
  it('goes through the standalone-entity path, under the entity stable id', async () => {
    const h = makeHarness()
    const res = await h.provider.adopt({
      integrationId: INTEGRATION_ID,
      childNativeIds: [GROUP_ID],
      filter: 'devices',
    })
    expect(res.adopted).toEqual([
      { childNativeId: GROUP_ID, parentDeviceId: NEW_DEVICE_ID, accessoryDeviceIds: [] },
    ])
    expect(h.createDevice).not.toHaveBeenCalled()
    expect(h.kernelCreate).toHaveBeenCalledOnce()
    expect(h.kernelCreate.mock.calls[0]?.[0]).toBe(`ha:${BROKER_ID}:entity:${GROUP_ID}`)
  })

  it('adopts a device and a group picked together, each on its own path', async () => {
    const h = makeHarness()
    const res = await h.provider.adopt({
      integrationId: INTEGRATION_ID,
      childNativeIds: ['dev-box', GROUP_ID],
    })
    expect(res.adopted.map((a) => a.childNativeId).sort()).toEqual([GROUP_ID, 'dev-box'].sort())
    expect(h.createDevice).toHaveBeenCalledOnce()
    expect(h.kernelCreate).toHaveBeenCalledOnce()
  })

  it('never sends a device-less entity that is not a group to the standalone path', async () => {
    const h = makeHarness()
    await h.provider
      .adopt({
        integrationId: INTEGRATION_ID,
        childNativeIds: ['switch.helper_toggle'],
        filter: 'devices',
      })
      .catch(() => undefined)
    expect(h.kernelCreate).not.toHaveBeenCalled()
  })
})

describe('a group that is already adopted', () => {
  it('is returned as it is when adopted again, alone or with a device, never created twice', async () => {
    const h = makeHarness([standaloneRow(12, GROUP_ID)])
    const alone = await h.provider.adopt({
      integrationId: INTEGRATION_ID,
      childNativeIds: [GROUP_ID],
      filter: 'devices',
    })
    expect(alone.adopted).toEqual([
      { childNativeId: GROUP_ID, parentDeviceId: 12, accessoryDeviceIds: [] },
    ])
    const mixed = await h.provider.adopt({
      integrationId: INTEGRATION_ID,
      childNativeIds: ['dev-box', GROUP_ID],
    })
    expect(mixed.adopted.find((a) => a.childNativeId === GROUP_ID)?.parentDeviceId).toBe(12)
    expect(h.kernelCreate).not.toHaveBeenCalled()
  })

  it('is marked adopted in BOTH lists, whichever list it was adopted from', async () => {
    const h = makeHarness([standaloneRow(12, GROUP_ID)])
    const inDevices = (await listDevices(h)).find((c) => c.childNativeId === GROUP_ID)
    const inEntities = (await listEntities(h)).find((c) => c.childNativeId === GROUP_ID)
    expect(inDevices).toMatchObject({ alreadyAdopted: true, adoptedDeviceId: 12 })
    expect(inEntities).toMatchObject({ alreadyAdopted: true, adoptedDeviceId: 12 })
  })
})

describe('a group whose members are all in the system', () => {
  it('says so when every member is a device here, standalone or under a container', async () => {
    const h = makeHarness([standaloneRow(20, 'switch.pump_a'), childRow(21, 'switch.pump_b')])
    const inDevices = (await listDevices(h)).find((c) => c.childNativeId === GROUP_ID)
    const inEntities = (await listEntities(h)).find((c) => c.childNativeId === GROUP_ID)
    expect(inDevices?.group).toEqual({ memberCount: 2, allMembersAdopted: true })
    expect(inEntities?.group).toEqual({ memberCount: 2, allMembersAdopted: true })
    // A hint, never a block: the group stays adoptable.
    expect(inDevices?.alreadyAdopted).toBe(false)
  })

  it('does not say so while one member is missing', async () => {
    const h = makeHarness([standaloneRow(20, 'switch.pump_a')])
    const group = (await listDevices(h)).find((c) => c.childNativeId === GROUP_ID)
    expect(group?.group).toEqual({ memberCount: 2, allMembersAdopted: false })
  })

  it('ignores a member adopted from another broker', async () => {
    const other = { ...standaloneRow(22, 'switch.pump_b') }
    const h = makeHarness([
      standaloneRow(20, 'switch.pump_a'),
      { ...other, config: { ...other.config, brokerId: 'ha_other' } },
    ])
    const group = (await listDevices(h)).find((c) => c.childNativeId === GROUP_ID)
    expect(group?.group?.allMembersAdopted).toBe(false)
  })
})
