import { describe, expect, it, vi } from 'vitest'
import type { HmChannel, HmDevice, HmGroup } from 'nodehomematic'
import { buildCcuHeatingHandlers } from '../ccu/ccu-heating-actions.js'
import type { CcuFacade } from '../ccu/ccu-facade.js'
import type { GroupCandidate, HeatingOverview } from '../ccu/ccu-schemas.js'
import { candidateRefusal, candidatesForEditor, parseRefusalCode } from '../ccu/heating-refusal.js'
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
  it('wall thermostats are flagged, and a second one is refused only while one is selected', async () => {
    const { overview } = await overviewOf([GROUP], [BWTH, STHD, ETRV])
    const candidates = forGroup(overview, 7) ?? []
    const second = byAddress(candidates, '000A0000000002:1')
    const valve = byAddress(candidates, '000A0000000003:1')
    expect(second?.wallThermostat).toBe(true)
    expect(valve?.wallThermostat).toBe(false)
    if (second === undefined || valve === undefined) throw new Error('candidates missing')
    // the group's own wall thermostat is selected: the second is blocked, a valve is not
    expect(candidateRefusal(candidates, ['000A0000000001:1'], second)).toEqual({
      kind: 'group-has-wall-thermostat',
    })
    expect(candidateRefusal(candidates, ['000A0000000001:1'], valve)).toBeNull()
    // swap: with the first one unselected the second is offered again
    expect(candidateRefusal(candidates, [], second)).toBeNull()
    expect(candidateRefusal(candidates, ['000A0000000002:1'], second)).toBeNull()
  })

  it('candidatesForEditor answers [] for a group id the overview does not know', async () => {
    const { overview } = await overviewOf([GROUP], [BWTH])
    const unknown = {
      id: 99,
      name: 'x',
      type: 'hmip.heating.group',
      typeLabel: null,
      deviceAddress: null,
      forbidSingleOperation: false,
      members: [],
    }
    expect(candidatesForEditor(overview, unknown, 'hmip.heating.group')).toEqual([])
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

  it('create refuses a BidCos channel in an HmIP group, before the CCU', async () => {
    const createGroup = vi.fn()
    const { handlers } = await overviewOf([], [BIDCOS_RT], { createGroup })
    await expect(
      handlers.createHeatingGroup({
        integrationId: 'hm_1',
        name: 'New',
        type: 'hmip.heating.group',
        members: ['NEQ0000005:1'],
        confirmed: true,
      }),
    ).rejects.toMatchObject({ refusal: { kind: 'interface-mismatch' } })
    expect(createGroup).not.toHaveBeenCalled()
  })

  it('create refuses an address that is not a heating channel', async () => {
    const createGroup = vi.fn()
    const { handlers } = await overviewOf([], [BWTH], { createGroup })
    await expect(
      handlers.createHeatingGroup({
        integrationId: 'hm_1',
        name: 'New',
        type: 'hmip.heating.group',
        members: ['NOPE:9'],
        confirmed: true,
      }),
    ).rejects.toThrow(/not a channel a heating group can take/)
    expect(createGroup).not.toHaveBeenCalled()
  })

  it('a refusal is logged once with the integration id and travels as a code the UI can parse', async () => {
    const { deps, logger } = fakeDeps({
      devices: () => [ETRV_OTHER],
      customEntities: () => [],
      groups: vi.fn().mockResolvedValue([OTHER_GROUP]),
      createGroup: vi.fn(),
    })
    const handlers = buildCcuHeatingHandlers(deps)
    const err = await handlers
      .createHeatingGroup({
        integrationId: 'hm_1',
        name: 'New',
        type: 'hmip.heating.group',
        members: ['000A0000000004:1'],
        confirmed: true,
      })
      .catch((e: unknown) => e)
    expect(parseRefusalCode(err instanceof Error ? err.message : '')).toEqual({
      address: '000A0000000004:1',
      refusal: { kind: 'member-of-other-group', groupId: 8, groupName: 'Hall' },
    })
    const warns = logger.lines.filter((l) => /member refused/.test(l.message))
    expect(warns).toHaveLength(1)
    expect(warns[0]?.extras?.meta).toMatchObject({ integrationId: 'hm_1' })
  })

  it('a legacy group whose members are no longer candidates saves unchanged', async () => {
    const legacy: HmGroup = {
      ...GROUP,
      members: [
        { address: '000A0000000001:1', type: 'WALLMOUNTED_THERMOSTAT' },
        { address: '000A0000000001:2', type: 'HEATING_CLIMATECONTROL_RECEIVER' },
        { address: 'NEQ0000005:1', type: 'CLIMATECONTROL_RT_TRANSCEIVER' },
      ],
    }
    const updateGroup = vi.fn().mockResolvedValue(legacy)
    const { handlers } = await overviewOf([legacy], [BWTH, BIDCOS_RT], { updateGroup })
    await handlers.updateHeatingGroup({
      integrationId: 'hm_1',
      id: 7,
      members: legacy.members.map((m) => m.address),
      confirmed: true,
    })
    expect(updateGroup).toHaveBeenCalledOnce()
  })

  it('a wall-thermostat swap is accepted, in any order, and both together are refused', async () => {
    const updateGroup = vi.fn().mockResolvedValue(GROUP)
    const { handlers } = await overviewOf([GROUP], [BWTH, STHD], { updateGroup })
    await handlers.updateHeatingGroup({
      integrationId: 'hm_1',
      id: 7,
      members: ['000A0000000002:1'],
      confirmed: true,
    })
    expect(updateGroup).toHaveBeenCalledOnce()
    for (const members of [
      ['000A0000000001:1', '000A0000000002:1'],
      ['000A0000000002:1', '000A0000000001:1'],
    ]) {
      await expect(
        handlers.updateHeatingGroup({ integrationId: 'hm_1', id: 7, members, confirmed: true }),
      ).rejects.toMatchObject({ refusal: { kind: 'group-has-wall-thermostat' } })
    }
    expect(updateGroup).toHaveBeenCalledOnce()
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
