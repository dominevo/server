import {
  type CapCaller,
  type IScopedLogger,
  WALKIE_CODEC,
  WALKIE_FRAME_MS,
  WALKIE_PLANE_PREFIX,
  type WalkieDeviceForm,
  type WalkieOk,
  type WalkieRefusal,
  type WalkieReleaseInput,
  type WalkieSetDndInput,
  type WalkieSkip,
  type WalkieStartInput,
  type WalkieStartResult,
  type WalkieTarget,
  type WalkieTalkTarget,
  type WalkieTargetDevice,
  type WalkieTargetGroup,
  type WalkieTargetsInput,
  type WalkieTargetsResult,
  type WalkieUnavailableReason,
  type WalkieWake,
  deviceIdOfAppTarget,
  groupMembersOf,
} from '@dominevo/types'
import type { MuteGroupRow } from '../notify/phone-mute-service.js'
import type { WalkieSessions } from './walkie-sessions.js'
import type { WalkieWakeResult } from './walkie-wake.js'

interface Called {
  readonly caller: CapCaller
}

/** A personal device as the walkie plane sees it. A watch is woken through its phone's registration. */
export interface WalkieDevice {
  readonly deviceId: number
  readonly name: string
  readonly userId: string
  readonly form: WalkieDeviceForm
}

/** A camera the caller may view that has an `intercom` binding. */
export interface WalkieTalkCamera {
  readonly deviceId: number
  readonly name: string
  readonly online: boolean
}

export interface WalkieServicePorts {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly newToken: () => string
  readonly sessions: Pick<
    WalkieSessions,
    'open' | 'end' | 'get' | 'issueListenToken' | 'revokeListenToken'
  >
  readonly dnd: {
    isDnd(deviceId: number): boolean
    set(deviceId: number, dnd: boolean): Promise<void>
  }
  readonly waker: {
    canWake(deviceId: number): Promise<boolean>
    wake(deviceId: number, wake: WalkieWake): Promise<WalkieWakeResult>
  }
  /** The caller owns the device and runs as that installation; throws otherwise. */
  assertCaller(deviceId: number, installationId: string, caller: CapCaller): Promise<void>
  devices(): readonly WalkieDevice[]
  /** The cameras `caller` may view that are bound to `intercom`. */
  talkCameras(caller: CapCaller): Promise<readonly WalkieTalkCamera[]>
  ownerName(userId: string): Promise<string>
  groups(): Promise<readonly MuteGroupRow[]>
  /** Whether the hub serves the audio plane at all; without it nothing could carry a session. */
  planeAvailable(): boolean
  /** The https base of the hub for a phone away from home, or null. */
  planeBase(): Promise<string | null>
  /** The addon's id in the `/addon/<id>/…` path of its data planes. */
  readonly addonId: string
}

/** Who a start would wake, or why it cannot. */
type Resolved =
  | {
      readonly kind: 'ok'
      readonly receivers: readonly WalkieDevice[]
      readonly skipped: readonly WalkieSkip[]
      readonly groupName?: string
    }
  | { readonly kind: 'refused'; readonly refused: WalkieRefusal }

/**
 * The walkie-talkie calls of the app (planning#1305): who the caller may talk to, taking the
 * floor on a device or a group, giving it back, and a device's own do-not-disturb. Every refusal
 * and every skipped device is logged with its `deviceId`.
 */
export class WalkieService {
  constructor(private readonly ports: WalkieServicePorts) {}

  async targets(input: WalkieTargetsInput & Called): Promise<WalkieTargetsResult> {
    await this.ports.assertCaller(input.deviceId, input.installationId, input.caller)
    const devices: WalkieTargetDevice[] = []
    const owners = new Map<string, string>()
    for (const device of this.ports.devices()) {
      if (device.deviceId === input.deviceId) continue
      if (!owners.has(device.userId)) {
        owners.set(device.userId, await this.ports.ownerName(device.userId))
      }
      const reason = await this.unavailableReason(device.deviceId)
      devices.push({
        deviceId: device.deviceId,
        name: device.name,
        form: device.form,
        ownerName: owners.get(device.userId) ?? '',
        available: reason === null,
        ...(reason === null ? {} : { reason }),
      })
    }
    const groups: WalkieTargetGroup[] = []
    for (const group of await this.ports.groups()) {
      const members = this.membersOf(group, input.deviceId)
      if (members.length > 0) {
        groups.push({ groupId: group.id, name: group.name, memberCount: members.length })
      }
    }
    const talk: WalkieTalkTarget[] = (await this.ports.talkCameras(input.caller)).map((camera) => ({
      deviceId: camera.deviceId,
      name: camera.name,
      kind: 'camera',
      available: camera.online,
      ...(camera.online ? {} : { reason: 'offline' as const }),
    }))
    return { devices, groups, talk, dnd: this.ports.dnd.isDnd(input.deviceId) }
  }

  async start(input: WalkieStartInput & Called): Promise<WalkieStartResult> {
    await this.ports.assertCaller(input.deviceId, input.installationId, input.caller)
    const sender = this.ports.devices().find((device) => device.deviceId === input.deviceId)
    if (sender === undefined) return this.refuse(input.deviceId, input.target, 'no-target')
    if (!this.ports.planeAvailable()) {
      return this.refuse(input.deviceId, input.target, 'no-transport')
    }
    const resolved = await this.resolve(input.deviceId, input.target)
    if (resolved.kind === 'refused') {
      return this.refuse(input.deviceId, input.target, resolved.refused)
    }
    const opened = this.ports.sessions.open({
      sender: { deviceId: sender.deviceId, name: sender.name },
      target: input.target,
      receivers: resolved.receivers.map((device) => device.deviceId),
    })
    if (opened.kind === 'busy') return this.refuse(input.deviceId, input.target, 'busy')
    const { session } = opened
    const base = await this.ports.planeBase()
    const planeUrl = `${base === null ? '' : base.replace(/\/+$/, '')}/addon/${this.ports.addonId}/${WALKIE_PLANE_PREFIX}/${encodeURIComponent(session.id)}`
    if (base === null) {
      this.ports.logger.warn('walkie: no public address, the wake carries a hub-relative url', {
        tags: { deviceId: input.deviceId },
        meta: { sessionId: session.id },
      })
    }
    const skipped: WalkieSkip[] = [...resolved.skipped]
    const results = await Promise.all(
      resolved.receivers.map(async (receiver) => {
        const listenToken = this.ports.newToken()
        this.ports.sessions.issueListenToken(session.id, receiver.deviceId, listenToken)
        const wake: WalkieWake = {
          v: 1,
          kind: 'walkie',
          sessionId: session.id,
          from: { deviceId: sender.deviceId, name: sender.name },
          target:
            input.target.kind === 'device'
              ? { kind: 'device' }
              : {
                  kind: 'group',
                  groupId: input.target.groupId,
                  name: resolved.groupName ?? input.target.groupId,
                },
          listenUrl: `${planeUrl}/listen`,
          listenToken,
          codec: WALKIE_CODEC,
          frameMs: WALKIE_FRAME_MS,
          startedAt: session.startedAt,
        }
        return {
          receiver,
          listenToken,
          result: await this.ports.waker.wake(receiver.deviceId, wake),
        }
      }),
    )
    let woken = 0
    for (const { receiver, listenToken, result } of results) {
      if (result.status === 'woken') woken += 1
      else {
        // Nobody holds this token: it must not open a listener later.
        this.ports.sessions.revokeListenToken(session.id, listenToken)
        skipped.push({ deviceId: receiver.deviceId, reason: result.reason })
      }
    }
    if (woken === 0) {
      this.ports.sessions.end(session.id, 'released')
      for (const skip of skipped) this.logSkip(skip, session.id)
      const budget = skipped.every((skip) => skip.reason === 'rate-limited')
      return this.refuse(input.deviceId, input.target, budget ? 'unavailable' : 'no-transport')
    }
    for (const skip of skipped) this.logSkip(skip, session.id)
    return {
      ok: true,
      sessionId: session.id,
      sendUrl: `${planeUrl}/send`,
      codec: WALKIE_CODEC,
      frameMs: WALKIE_FRAME_MS,
      woken,
      skipped,
    }
  }

  async release(input: WalkieReleaseInput & Called): Promise<WalkieOk> {
    await this.ports.assertCaller(input.deviceId, input.installationId, input.caller)
    const session = this.ports.sessions.get(input.sessionId)
    if (session === null) return { ok: true }
    if (session.sender.deviceId !== input.deviceId) {
      this.ports.logger.warn('walkie release ignored: not the sender', {
        tags: { deviceId: input.deviceId },
        meta: { sessionId: input.sessionId },
      })
      return { ok: true }
    }
    this.ports.sessions.end(input.sessionId, 'released')
    return { ok: true }
  }

  async setDnd(input: WalkieSetDndInput & Called): Promise<WalkieOk> {
    await this.ports.assertCaller(input.deviceId, input.installationId, input.caller)
    await this.ports.dnd.set(input.deviceId, input.dnd)
    this.ports.logger.info('walkie do-not-disturb changed', {
      tags: { deviceId: input.deviceId },
      meta: { dnd: input.dnd },
    })
    return { ok: true }
  }

  private async unavailableReason(deviceId: number): Promise<WalkieUnavailableReason | null> {
    if (this.ports.dnd.isDnd(deviceId)) return 'dnd'
    return (await this.ports.waker.canWake(deviceId)) ? null : 'no-transport'
  }

  /** The personal devices a group names, minus the caller and what is not a walkie device. */
  private membersOf(group: MuteGroupRow, callerId: number): WalkieDevice[] {
    const known = new Map(this.ports.devices().map((device) => [device.deviceId, device]))
    const seen = new Set<number>()
    const out: WalkieDevice[] = []
    for (const member of groupMembersOf(group.config).members) {
      const deviceId = deviceIdOfAppTarget(member.targetId)
      if (deviceId === null || deviceId === callerId || seen.has(deviceId)) continue
      const device = known.get(deviceId)
      if (device === undefined) continue
      seen.add(deviceId)
      out.push(device)
    }
    return out
  }

  private async resolve(callerId: number, target: WalkieTarget): Promise<Resolved> {
    if (target.kind === 'device') {
      const device = this.ports
        .devices()
        .find((candidate) => candidate.deviceId === target.deviceId)
      if (device === undefined || device.deviceId === callerId) {
        return { kind: 'refused', refused: 'no-target' }
      }
      const reason = await this.unavailableReason(device.deviceId)
      if (reason === 'dnd') return { kind: 'refused', refused: 'unavailable' }
      if (reason === 'no-transport') return { kind: 'refused', refused: 'no-transport' }
      return { kind: 'ok', receivers: [device], skipped: [] }
    }
    const group = (await this.ports.groups()).find((row) => row.id === target.groupId)
    if (group === undefined) return { kind: 'refused', refused: 'no-target' }
    const members = this.membersOf(group, callerId)
    if (members.length === 0) return { kind: 'refused', refused: 'no-target' }
    const receivers: WalkieDevice[] = []
    const skipped: WalkieSkip[] = []
    for (const member of members) {
      const reason = await this.unavailableReason(member.deviceId)
      if (reason === null) receivers.push(member)
      else skipped.push({ deviceId: member.deviceId, reason })
    }
    if (receivers.length === 0) {
      const onlyTransport = skipped.every((skip) => skip.reason === 'no-transport')
      return { kind: 'refused', refused: onlyTransport ? 'no-transport' : 'unavailable' }
    }
    return { kind: 'ok', receivers, skipped, groupName: group.name }
  }

  private refuse(callerId: number, target: WalkieTarget, refused: WalkieRefusal): WalkieStartResult {
    this.ports.logger.info('walkie start refused', {
      tags: { deviceId: callerId },
      meta: {
        reason: refused,
        target: target.kind === 'device' ? `device:${target.deviceId}` : `group:${target.groupId}`,
      },
    })
    return { ok: false, refused }
  }

  private logSkip(skip: WalkieSkip, sessionId: string): void {
    this.ports.logger.info('walkie wake skipped', {
      tags: { deviceId: skip.deviceId },
      meta: { reason: skip.reason, sessionId },
    })
  }
}
