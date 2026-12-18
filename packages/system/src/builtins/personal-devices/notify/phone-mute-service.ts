import {
  type CapCaller,
  groupFaceOf,
  groupMembersOf,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_SPECS,
  type PersonalDeviceMuteScope,
  type PersonalDeviceRef,
  type PersonalDeviceSetGroupMuteInput,
} from '@dominevo/types'
import { personalDeviceError } from '../personal-device-errors.js'
import { appTargetId } from './app-target-kind.js'
import type { PhoneMuteStore } from './phone-mutes.js'

/** A notifier group as the mute list reads it: its id, name and form values. */
export interface MuteGroupRow {
  readonly id: string
  readonly name: string
  readonly config: Readonly<Record<string, unknown>>
}

export interface PhoneMuteServicePorts {
  readonly mutes: Pick<PhoneMuteStore, 'readAt' | 'set'>
  /** Every notifier group; throws when the holder cannot answer. */
  readonly groups: () => Promise<readonly MuteGroupRow[]>
  /** The owner of the device, or null when there is no such device. */
  readonly ownerOf: (deviceId: number) => Promise<string | null>
}

interface Called {
  readonly caller: CapCaller
}

/**
 * What the app calls to mute a group or a category on ONE phone (planning#1259 S2.2). The caller
 * owns the phone or is an admin; the mute is the phone's, so another phone of the same person is
 * untouched.
 */
export class PhoneMuteService {
  constructor(private readonly ports: PhoneMuteServicePorts) {}

  private async gate(deviceId: number, caller: CapCaller): Promise<void> {
    const owner = await this.ports.ownerOf(deviceId)
    if (owner === null) throw personalDeviceError('not-found', deviceId)
    if (!caller.isAdmin && owner !== caller.userId) throw personalDeviceError('not-owner', deviceId)
  }

  async listMyGroups(input: PersonalDeviceRef & Called): Promise<PersonalDeviceMuteScope[]> {
    await this.gate(input.deviceId, input.caller)
    return this.scopesOf(input.deviceId)
  }

  private async scopesOf(deviceId: number): Promise<PersonalDeviceMuteScope[]> {
    const me = appTargetId(deviceId)
    const mine = (await this.ports.groups()).filter((group) =>
      groupMembersOf(group.config).members.some((member) => member.targetId === me),
    )
    const scopes: PersonalDeviceMuteScope[] = []
    for (const group of mine) {
      const face = groupFaceOf(group)
      scopes.push({
        scopeId: group.id,
        kind: 'group',
        name: group.name,
        ...(face === undefined ? {} : { face }),
        ...this.mutedOf(deviceId, group.id),
      })
    }
    for (const category of NOTIFICATION_CATEGORIES) {
      const spec = NOTIFICATION_CATEGORY_SPECS[category]
      scopes.push({
        scopeId: spec.id,
        kind: 'category',
        name: spec.label,
        ...this.mutedOf(deviceId, spec.id),
      })
    }
    return scopes
  }

  async setGroupMute(
    input: PersonalDeviceSetGroupMuteInput & Called,
  ): Promise<{ muted: boolean; mutedUntil: number | null }> {
    await this.gate(input.deviceId, input.caller)
    // Only a scope the phone lists can be muted; an unmute is always allowed, so a mute left on a
    // group that no longer exists can still be cleared.
    if (input.mute.mode !== 'off') {
      const scopes = await this.scopesOf(input.deviceId)
      if (!scopes.some((scope) => scope.scopeId === input.scopeId)) {
        throw personalDeviceError('scope-not-found', input.deviceId)
      }
    }
    const reading = await this.ports.mutes.set(input.deviceId, input.scopeId, input.mute)
    return { muted: reading.muted, mutedUntil: reading.until }
  }

  private mutedOf(
    deviceId: number,
    scopeId: string,
  ): { readonly muted: boolean; readonly mutedUntil: number | null } {
    const reading = this.ports.mutes.readAt(deviceId, scopeId)
    return { muted: reading.muted, mutedUntil: reading.until }
  }
}
