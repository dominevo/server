import type { HmDevice, HmGroup } from 'nodehomematic'
import type { CcuFacade } from './ccu-facade.js'
import { HEATING_GROUP_TYPES, type CandidateRefusal, type GroupCandidate } from './ccu-schemas.js'

type HeatingGroupType = (typeof HEATING_GROUP_TYPES)[number]
type Interface = 'hmip' | 'bidcos'

/**
 * Channel types the CCU accepts as heating-group members: the climate channel
 * that both reports and is commanded (`*_TRANSCEIVER`: HmIP thermostats and
 * radiator valves `:1`, floor-heating actuators, the HomeMatic RT thermostat),
 * and the classic wall thermostat's `THERMALCONTROL_TRANSMIT`. The device's other
 * climate channels (`*_RECEIVER`, `*_TRANSMITTER`: link endpoints for the
 * shutter contact, key, floor sensor, boiler demand) are not members.
 */
const HEATING_GROUP_MEMBER =
  /^(?:HEATING_)?CLIMATECONTROL_(?:RT_|FLOOR_)?TRANSCEIVER$|^THERMALCONTROL_TRANSMIT$/

/** HmIP wall thermostats: a heating group takes exactly one as its temperature source. */
const HMIP_WALL_THERMOSTAT = /^HmIPW?-(?:B?WTH|STHD?)/i
/** The group-member type the CCU reports for a wall thermostat. */
const WALL_THERMOSTAT_MEMBER_TYPE = 'WALLMOUNTED_THERMOSTAT'
const VIRTUAL_DEVICE_PREFIX = 'INT'

/** A write refused because a member is not assignable; `refusal` is the typed reason. */
export class HeatingMemberRefusedError extends Error {
  readonly address: string
  readonly refusal: CandidateRefusal
  constructor(address: string, refusal: CandidateRefusal) {
    super(`Heating group member ${address} refused: ${refusal.kind}`)
    this.name = 'HeatingMemberRefusedError'
    this.address = address
    this.refusal = refusal
  }
}

export function deviceAddressOf(channelAddress: string): string {
  const colon = channelAddress.indexOf(':')
  return colon === -1 ? channelAddress : channelAddress.slice(0, colon)
}

export function isGroupType(value: string): value is HeatingGroupType {
  return HEATING_GROUP_TYPES.some((known) => known === value)
}

function interfaceOfGroup(type: string): Interface {
  return type === 'hmip.heating.group' ? 'hmip' : 'bidcos'
}

function interfaceOfDevice(device: HmDevice): Interface {
  return /^HmIP/i.test(device.type) ? 'hmip' : 'bidcos'
}

function isWallThermostat(device: HmDevice): boolean {
  return HMIP_WALL_THERMOSTAT.test(device.type)
}

interface Entry {
  readonly address: string
  readonly type: string
  readonly deviceName: string | null
  readonly interface: Interface
  readonly wall: boolean
}

function entriesOf(devices: readonly HmDevice[], groups: readonly HmGroup[]): Entry[] {
  const virtual = new Set(
    groups.flatMap((g) => (g.deviceAddress === null ? [] : [g.deviceAddress])),
  )
  const out: Entry[] = []
  for (const device of devices) {
    if (device.address.startsWith(VIRTUAL_DEVICE_PREFIX) || virtual.has(device.address)) continue
    for (const channel of device.channels) {
      if (channel.type === undefined || !HEATING_GROUP_MEMBER.test(channel.type)) continue
      out.push({
        address: channel.address,
        type: channel.type,
        deviceName: device.name ?? null,
        interface: interfaceOfDevice(device),
        wall: isWallThermostat(device),
      })
    }
  }
  return out
}

/**
 * The channels offered to ONE group of `groupType`. `current` is the group being edited (`null` for one
 * about to be created); `groups` is every group on the CCU. The group's own members stay assignable.
 */
export function candidatesFor(
  devices: readonly HmDevice[],
  groups: readonly HmGroup[],
  groupType: string,
  current: HmGroup | null,
): GroupCandidate[] {
  const entries = entriesOf(devices, groups)
  const own = new Set(current?.members.map((m) => m.address) ?? [])
  const owner = new Map<string, HmGroup>()
  for (const group of groups) {
    if (group.id === current?.id) continue
    for (const member of group.members) owner.set(member.address, group)
  }
  const wallByAddress = new Map(entries.map((e) => [e.address, e.wall]))
  const groupHasWall =
    current?.members.some(
      (m) => m.type === WALL_THERMOSTAT_MEMBER_TYPE || wallByAddress.get(m.address) === true,
    ) ?? false
  const want = interfaceOfGroup(groupType)
  return entries.map((entry): GroupCandidate => {
    const base = {
      address: entry.address,
      type: entry.type,
      deviceName: entry.deviceName,
    }
    if (own.has(entry.address)) return { ...base, assignable: true }
    const refusal = refusalOf(entry, want, owner.get(entry.address), groupHasWall)
    return refusal === null
      ? { ...base, assignable: true }
      : { ...base, assignable: false, reason: refusal }
  })
}

function refusalOf(
  entry: Entry,
  want: Interface,
  owner: HmGroup | undefined,
  groupHasWall: boolean,
): CandidateRefusal | null {
  if (entry.interface !== want) return { kind: 'interface-mismatch' }
  if (owner !== undefined) {
    return {
      kind: 'member-of-other-group',
      groupId: owner.id,
      groupName: owner.name,
    }
  }
  if (want === 'hmip' && entry.wall && groupHasWall) return { kind: 'group-has-wall-thermostat' }
  return null
}

/**
 * Refuse a member list the CCU would refuse, before any write. The members already in the group
 * pass (rule: an edit never strands what is there); two wall thermostats within the NEW list are refused.
 */
export async function assertMembersAssignable(
  facade: CcuFacade,
  groupType: string,
  current: HmGroup | null,
  members: readonly string[],
): Promise<void> {
  const devices = facade.devices()
  const groups = await facade.groups()
  const candidates = candidatesFor(devices, groups, groupType, current)
  const own = new Set(current?.members.map((m) => m.address) ?? [])
  let walls = 0
  const wallAddresses = new Set(
    devices.flatMap((d) => (isWallThermostat(d) ? d.channels.map((c) => c.address) : [])),
  )
  for (const address of members) {
    if (own.has(address)) {
      if (wallAddresses.has(address)) walls += 1
      continue
    }
    const candidate = candidates.find((c) => c.address === address)
    if (candidate === undefined) {
      throw new Error(`${address} is not a channel a heating group can take`)
    }
    if (!candidate.assignable) throw new HeatingMemberRefusedError(address, candidate.reason)
    if (wallAddresses.has(address)) walls += 1
    if (interfaceOfGroup(groupType) === 'hmip' && walls > 1) {
      throw new HeatingMemberRefusedError(address, {
        kind: 'group-has-wall-thermostat',
      })
    }
  }
}
