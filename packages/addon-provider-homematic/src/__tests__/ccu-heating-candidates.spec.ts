import { describe, expect, it, vi } from 'vitest'
import type { HmChannel, HmDevice, HmGroup } from 'nodehomematic'
import { buildCcuHeatingHandlers } from '../ccu/ccu-heating-actions.js'
import type { CcuFacade } from '../ccu/ccu-facade.js'
import type { GroupCandidate, HeatingOverview } from '../ccu/ccu-schemas.js'
import { fakeDeps } from './ccu-fake.js'

const HMIP_CLIMATE = 'HEATING_CLIMATECONTROL_TRANSCEIVER'

function climateDevice(address: string, type: string, name: string, channelType = HMIP_CLIMATE) {
  const channel: HmChannel = {
    address: `${address}:1`,
    index: 1,
    name: null,
    type: channelType,
    dataPoints: [],
  }
  const device: HmDevice = { address, type, name, channels: [channel] }
  return device
}

const BWTH = climateDevice('000A0000000001', 'HmIP-BWTH', 'Bathroom wall')
const STHD = climateDevice('000A0000000002', 'HmIP-STHD', 'Bedroom wall')
const ETRV = climateDevice('000A0000000003', 'HmIP-eTRV-2', 'Radiator')
const ETRV_OTHER = climateDevice('000A0000000004', 'HmIP-eTRV-2', 'Hall radiator')
const BIDCOS_RT = climateDevice(
  'NEQ0000005',
  'HM-CC-RT-DN',
  'Old radiator',
  'CLIMATECONTROL_RT_TRANSCEIVER',
)
const VIRTUAL = climateDevice('INT0000001', 'HmIP-HEATING', 'A group', HMIP_CLIMATE)

const GROUP: HmGroup = {
  id: 7,
  name: 'Bathroom',
  type: 'hmip.heating.group',
  typeLabel: 'Heating group',
  deviceAddress: 'INT0000001',
  forbidSingleOperation: false,
  members: [{ address: '000A0000000001:1', type: 'WALLMOUNTED_THERMOSTAT' }],
}
const OTHER_GROUP: HmGroup = {
  id: 8,
  name: 'Hall',
  type: 'hmip.heating.group',
  typeLabel: 'Heating group',
  deviceAddress: 'INT0000002',
  forbidSingleOperation: false,
  members: [{ address: '000A0000000004:1', type: HMIP_CLIMATE }],
}

async function overviewOf(groups: HmGroup[], devices: HmDevice[], facade: Partial<CcuFacade> = {}) {
  const { deps } = fakeDeps({
    devices: () => devices,
    customEntities: () => [],
    groups: vi.fn().mockResolvedValue(groups),
    ...facade,
  })
  const handlers = buildCcuHeatingHandlers(deps)
  const overview: HeatingOverview = await handlers.listHeatingGroups({
    integrationId: 'hm_1',
  })
  return { overview, handlers }
}

function byAddress(candidates: readonly GroupCandidate[] | undefined, address: string) {
  return candidates?.find((c) => c.address === address)
}

function forGroup(overview: HeatingOverview, id: number) {
  return overview.groupCandidates.find((g) => g.groupId === id)?.candidates
}

describe('heating group candidates', () => {
  it('a second wall thermostat is not assignable to a group that already has one', async () => {
    const { overview } = await overviewOf([GROUP], [BWTH, STHD, ETRV])
    const candidates = forGroup(overview, 7)
    expect(byAddress(candidates, '000A0000000002:1')).toMatchObject({
      assignable: false,
      reason: { kind: 'group-has-wall-thermostat' },
    })
    expect(byAddress(candidates, '000A0000000003:1')?.assignable).toBe(true)
  })

  it('the group own members stay assignable', async () => {
    const { overview } = await overviewOf([GROUP], [BWTH, STHD])
    expect(byAddress(forGroup(overview, 7), '000A0000000001:1')?.assignable).toBe(true)
  })

  it('a virtual group device is never a candidate', async () => {
    const { overview } = await overviewOf([GROUP], [BWTH, VIRTUAL])
    const all = [
      ...(forGroup(overview, 7) ?? []),
      ...overview.newGroupCandidates.flatMap((n) => n.candidates),
    ]
    expect(all.some((c) => c.address.startsWith('INT'))).toBe(false)
  })

  it('a member of another group is refused, naming that group', async () => {
    const { overview } = await overviewOf([GROUP, OTHER_GROUP], [BWTH, ETRV_OTHER])
    expect(byAddress(forGroup(overview, 7), '000A0000000004:1')).toMatchObject({
      assignable: false,
      reason: { kind: 'member-of-other-group', groupId: 8, groupName: 'Hall' },
    })
    expect(byAddress(forGroup(overview, 8), '000A0000000004:1')?.assignable).toBe(true)
  })

  it('interfaces do not mix, in either direction', async () => {
    const bidcosGroup: HmGroup = {
      ...GROUP,
      id: 9,
      name: 'Old',
      type: 'HomeMatic.heating',
      members: [{ address: 'NEQ0000005:1', type: 'CLIMATECONTROL_RT_TRANSCEIVER' }],
    }
    const { overview } = await overviewOf([GROUP, bidcosGroup], [BWTH, ETRV, BIDCOS_RT])
    expect(byAddress(forGroup(overview, 7), 'NEQ0000005:1')).toMatchObject({
      assignable: false,
      reason: { kind: 'interface-mismatch' },
    })
    expect(byAddress(forGroup(overview, 9), 'NEQ0000005:1')?.assignable).toBe(true)
    const fresh = overview.newGroupCandidates
    const hmip = fresh.find((n) => n.type === 'hmip.heating.group')?.candidates
    const bidcos = fresh.find((n) => n.type === 'HomeMatic.heating')?.candidates
    expect(byAddress(hmip, 'NEQ0000005:1')).toMatchObject({
      assignable: false,
      reason: { kind: 'interface-mismatch' },
    })
    expect(byAddress(bidcos, '000A0000000003:1')).toMatchObject({
      assignable: false,
      reason: { kind: 'interface-mismatch' },
    })
  })

  it('a new group has no members, so a wall thermostat is assignable there', async () => {
    const { overview } = await overviewOf([], [BWTH, STHD])
    const hmip = overview.newGroupCandidates.find((n) => n.type === 'hmip.heating.group')
    expect(hmip?.candidates.every((c) => c.assignable)).toBe(true)
  })
})

describe('group writes refuse a non-assignable member before the CCU', () => {
  it('create refuses a member of another group', async () => {
    const createGroup = vi.fn()
    const { handlers } = await overviewOf([OTHER_GROUP], [ETRV_OTHER], {
      createGroup,
    })
    await expect(
      handlers.createHeatingGroup({
        integrationId: 'hm_1',
        name: 'New',
        type: 'hmip.heating.group',
        members: ['000A0000000004:1'],
        confirmed: true,
      }),
    ).rejects.toMatchObject({
      refusal: { kind: 'member-of-other-group', groupId: 8 },
    })
    expect(createGroup).not.toHaveBeenCalled()
  })

  it('create refuses two wall thermostats in one group', async () => {
    const createGroup = vi.fn()
    const { handlers } = await overviewOf([], [BWTH, STHD], { createGroup })
    await expect(
      handlers.createHeatingGroup({
        integrationId: 'hm_1',
        name: 'New',
        type: 'hmip.heating.group',
        members: ['000A0000000001:1', '000A0000000002:1'],
        confirmed: true,
      }),
    ).rejects.toMatchObject({ refusal: { kind: 'group-has-wall-thermostat' } })
    expect(createGroup).not.toHaveBeenCalled()
  })

  it('update refuses a second wall thermostat but keeps the existing members', async () => {
    const updateGroup = vi.fn().mockResolvedValue(GROUP)
    const { handlers } = await overviewOf([GROUP], [BWTH, STHD, ETRV], {
      updateGroup,
    })
    await expect(
      handlers.updateHeatingGroup({
        integrationId: 'hm_1',
        id: 7,
        members: ['000A0000000001:1', '000A0000000002:1'],
        confirmed: true,
      }),
    ).rejects.toMatchObject({ refusal: { kind: 'group-has-wall-thermostat' } })
    expect(updateGroup).not.toHaveBeenCalled()
    await handlers.updateHeatingGroup({
      integrationId: 'hm_1',
      id: 7,
      members: ['000A0000000001:1', '000A0000000003:1'],
      confirmed: true,
    })
    expect(updateGroup).toHaveBeenCalledOnce()
  })
})
