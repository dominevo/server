import {
  appTargetId,
  type CapCaller,
  type DeviceTokenMintResult,
  groupFaceOf,
  groupMembersOf,
  type IScopedLogger,
  isDeliveryRef,
  type PersonalDeviceExtensionCredential,
  type PersonalDeviceLiveProtocol,
  type PersonalDevicePushRelayInfo,
  type PersonalDevicePushResult,
  type PersonalDeviceRef,
  type PersonalDeviceRegisterPushInput,
  type PersonalDeviceSendSelfTestPushInput,
  type PersonalDeviceSendTestPushInput,
  type PersonalDeviceSendTestPushResult,
  type PersonalDeviceUnregisterPushResult,
  type PersonalDeviceUpdatePushInput,
  type TargetLateMedia,
} from '@dominevo/types'
import { personalDeviceError } from '../personal-device-errors.js'
import { closedNotificationOf } from './closed-notification.js'
import type { PushDeliveryStore } from './delivery-store.js'
import { EnvelopeKeyError, sealEnvelope } from './envelope-encryptor.js'
import { KeepInFrontHolds, type PushHold, pushRuleIdOf } from './keep-in-front-hold.js'
import { lateMediaOf, withoutUnaskedPending } from './late-media.js'
import type { NotifiedApp } from './notified-app.js'
import { signPushActionToken } from './push-action-token.js'
import {
  buildRelayPush,
  type CanonicalNotification,
  PayloadTooLargeError,
  type PushFace,
  pushFaceOf,
  type TypedActionAccess,
} from './push-payload.js'
import { isCallsOnly, type PushRegistrationBody } from './push-record-kinds.js'
import type { PushRegistrationStore } from './push-registration-store.js'
import { pushExpirationOf } from './push-ttl.js'
import type { RelayClient } from './relay-client.js'
import { SelfTestLimiter } from './self-test-limiter.js'
import {
  gatherTestMedia,
  reportTestMedia,
  type TestMediaProducer,
  type TestPushMediaAsk,
} from './test-push-media.js'

/** A typed action's capability lives at least this long, as long as a URL snooze button (1 h). */
const TYPED_ACTION_MIN_LIFE_SEC = 3600

/** A provider input carries the session the router injected; it is never in the wire schema. */
/** The registration fields a dead walkie token clears (the watch's key goes with its token). */
interface WalkieTokensCleared {
  readonly watchVoipToken?: null
  readonly watchPublicKeyJwk?: null
  readonly watchKeyFingerprint?: null
}

interface Called {
  readonly caller: CapCaller
}

/** What changed in a phone's push registration (the `personal-device.push-changed` event). */
export interface PushChange {
  readonly deviceId: number
  readonly change: 'registered' | 'updated' | 'lost' | 'revoked'
  readonly reason?: string
}

/** The live device, as far as push needs it. */
export interface PushDeviceView {
  readonly deviceId: number
  readonly installationId: string
  /** The app version of its last registration; empty when unknown (counts as an old app). */
  readonly appVersion: string
}

/** How long the hub's language stays in memory before a push starts the next read beside it. */
export const NEUTRAL_BODY_REFRESH_MS = 60_000

export interface PersonalPushPorts {
  readonly logger: IScopedLogger
  readonly store: Pick<
    PushRegistrationStore,
    'get' | 'getResolved' | 'put' | 'patch' | 'delete' | 'list'
  >
  readonly relay: Pick<RelayClient, 'send' | 'revoke'>
  /** The one relay the hub sends through (https); never supplied by a phone. */
  readonly relayBaseUrl: string
  /** The hub's anonymous id at the relay. */
  hubId(): Promise<string>
  device(deviceId: number): PushDeviceView | null
  ownerOf(deviceId: number): Promise<string | null>
  /** Whether this user is an administrator. */
  ownerIsAdmin(userId: string): Promise<boolean>
  emit(change: PushChange): void
  now(): number
  /** The neutral visible body in the hub's language, refreshed off the push path. Absent or failing: English. */
  neutralBody?(): Promise<string>
  /** The media of a test push, from the notification centre. Absent: every kind is refused. */
  readonly testMedia?: TestMediaProducer
  /** Keeps the full content of a trimmed push for its phone. Absent: a trimmed push is only trimmed. */
  readonly more?: {
    readonly store: PushDeliveryStore
    /** The hub's `publicEndpoint` base, or null; only an https hub address is used (typed actions post there). */
    baseUrl(): Promise<string | null>
  }
  /**
   * Typed push actions (planning#1263). `key` is the hub's HMAC key, or null while the keychain
   * cannot serve it. Absent: every action is a URL button.
   */
  readonly actions?: {
    key(): Promise<string | null>
  }
  /** The notifier groups a test push can be sent as. Absent: a `groupId` is refused. */
  readonly groups?: PersonalPushGroups
  /** The device credential of the native extensions. Absent: registration answers without one. */
  readonly credentials?: PersonalPushCredentials
  /**
   * Is this camera asleep (its on-demand stream is built only when someone asks, so a Live tap would
   * wake it)? `undefined` is unknown or not a camera; never a guess. Absent: `asleep` is never sent.
   */
  cameraAsleep?(deviceId: number): Promise<boolean | undefined>
}

/** A push never waits longer than this for the camera's sleep state: late is the same as unknown. */
export const CAMERA_ASLEEP_READ_MS = 1500

/**
 * The device credential of the phone's native extensions (planning#1285), issued and ended by
 * the hub: this addon never holds the signing key, it asks.
 */
export interface PersonalPushCredentials {
  /** The credential of one device, for its owner: a fresh token, or `fresh` when the live one holds. */
  mint(input: {
    readonly deviceId: number
    readonly ownerUserId: string
    readonly force: boolean
  }): Promise<DeviceTokenMintResult>
  /** End every credential of one device; how many were live. Throws to be retried. */
  revoke(deviceId: number): Promise<number>
}

/** What a group test push reads: one notifier group, as its instance row. Throws when the holder cannot answer. */
export interface PersonalPushGroups {
  get(groupId: string): Promise<{
    readonly id: string
    readonly name: string
    readonly config: Readonly<Record<string, unknown>>
  } | null>
}

/** What the owner gate of a self test that is not a push answered. */
export type SelfTestOwnerCheck = 'owner' | 'not-own-device' | 'installation-mismatch'

/** What the rate limit of a self test that is not a push answered. */
export type SelfTestGate =
  | { readonly kind: 'admitted' }
  | { readonly kind: 'rate-limited'; readonly retryAfter: number }

/** `PushSendResult` as the admin test method answers it. */
export function testPushResultOf(result: PushSendResult): PersonalDeviceSendTestPushResult {
  switch (result.status) {
    case 'sent':
      return { status: 'sent', trimmed: result.trimmed }
    case 'rate-limited':
      return {
        status: 'rate-limited',
        ...(result.retryAfter !== null ? { reason: `retry after ${result.retryAfter}s` } : {}),
      }
    case 'push-lost':
    case 'refused':
    case 'not-sendable':
    case 'failed':
      return { status: result.status, reason: result.reason }
    case 'no-registration':
    case 'relay-disabled':
      return { status: result.status }
  }
}

/** What a send to one phone did. Everything but `sent` is a drop, and was logged with its reason. */
export type PushSendResult =
  | { readonly status: 'sent'; readonly trimmed: boolean }
  | { readonly status: 'no-registration' }
  | { readonly status: 'push-lost'; readonly reason: string }
  | { readonly status: 'relay-disabled' }
  | { readonly status: 'rate-limited'; readonly retryAfter: number | null }
  | { readonly status: 'refused'; readonly reason: string }
  | {
      readonly status: 'not-sendable'
      readonly reason: 'key-invalid' | 'payload-too-large' | 'invalid-payload'
    }
  | {
      readonly status: 'failed'
      readonly reason: string
      /** The push certainly never left the hub (no name, refused, unreachable); absent = unknown. */
      readonly neverLeft?: true
    }

/** What the owner's test push says when the app sends no notification of its own. */
export const DEFAULT_SELF_TEST_NOTIFICATION: CanonicalNotification = {
  title: 'Dominevo',
  body: 'Test notification',
  format: 'text',
  priority: 3,
}

/** A removal that keeps failing is given up after this many attempts (the relay device is named in the log). */
export const MAX_REVOKE_ATTEMPTS = 5

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * A phone's push registration: the cap methods the app calls (`registerPush`, `updatePush`,
 * `unregisterPush`), the revoke the removal hook runs, and the send to one phone. The relay
 * credential is read only to send or revoke, and never reaches a log line or an event.
 */
/** A word of a newer app reads as `webrtc`, the default. */
function liveProtocolIn(value: string | undefined): PersonalDeviceLiveProtocol {
  return value === 'hub' || value === 'auto' ? value : 'webrtc'
}

/** What moving a duplicate's push registration onto the survivor did. */
export type PushMove = 'none' | 'already-moved' | 'moved' | 'kept-survivor'

export class PersonalPushService {
  /** The relay answers 404 while its feature flag is off: say so once per phone until a send succeeds. */
  private readonly relayDisabledLogged = new Set<number>()
  /** One registration changes at a time per device. */
  private readonly writes = new Map<number, Promise<undefined>>()
  private readonly selfTests = new SelfTestLimiter()
  private noMoreBaseLogged = false

  constructor(private readonly ports: PersonalPushPorts) {}

  /** What a phone needs before it registers at the relay: the relay address and the hub's anonymous id. */
  async relayInfo(): Promise<PersonalDevicePushRelayInfo> {
    return { relayBaseUrl: this.ports.relayBaseUrl, hubId: await this.ports.hubId() }
  }

  registerPush(input: PersonalDeviceRegisterPushInput & Called): Promise<PersonalDevicePushResult> {
    return this.serialised(input.deviceId, () => this.registerNow(input))
  }

  updatePush(input: PersonalDeviceUpdatePushInput & Called): Promise<PersonalDevicePushResult> {
    return this.serialised(input.deviceId, () => this.updateNow(input))
  }

  /** The live protocol this phone chose; `webrtc` for none. Throws when it cannot be read. */
  async liveProtocolOf(deviceId: number): Promise<PersonalDeviceLiveProtocol> {
    return liveProtocolIn((await this.ports.store.get(deviceId))?.liveProtocol)
  }

  /** Whether this phone is registered for calls only (D1337). Throws when it cannot be read. */
  async callsOnly(deviceId: number): Promise<boolean> {
    const row = await this.ports.store.get(deviceId)
    return row !== null && isCallsOnly(row)
  }

  /** The phones that get notifications: every registration but the ones for calls only. */
  async alertRegistrations(): Promise<readonly number[]> {
    return (await this.ports.store.list())
      .filter((row) => !isCallsOnly(row.body))
      .map((row) => row.deviceId)
  }

  /** Marks the calls-only phones of a list. A row that cannot be read is left unmarked. */
  async withCallsOnly<T extends { readonly deviceId: number }>(
    devices: readonly T[],
  ): Promise<(T & { readonly callsOnly?: true })[]> {
    return Promise.all(
      devices.map(async (device) => {
        try {
          return (await this.callsOnly(device.deviceId))
            ? { ...device, callsOnly: true as const }
            : device
        } catch (err: unknown) {
          this.ports.logger.warn('personal device push registration unreadable', {
            tags: { deviceId: device.deviceId },
            meta: { error: errorText(err) },
          })
          return device
        }
      }),
    )
  }

  unregisterPush(input: PersonalDeviceRef & Called): Promise<PersonalDeviceUnregisterPushResult> {
    return this.serialised(input.deviceId, () => this.unregisterNow(input))
  }

  /**
   * The removal hook: revoke the relay device and forget the row. 1 when a registration was
   * dropped, 0 when there was none. The row goes only after the relay answered (revoked, not
   * found, gone, or a credential it can never accept); a network error throws so the tombstone
   * reconcile retries.
   */
  async revokeForRemoval(deviceId: number): Promise<number> {
    return this.serialised(deviceId, async () => {
      this.selfTests.forget(deviceId)
      // The device credential ends with the device, whether or not a push row is left (D865):
      // a hub error throws, so the tombstone reconcile retries.
      await this.ports.credentials?.revoke(deviceId)
      const row = await this.ports.store.getResolved(deviceId)
      if (row === null) {
        const orphan = await this.ports.store.get(deviceId)
        if (orphan === null) return 0
        // The credential is gone from the keychain: nothing can revoke it, forget the row.
        this.ports.logger.warn('personal device push row dropped: its credential is missing', {
          tags: { deviceId },
        })
        await this.ports.store.delete(deviceId)
        return 1
      }
      await this.revokeAndForget(deviceId, row.body, row.sendCredential, 'device-removed')
      return 1
    })
  }

  /**
   * A duplicate phone record is being folded into the survivor (planning#1301): the survivor must
   * hold a working registration BEFORE the duplicate goes. The duplicate's row is copied onto the
   * survivor when it is the one the phone registered last (or the survivor's is lost), and the
   * survivor's older relay device is revoked with its own credential. The duplicate's row stays until
   * `finishMove`: an interruption between the two leaves both rows, and the next call is
   * `already-moved`. Nothing here revokes the relay device the survivor now uses.
   */
  async moveRegistration(from: number, to: number): Promise<PushMove> {
    return this.serialised(to, () => this.serialised(from, () => this.moveNow(from, to)))
  }

  /** The move held and the references moved: drop the duplicate's row, never revoking the shared relay device. */
  async finishMove(from: number, to: number): Promise<void> {
    return this.serialised(to, () =>
      this.serialised(from, async () => {
        const moved = await this.ports.store.get(from)
        const kept = await this.ports.store.get(to)
        if (moved === null || kept === null || moved.relayDeviceId !== kept.relayDeviceId) return
        this.selfTests.forget(from)
        await this.forget(from, 'moved', 'merged')
        this.ports.logger.info(
          'personal device push registration moved onto the surviving record',
          {
            tags: { deviceId: from },
            meta: { survivorDeviceId: to, relayDeviceId: kept.relayDeviceId },
          },
        )
      }),
    )
  }

  private async moveNow(from: number, to: number): Promise<PushMove> {
    const source = await this.ports.store.getResolved(from)
    if (source === null) return 'none'
    const target = await this.ports.store.getResolved(to)
    if (target !== null && target.body.relayDeviceId === source.body.relayDeviceId) {
      return 'already-moved'
    }
    const targetUsable = target !== null && target.body.state === 'active'
    const sourceUsable = source.body.state === 'active'
    const survivorNewer = targetUsable && target.body.updatedAt >= source.body.updatedAt
    if (!sourceUsable || survivorNewer) {
      this.ports.logger.info(
        'personal device push move: the surviving record keeps its own registration',
        {
          tags: { deviceId: from },
          meta: { survivorDeviceId: to },
        },
      )
      return 'kept-survivor'
    }
    await this.ports.store.put(to, {
      ...source.body,
      sendCredential: source.sendCredential,
      registeredAt: target?.body.registeredAt ?? source.body.registeredAt,
      updatedAt: this.ports.now(),
    })
    this.ports.emit({ deviceId: to, change: 'registered' })
    if (target !== null) await this.revokeReplaced(to, target.body, target.sendCredential)
    return 'moved'
  }

  /**
   * Seal and send one notification to one phone. Never throws for a relay answer.
   *
   * Nothing in production calls this yet, on purpose: P2 ships the registration and the relay
   * client; routing a notification rule's output here is a later slice.
   */
  /**
   * The admin test push: one notification to one phone, answered as the cap's result. Camera
   * media is for the phone's owner, so it follows what that owner may see.
   */
  async sendTest(
    input: PersonalDeviceSendTestPushInput,
  ): Promise<PersonalDeviceSendTestPushResult> {
    const ask = {
      deviceId: input.deviceId,
      kinds: input.mediaKinds ?? [],
      cameraDeviceId: input.cameraDeviceId ?? null,
    }
    const audience =
      ask.kinds.length === 0 || ask.cameraDeviceId === null
        ? {}
        : await this.testMediaAudience(input.deviceId)
    return this.sendTestWithMedia(input.deviceId, input.notification, { ...ask, ...audience })
  }

  /**
   * Who the media of an admin test is for: the owner of the tested phone. No readable owner
   * withholds it; an owner not known to be an administrator is named as the audience, so the
   * notification centre applies its access check; an administrator needs none and is only
   * named as the user the media is delivered to.
   */
  private async testMediaAudience(
    deviceId: number,
  ): Promise<Pick<TestPushMediaAsk, 'audienceUserId' | 'liveUserId' | 'withheld'>> {
    let owner: string | null = null
    let error: string | undefined
    try {
      owner = await this.ports.ownerOf(deviceId)
    } catch (err: unknown) {
      error = errorText(err)
    }
    if (owner === null) {
      this.ports.logger.warn('test push media withheld: the phone has no readable owner', {
        tags: { deviceId },
        meta: error === undefined ? {} : { error },
      })
      return { withheld: 'no-access' }
    }
    try {
      if (await this.ports.ownerIsAdmin(owner)) return { liveUserId: owner }
    } catch (err: unknown) {
      this.ports.logger.warn('test push media: the owner role could not be read', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
    }
    return { audienceUserId: owner }
  }

  /**
   * One test push, with the media it asks for attached as links. Without kinds this is the
   * plain send and its answer, and nothing is asked of the producer. With kinds the push
   * goes out with whatever was produced (the text alone when nothing was) and the answer
   * lists every kind.
   */
  private async sendTestWithMedia(
    deviceId: number,
    notification: CanonicalNotification,
    ask: TestPushMediaAsk,
    face?: PushFace,
  ): Promise<PersonalDeviceSendTestPushResult> {
    if (ask.kinds.length === 0) {
      return testPushResultOf(await this.send(deviceId, notification, face))
    }
    const gathered = await gatherTestMedia(this.ports, ask)
    const withMedia: CanonicalNotification =
      gathered.attachments.length === 0
        ? notification
        : {
            ...notification,
            attachments: [...(notification.attachments ?? []), ...gathered.attachments],
          }
    const sent = await this.send(deviceId, withMedia, face)
    // The shrink drops every attachment at once, so a trimmed push carries none of the links.
    const fate = sent.status !== 'sent' ? 'not-sent' : sent.trimmed ? 'trimmed' : 'attached'
    return {
      ...testPushResultOf(sent),
      media: reportTestMedia(this.ports, ask, gathered, fate),
    }
  }

  /**
   * The owner's test push to their own phone: `sendTest` behind the owner gate (and the
   * installation, when the app names it) and a per user and device rate limit. A refused call
   * throws; a send that did not go out is answered in the result, as the admin test does.
   * Media is asked for only after both gates passed, and only for the owner as audience.
   */
  async sendSelfTest(
    input: PersonalDeviceSendSelfTestPushInput & Called,
  ): Promise<PersonalDeviceSendTestPushResult> {
    const deviceId = input.deviceId
    const device = await this.ownedDevice(deviceId, input.caller)
    if (input.installationId !== undefined) this.assertInstallation(device, input.installationId)
    // Before the rate limit: its slots are shared with the test call, which such a phone can use.
    if (await this.callsOnly(deviceId)) {
      this.ports.logger.warn('personal device self test push refused: this phone gets calls only', {
        tags: { deviceId },
        meta: { reason: 'calls-only' },
      })
      return { status: 'refused', reason: 'calls-only' }
    }
    const notification = input.notification ?? DEFAULT_SELF_TEST_NOTIFICATION
    // A refused group is refused before the rate limit counts the ask.
    const face =
      input.groupId === undefined
        ? undefined
        : await this.testGroupFace(deviceId, input.groupId, input.caller)
    const admission = this.selfTests.admit(input.caller.userId, deviceId, this.ports.now())
    if (!admission.allowed) {
      const retryAfter = Math.ceil(admission.retryAfterMs / 1000)
      this.ports.logger.warn('personal device self test push refused: rate limit', {
        tags: { deviceId },
        meta: { retryAfter },
      })
      throw personalDeviceError('rate-limited', deviceId, retryAfter)
    }
    const ask = {
      deviceId,
      kinds: input.mediaKinds ?? [],
      cameraDeviceId: input.cameraDeviceId ?? null,
      // The media is the owner's to see or not: an admin owner needs no check.
      ...(input.caller.isAdmin ? {} : { audienceUserId: input.caller.userId }),
      // A live view opens for the asker, admin or not.
      liveUserId: input.caller.userId,
    }
    return this.sendTestWithMedia(deviceId, notification, ask, face)
  }

  /**
   * The face a real post of this group would wear (its name, icon and colour), or `group-not-found`
   * when the group does not exist or the caller may not use it: an administrator may test any group,
   * anyone else only one this phone is a member of. A group that chose no look has no face: the
   * plain test goes out.
   */
  private async testGroupFace(
    deviceId: number,
    groupId: string,
    caller: CapCaller,
  ): Promise<PushFace | undefined> {
    const groups = this.ports.groups
    const group = groups === undefined ? null : await groups.get(groupId)
    const reached =
      group !== null &&
      (caller.isAdmin ||
        groupMembersOf(group.config).members.some(
          (member) => member.targetId === appTargetId(deviceId),
        ))
    if (group === null || !reached) {
      this.ports.logger.warn('personal device self test push refused: group not usable', {
        tags: { deviceId },
        meta: { groupId },
      })
      throw personalDeviceError('group-not-found', deviceId)
    }
    const face = groupFaceOf(group)
    return face === undefined ? undefined : pushFaceOf(face)
  }

  /**
   * The owner gate of a self test that is not a push (the test call), answered as a value
   * instead of thrown. Spends nothing: the rate limit is {@link admitSelfTest}.
   */
  async checkSelfTestOwner(
    deviceId: number,
    caller: CapCaller,
    installationId?: string,
  ): Promise<SelfTestOwnerCheck> {
    const device = this.ports.device(deviceId)
    if (device === null || (await this.ports.ownerOf(deviceId)) !== caller.userId) {
      this.ports.logger.warn('personal device self test refused: not the owner', {
        tags: { deviceId },
      })
      return 'not-own-device'
    }
    if (installationId !== undefined && device.installationId !== installationId) {
      this.ports.logger.warn('personal device self test refused: another installation', {
        tags: { deviceId },
      })
      return 'installation-mismatch'
    }
    return 'owner'
  }

  /**
   * Whether the phone is the caller's and runs as this installation, as a value: the question of
   * `callPass`, which answers one refusal for either. Throws when it cannot be read.
   */
  async isOwnInstallation(
    deviceId: number,
    installationId: string,
    caller: CapCaller,
  ): Promise<boolean> {
    const device = this.ports.device(deviceId)
    if (device === null || device.installationId !== installationId) return false
    return (await this.ports.ownerOf(deviceId)) === caller.userId
  }

  /** Spend one slot of the self test rate limit: the SAME bucket as `sendSelfTest`. */
  admitSelfTest(deviceId: number, caller: CapCaller): SelfTestGate {
    const admission = this.selfTests.admit(caller.userId, deviceId, this.ports.now())
    if (admission.allowed) return { kind: 'admitted' }
    const retryAfter = Math.ceil(admission.retryAfterMs / 1000)
    this.ports.logger.warn('personal device self test refused: rate limit', {
      tags: { deviceId },
      meta: { retryAfter },
    })
    return { kind: 'rate-limited', retryAfter }
  }

  /**
   * The capability and hub of a phone that answers typed actions, or null: the notification has
   * no typed action or no delivery id, there is no https hub address, no owner, or the key is
   * unavailable. Null means the typed buttons ride as rule buttons by code when they have one;
   * the reason is logged only when a typed action was lost to it.
   */
  private async typedAccess(
    deviceId: number,
    notification: CanonicalNotification,
    hub: string | null,
  ): Promise<{ readonly access: TypedActionAccess } | null> {
    const actions = this.ports.actions
    const deliveryRef = notification.deliveryRef
    if (actions === undefined || deliveryRef === undefined) return null
    if (!(notification.actions ?? []).some((action) => action.typed !== undefined)) return null
    const fallback = (reason: string): null => {
      this.ports.logger.info('personal device push: typed actions sent as rule buttons', {
        tags: { deviceId },
        meta: { reason },
      })
      return null
    }
    if (hub === null) return fallback('no-hub-address')
    const owner = await this.ports.ownerOf(deviceId)
    if (owner === null) return fallback('no-owner')
    const key = await actions.key()
    if (key === null) return fallback('no-key')
    const nowMs = this.ports.now()
    // The URL buttons live an hour; a typed action is never shorter than that.
    const expiresAtSec = Math.max(
      pushExpirationOf(notification, nowMs),
      Math.floor(nowMs / 1000) + TYPED_ACTION_MIN_LIFE_SEC,
    )
    return {
      access: {
        hub,
        k: signPushActionToken(key, { n: deliveryRef, userId: owner, deviceId, expiresAtSec }),
      },
    }
  }

  /**
   * The hub origin a phone fetches parked content from: the `publicEndpoint` role (the one
   * attachments and artifact links use) when it is an https address. Logged once while none is
   * usable.
   */
  private async moreBase(deviceId: number): Promise<string | null> {
    const more = this.ports.more
    if (more === undefined) return null
    let raw: string | null = null
    try {
      raw = await more.baseUrl()
    } catch (err: unknown) {
      this.ports.logger.warn(
        `personal device push: notification address unreadable: ${errorText(err)}`,
        { tags: { deviceId } },
      )
    }
    let origin: string | null = null
    if (raw !== null) {
      try {
        const url = new URL(raw)
        origin = url.protocol === 'https:' ? url.origin : null
      } catch {
        origin = null
      }
    }
    if (origin === null && !this.noMoreBaseLogged) {
      this.noMoreBaseLogged = true
      this.ports.logger.info(
        'personal device push: no public endpoint is set on the Network page; typed actions cannot reach the hub',
        { tags: { deviceId } },
      )
    }
    if (origin !== null) this.noMoreBaseLogged = false
    return origin
  }

  private neutralBodyText: string | undefined
  private neutralBodyReadAt: number | null = null

  /**
   * The neutral banner body in the hub's language, from memory. A push never waits on this read: it
   * answers with what the last refresh found (nothing yet: the English default), and a due refresh
   * runs beside the push, at most once per window (a read that hangs is simply asked again later). A failed or slow
   * refresh changes nothing and is logged (D49).
   */
  private neutralBodyOf(phoneDeviceId: number): string | undefined {
    const read = this.ports.neutralBody
    if (read === undefined) return undefined
    const nowMs = this.ports.now()
    const due =
      this.neutralBodyReadAt === null || nowMs - this.neutralBodyReadAt >= NEUTRAL_BODY_REFRESH_MS
    if (due) {
      this.neutralBodyReadAt = nowMs
      void read
        .call(this.ports)
        .then((text) => {
          this.neutralBodyText = text
        })
        .catch((err: unknown) => {
          this.ports.logger.warn(
            'personal device push: the neutral banner text is unreadable, the last one (or English) stays',
            {
              tags: { deviceId: phoneDeviceId },
              meta: { error: err instanceof Error ? err.message : String(err) },
            },
          )
        })
    }
    return this.neutralBodyText
  }

  /**
   * The camera's sleep state for a push about it. A failed or late read says nothing (the push goes
   * without `asleep`), and the miss is logged against the camera: a push never waits on it (D49).
   */
  private async asleepOf(
    phoneDeviceId: number,
    notification: CanonicalNotification,
  ): Promise<boolean | undefined> {
    const read = this.ports.cameraAsleep
    const cameraId = notification.deviceId
    if (read === undefined || cameraId === undefined) return undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    try {
      const answer = await Promise.race([
        read.call(this.ports, cameraId),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true
            resolve(undefined)
          }, CAMERA_ASLEEP_READ_MS)
        }),
      ])
      if (timedOut) {
        this.ports.logger.info('personal device push: the camera sleep state is unknown', {
          tags: { deviceId: cameraId },
          meta: { phoneDeviceId, reason: 'timeout', waitedMs: CAMERA_ASLEEP_READ_MS },
        })
      }
      return answer
    } catch (err: unknown) {
      this.ports.logger.info('personal device push: the camera sleep state is unknown', {
        tags: { deviceId: cameraId },
        meta: { phoneDeviceId, error: errorText(err) },
      })
      return undefined
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  private readonly keptInFront = new KeepInFrontHolds()

  /** What the app of a registered phone does with media still being made; undefined = it waits. */
  async lateMediaOf(deviceId: number): Promise<TargetLateMedia | undefined> {
    const row = await this.ports.store.get(deviceId)
    return row === null ? undefined : lateMediaOf(this.appOf(deviceId, row.platform))
  }

  private appOf(deviceId: number, platform: string): NotifiedApp {
    return { platform, appVersion: this.ports.device(deviceId)?.appVersion ?? '' }
  }

  /** Filed under the camera it is about, as {@link asleepOf} does; under the phone when there is none. */
  private logQuieted(
    phoneDeviceId: number,
    notification: CanonicalNotification,
    hold: PushHold,
  ): void {
    const about = notification.deviceId
    // 0 is how the centre says "no device".
    const deviceId = about !== undefined && about > 0 ? about : phoneDeviceId
    this.ports.logger.info(
      'personal device push made quiet: another notification is kept in front',
      {
        tags: { deviceId },
        meta: {
          phoneDeviceId,
          ruleId: pushRuleIdOf(notification),
          heldRuleId: hold.ruleId,
          leftMs: hold.untilMs - this.ports.now(),
        },
      },
    )
  }

  async send(
    deviceId: number,
    notification: CanonicalNotification,
    face?: PushFace,
  ): Promise<PushSendResult> {
    const row = await this.ports.store.getResolved(deviceId)
    if (row === null) {
      this.ports.logger.warn('personal device push dropped: no push registration', {
        tags: { deviceId },
      })
      return { status: 'no-registration' }
    }
    if (row.body.state === 'lost') {
      this.ports.logger.warn('personal device push dropped: push was lost', {
        tags: { deviceId },
        meta: { reason: row.body.lostReason ?? 'unknown' },
      })
      return { status: 'push-lost', reason: row.body.lostReason ?? 'unknown' }
    }
    if (isCallsOnly(row.body)) {
      this.ports.logger.warn('personal device push dropped: this phone gets calls only', {
        tags: { deviceId },
        meta: { reason: 'calls-only' },
      })
      return { status: 'refused', reason: 'calls-only' }
    }
    // A per-phone push wears a sender identity ONLY when the caller passed one (a notification
    // group's face). Without it the phone shows the app icon and a plain title: a category fallback
    // made the phone fill the missing icon from its cached category (a house).
    const identity = face
    // Kept on purpose, planning#1442: the instrument for a group face that was reported lost and never
    // reproduced in-process. It tells, per push, whether the sender identity (and its image) reached here.
    this.ports.logger.debug('personal device push sender identity', {
      tags: { deviceId },
      meta: { hasFace: identity !== undefined, hasImage: identity?.image !== undefined },
    })
    const moreBase = this.ports.more === undefined ? null : await this.moreBase(deviceId)
    const owner = await this.ports.ownerOf(deviceId)
    const typed = await this.typedAccess(deviceId, notification, moreBase)
    const asleep = await this.asleepOf(deviceId, notification)
    if (notification.deliveryRef === undefined || !isDeliveryRef(notification.deliveryRef)) {
      // The push is still sent, but its `n` names no delivery: a typed action or a `more` fetch
      // for it will answer unknown. Say so, the work is accepted and goes nowhere.
      this.ports.logger.warn(
        'push minted a fresh delivery reference: no delivery stands behind it',
        {
          tags: { deviceId },
          meta: { given: notification.deliveryRef === undefined ? 'none' : 'not-a-reference' },
        },
      )
    }
    const alertBody = this.neutralBodyOf(deviceId)
    const front = this.keptInFront.judge(deviceId, notification, this.ports.now())
    if (front.quietedBy !== null) this.logQuieted(deviceId, notification, front.quietedBy)
    const app = this.appOf(deviceId, row.body.platform)
    let built: Awaited<ReturnType<typeof buildRelayPush>>
    try {
      built = await buildRelayPush({
        notification: closedNotificationOf(withoutUnaskedPending(notification, app), app),
        publicKeyJwk: row.body.publicKeyJwk,
        keyFingerprint: row.body.keyFingerprint,
        threadId: `device-${deviceId}`,
        nowMs: this.ports.now(),
        quiet: front.quietedBy !== null,
        ...(identity === undefined ? {} : { face: identity }),
        ...(this.ports.more === undefined
          ? {}
          : owner === null
            ? {}
            : { more: { store: this.ports.more.store, deviceId, ownerUserId: owner } }),
        ...(typed === null ? {} : { typed: typed.access }),
        ...(asleep === undefined ? {} : { asleep }),
        ...(alertBody === undefined ? {} : { alertBody }),
        ...(notification.deliveryRef === undefined
          ? {}
          : { notificationId: notification.deliveryRef }),
      })
    } catch (err: unknown) {
      front.notSent()
      const reason =
        err instanceof EnvelopeKeyError
          ? 'key-invalid'
          : err instanceof PayloadTooLargeError
            ? 'payload-too-large'
            : null
      if (reason === null) throw err
      this.ports.logger.warn(`personal device push dropped: ${errorText(err)}`, {
        tags: { deviceId },
        meta: { reason },
      })
      return { status: 'not-sendable', reason }
    }
    if (built.trimmed) {
      this.ports.logger.info('personal device push: trimmed to fit the payload budget', {
        tags: { deviceId },
        meta: {
          step: built.step.name,
          dropped: built.step.dropped,
          cut: built.cutMedia,
          fallback: built.fallback.parked,
          ...(built.fallback.parked
            ? { fallbackPath: built.fallback.path }
            : { fallbackReason: built.fallback.reason }),
        },
      })
    }
    const outcome = await this.ports.relay.send({
      baseUrl: this.ports.relayBaseUrl,
      credential: row.sendCredential,
      payload: built.payload,
      priority: built.priority,
      expiration: built.expiration,
      ...(built.collapseId === undefined ? {} : { collapseId: built.collapseId }),
    })
    if (outcome.kind !== 'sent') front.notSent()
    switch (outcome.kind) {
      case 'sent':
        this.relayDisabledLogged.delete(deviceId)
        return { status: 'sent', trimmed: built.trimmed }
      case 'relay-disabled':
        if (!this.relayDisabledLogged.has(deviceId)) {
          this.relayDisabledLogged.add(deviceId)
          this.ports.logger.warn(
            'personal device push dropped: the relay is disabled (404); further drops of this phone are not logged until a send succeeds',
            { tags: { deviceId }, meta: { relay: this.ports.relayBaseUrl } },
          )
        }
        return { status: 'relay-disabled' }
      case 'rate-limited':
        this.ports.logger.warn('personal device push dropped: the relay rate-limited it', {
          tags: { deviceId },
          meta: { retryAfter: outcome.retryAfter },
        })
        return { status: 'rate-limited', retryAfter: outcome.retryAfter }
      case 'credential-lost':
        await this.markLost(deviceId, outcome.reason)
        return { status: 'push-lost', reason: outcome.reason }
      case 'gone':
        await this.markLost(deviceId, 'gone')
        return { status: 'push-lost', reason: 'gone' }
      case 'no-voip-token':
        // Only a call push gets this answer; an alert never should. Treated as a failed send.
        this.ports.logger.warn('personal device push failed at the relay', {
          tags: { deviceId },
          meta: { status: 422, reason: 'no-voip-token' },
        })
        return { status: 'failed', reason: 'no-voip-token' }
      case 'calls-only':
      case 'fcm-unavailable':
      case 'fcm-failed':
      case 'no-watch-token':
      case 'no-widget-token':
      case 'invalid-token-kind':
        // Walkie answers: an alert is never routed to those tokens. Treated as a failed send.
        this.ports.logger.warn('personal device push failed at the relay', {
          tags: { deviceId },
          meta: { status: 422, reason: outcome.kind },
        })
        return { status: 'failed', reason: outcome.kind }
      case 'refused':
        this.ports.logger.warn('personal device push dropped: the relay refused it', {
          tags: { deviceId },
          meta: { reason: outcome.reason },
        })
        return { status: 'refused', reason: outcome.reason }
      case 'invalid-payload':
        this.ports.logger.error(
          'personal device push dropped: the relay rejected the payload shape',
          {
            tags: { deviceId },
            meta: { problems: outcome.problems },
          },
        )
        return { status: 'not-sendable', reason: 'invalid-payload' }
      case 'failed':
        this.ports.logger.warn('personal device push failed at the relay', {
          tags: { deviceId },
          meta: {
            status: outcome.status,
            reason: outcome.reason,
            neverLeft: outcome.neverLeft === true,
          },
        })
        return {
          status: 'failed',
          reason: outcome.reason,
          ...(outcome.neverLeft === true ? { neverLeft: true as const } : {}),
        }
    }
  }

  /**
   * The gate of a call the app makes for ITS phone outside the registration (answering or
   * declining a ring, D1160; the walkie, planning#1305): the caller owns the device and runs as
   * its installation. A DEVICE CREDENTIAL (`caller.deviceBinding`) acts only for the device it is
   * bound to, whichever other devices its owner holds: refused `personal-device.not-this-device`.
   */
  async assertOwnInstallation(
    deviceId: number,
    installationId: string,
    caller: CapCaller,
  ): Promise<void> {
    if (caller.deviceBinding !== undefined && caller.deviceBinding !== deviceId) {
      this.ports.logger.warn('device credential refused: it is bound to another device', {
        tags: { deviceId },
        meta: { boundTo: caller.deviceBinding },
      })
      throw personalDeviceError('not-this-device', deviceId)
    }
    this.assertInstallation(await this.ownedDevice(deviceId, caller), installationId)
  }

  /** The relay answered that it will never send to this phone again, on another kind of push. */
  pushLost(deviceId: number, reason: string): Promise<void> {
    return this.serialised(deviceId, () => this.markLost(deviceId, reason))
  }

  /** The push service declared the phone's call token dead: drop it (keychain cleared by the store); alerts stay. */
  callTokenLost(deviceId: number): Promise<void> {
    return this.serialised(deviceId, async () => {
      await this.ports.store.patch(deviceId, {
        voipToken: null,
        callPush: null,
        updatedAt: this.ports.now(),
      })
      this.ports.logger.warn('personal device call token dropped: declared dead', {
        tags: { deviceId },
      })
      this.ports.emit({ deviceId, change: 'updated' })
    })
  }

  /**
   * The relay has no widget token for this phone, or APNs declared it dead (410 `widgets`, 422
   * `no-widget-token`): clear just the flag. The alert and call tokens are untouched.
   */
  widgetTokenLost(deviceId: number, why: 'gone' | 'no-widget-token'): Promise<void> {
    return this.serialised(deviceId, async () => {
      await this.ports.store.patch(deviceId, { widgetPush: null, updatedAt: this.ports.now() })
      this.ports.logger.warn('personal device widget token dropped', {
        tags: { deviceId },
        meta: { why },
      })
      this.ports.emit({ deviceId, change: 'updated' })
    })
  }

  /**
   * The relay declared a walkie token dead (410 `voip` | `watch-voip`): forget just that one. The
   * phone's `voip` is the call token the doorbell uses too, so it goes the way a dead call push
   * does (`callTokenLost`); the watch's takes its key with it.
   */
  walkieTokenLost(deviceId: number, kind: 'voip' | 'watch-voip'): Promise<void> {
    if (kind === 'voip') return this.callTokenLost(deviceId)
    return this.serialised(deviceId, async () => {
      const partial: WalkieTokensCleared = {
        watchVoipToken: null,
        watchPublicKeyJwk: null,
        watchKeyFingerprint: null,
      }
      await this.ports.store.patch(deviceId, { ...partial, updatedAt: this.ports.now() })
      this.ports.logger.warn('personal device walkie token dropped: APNs declared it dead', {
        tags: { deviceId },
        meta: { tokenKind: kind },
      })
      this.ports.emit({ deviceId, change: 'updated' })
    })
  }

  // ── internals ───────────────────────────────────────────────────────

  private serialised<T>(deviceId: number, run: () => Promise<T>): Promise<T> {
    const previous = this.writes.get(deviceId) ?? Promise.resolve()
    const next = previous.then(run, run)
    const tail = next.then(
      () => undefined,
      () => undefined,
    )
    this.writes.set(deviceId, tail)
    void tail.then(() => {
      if (this.writes.get(deviceId) === tail) this.writes.delete(deviceId)
    })
    return next
  }

  private async ownedDevice(deviceId: number, caller: CapCaller): Promise<PushDeviceView> {
    const device = this.ports.device(deviceId)
    if (device === null) throw personalDeviceError('not-found', deviceId)
    if ((await this.ports.ownerOf(deviceId)) !== caller.userId) {
      this.ports.logger.warn('personal device push call refused: not the owner', {
        tags: { deviceId },
      })
      throw personalDeviceError('not-owner', deviceId)
    }
    return device
  }

  private async assertKey(deviceId: number, publicKeyJwk: string): Promise<void> {
    try {
      await sealEnvelope('{}', publicKeyJwk)
    } catch (err: unknown) {
      if (!(err instanceof EnvelopeKeyError)) throw err
      this.ports.logger.warn('personal device push refused: the public key cannot seal', {
        tags: { deviceId },
        meta: { error: err.message },
      })
      throw personalDeviceError('push-key-invalid', deviceId)
    }
  }

  private async registerNow(
    input: PersonalDeviceRegisterPushInput & Called,
  ): Promise<PersonalDevicePushResult> {
    const deviceId = input.deviceId
    const device = await this.ownedDevice(deviceId, input.caller)
    this.assertInstallation(device, input.installationId)
    this.assertRelayDeviceId(deviceId, input.relay.relayDeviceId)
    await this.assertKey(deviceId, input.publicKeyJwk)
    if (input.watch !== undefined) await this.assertKey(deviceId, input.watch.publicKeyJwk)
    const existing = await this.ports.store.getResolved(deviceId)
    const unresolved = existing === null ? await this.ports.store.get(deviceId) : null
    if (unresolved !== null) {
      // The old row's credential is gone from the keychain, so the relay cannot be asked to
      // revoke its device: the overwrite goes ahead and the orphan is named.
      this.ports.logger.error(
        'personal device push: the replaced registration has no credential, its relay device cannot be revoked',
        { tags: { deviceId }, meta: { relayDeviceId: unresolved.relayDeviceId } },
      )
    }
    const now = this.ports.now()
    const platform = input.platform ?? 'ios'
    const android = platform === 'android'
    await this.ports.store.put(deviceId, {
      installationId: input.installationId,
      platform,
      appId: input.appId,
      environment: input.environment,
      relayDeviceId: input.relay.relayDeviceId,
      sendCredential: input.relay.sendCredential,
      publicKeyJwk: input.publicKeyJwk,
      keyFingerprint: input.keyFingerprint,
      // Each platform keeps its own fields only.
      ...(android || input.apnsToken === undefined ? {} : { apnsToken: input.apnsToken }),
      ...(android || input.voipToken === undefined ? {} : { voipToken: input.voipToken }),
      ...(android && input.callPush === true ? { callPush: true } : {}),
      ...(!android && input.widgetPush === true ? { widgetPush: true } : {}),
      // The same relay device registering again is the same phone: its choice stays.
      ...(existing?.body.relayDeviceId === input.relay.relayDeviceId &&
      existing.body.liveProtocol !== undefined
        ? { liveProtocol: existing.body.liveProtocol }
        : {}),
      ...(android || input.watch === undefined
        ? {}
        : {
            watchVoipToken: input.watch.voipToken,
            watchPublicKeyJwk: input.watch.publicKeyJwk,
            watchKeyFingerprint: input.watch.keyFingerprint,
          }),
      state: 'active',
      registeredAt: existing?.body.registeredAt ?? unresolved?.registeredAt ?? now,
      updatedAt: now,
    })
    this.ports.logger.info('personal device push registered', {
      tags: { deviceId },
      meta: { platform, appId: input.appId, relayDeviceId: input.relay.relayDeviceId },
    })
    this.ports.emit({ deviceId, change: 'registered' })
    // A reinstall registers a NEW relay device; the one it replaces is revoked with its own credential.
    const reinstalled =
      existing === null || existing.body.relayDeviceId !== input.relay.relayDeviceId
    if (existing !== null && existing.body.relayDeviceId !== input.relay.relayDeviceId) {
      await this.revokeReplaced(deviceId, existing.body, existing.sendCredential)
    }
    const appAsked = input.extensionCredential === 'missing'
    if (appAsked && !reinstalled) {
      this.ports.logger.info(
        'personal device: the app reported its extension credential missing, minting a fresh one',
        {
          tags: { deviceId },
        },
      )
    }
    const extensionCredential = await this.extensionCredential(
      deviceId,
      input.caller,
      reinstalled || appAsked,
    )
    // A failed read of the addresses is `null` (logged by `moreBase`), never a failed registration.
    const mediaBase = await this.moreBase(deviceId)
    return {
      ok: true,
      mediaBase,
      ...(android ? { callsOnly: true } : {}),
      ...(extensionCredential === null ? {} : { extensionCredential }),
    }
  }

  /**
   * The device credential this registration pass hands the phone: a fresh one on the first
   * registration, a reinstall, when the app reports its slot empty or the credential dead
   * (`extensionCredential: 'missing'`), or when the live one has under half its life; none otherwise.
   * A refusal never fails the registration (push works without it): it is named in the log.
   */
  private async extensionCredential(
    deviceId: number,
    caller: CapCaller,
    force: boolean,
  ): Promise<PersonalDeviceExtensionCredential | null> {
    const credentials = this.ports.credentials
    if (credentials === undefined) return null
    try {
      const minted = await credentials.mint({ deviceId, ownerUserId: caller.userId, force })
      if (minted.status === 'ok') return { token: minted.token, expiresAt: minted.expiresAt }
      if (minted.status === 'refused') {
        this.ports.logger.warn('personal device: the extension credential was refused', {
          tags: { deviceId },
          meta: { reason: minted.reason },
        })
      }
      return null
    } catch (err: unknown) {
      this.ports.logger.warn('personal device: the extension credential could not be issued', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
      return null
    }
  }

  private async revokeReplaced(
    deviceId: number,
    body: PushRegistrationBody,
    credential: string,
  ): Promise<void> {
    try {
      const outcome = await this.ports.relay.revoke({
        baseUrl: this.ports.relayBaseUrl,
        relayDeviceId: body.relayDeviceId,
        credential,
      })
      this.ports.logger.info('personal device push: the replaced relay device was revoked', {
        tags: { deviceId },
        meta: { outcome },
      })
    } catch (err: unknown) {
      // The phone already holds a working registration; an orphan relay device is not worth
      // refusing it for. It stays named in the log for the operator.
      this.ports.logger.warn(
        'personal device push: the replaced relay device could not be revoked',
        {
          tags: { deviceId },
          meta: { relayDeviceId: body.relayDeviceId, error: errorText(err) },
        },
      )
    }
  }

  private async updateNow(
    input: PersonalDeviceUpdatePushInput & Called,
  ): Promise<PersonalDevicePushResult> {
    const deviceId = input.deviceId
    const device = await this.ownedDevice(deviceId, input.caller)
    this.assertInstallation(device, input.installationId)
    const row = await this.ports.store.get(deviceId)
    if (row === null) throw personalDeviceError('push-not-registered', deviceId)
    this.assertPlatformFields(deviceId, row, input)
    if ((input.publicKeyJwk === undefined) !== (input.keyFingerprint === undefined)) {
      throw personalDeviceError('push-key-invalid', deviceId)
    }
    if (input.watch !== undefined && input.watch !== null) {
      await this.assertKey(deviceId, input.watch.publicKeyJwk)
    }
    const partial: Record<string, unknown> = { updatedAt: this.ports.now() }
    if (input.apnsToken !== undefined) partial.apnsToken = input.apnsToken
    // `null` withdraws the call token: the phone can no longer be rung as a call (D1160).
    if (input.voipToken !== undefined) partial.voipToken = input.voipToken
    if (input.callPush !== undefined) partial.callPush = input.callPush
    // `false` withdraws the widget token's flag; the relay holds the token itself.
    if (input.widgetPush !== undefined) partial.widgetPush = input.widgetPush
    const liveProtocol = liveProtocolIn(input.liveProtocol ?? row.liveProtocol)
    if (input.liveProtocol !== undefined) partial.liveProtocol = liveProtocol
    if (input.watch !== undefined) {
      partial.watchVoipToken = input.watch === null ? null : input.watch.voipToken
      partial.watchPublicKeyJwk = input.watch === null ? null : input.watch.publicKeyJwk
      partial.watchKeyFingerprint = input.watch === null ? null : input.watch.keyFingerprint
    }
    if (input.sendCredential !== undefined) {
      partial.sendCredential = input.sendCredential
      // Only a rotated credential can undo a lost push: a token or a key does not make the relay
      // accept the old one again.
      partial.state = 'active'
      partial.lostReason = null
    }
    if (input.publicKeyJwk !== undefined && input.keyFingerprint !== undefined) {
      await this.assertKey(deviceId, input.publicKeyJwk)
      partial.publicKeyJwk = input.publicKeyJwk
      partial.keyFingerprint = input.keyFingerprint
      partial.previousKeyFingerprint = row.keyFingerprint
    }
    await this.ports.store.patch(deviceId, partial)
    this.ports.logger.info('personal device push updated', {
      tags: { deviceId },
      meta: {
        token: input.apnsToken !== undefined,
        callToken:
          input.voipToken === undefined ? 'kept' : input.voipToken === null ? 'removed' : 'set',
        callPush: input.callPush === undefined ? 'kept' : input.callPush,
        watch: input.watch === undefined ? 'kept' : input.watch === null ? 'removed' : 'set',
        key: input.publicKeyJwk !== undefined,
        credential: input.sendCredential !== undefined,
        widgetPush: input.widgetPush === undefined ? 'kept' : input.widgetPush,
        liveProtocol: input.liveProtocol === undefined ? 'kept' : liveProtocol,
      },
    })
    this.ports.emit({ deviceId, change: 'updated' })
    return { ok: true, liveProtocol }
  }

  private async unregisterNow(
    input: PersonalDeviceRef & Called,
  ): Promise<PersonalDeviceUnregisterPushResult> {
    const deviceId = input.deviceId
    await this.ownedDevice(deviceId, input.caller)
    await this.ports.credentials?.revoke(deviceId)
    const row = await this.ports.store.getResolved(deviceId)
    if (row === null) {
      if ((await this.ports.store.get(deviceId)) === null) return { revoked: false }
      await this.ports.store.delete(deviceId)
      return { revoked: true }
    }
    await this.revokeAndForget(deviceId, row.body, row.sendCredential, 'unregistered')
    return { revoked: true }
  }

  /**
   * Revoke at the relay, then delete the row. A network error, 5xx or 429 throws and keeps the
   * row for the retry, counting the attempt; after `MAX_REVOKE_ATTEMPTS` the row is forgotten
   * with an error naming the relay device. Any definite answer ends it.
   */
  private async revokeAndForget(
    deviceId: number,
    body: PushRegistrationBody,
    credential: string,
    reason: string,
  ): Promise<void> {
    // A phone folded into another record shares its relay device with the survivor until the move
    // finishes: revoking it here would silence the survivor (planning#1301).
    const sharedWith = await this.otherRowOf(deviceId, body.relayDeviceId)
    if (sharedWith !== null) {
      this.ports.logger.warn(
        'personal device push: the relay device is still used by another record, so it is not revoked',
        {
          tags: { deviceId },
          meta: { relayDeviceId: body.relayDeviceId, usedByDeviceId: sharedWith, reason },
        },
      )
      await this.forget(deviceId, 'shared', reason)
      return
    }
    let outcome: Awaited<ReturnType<RelayClient['revoke']>>
    try {
      outcome = await this.ports.relay.revoke({
        baseUrl: this.ports.relayBaseUrl,
        relayDeviceId: body.relayDeviceId,
        credential,
      })
    } catch (err: unknown) {
      const attempts = (body.revokeAttempts ?? 0) + 1
      if (attempts < MAX_REVOKE_ATTEMPTS) {
        await this.ports.store.patch(deviceId, { revokeAttempts: attempts })
        this.ports.logger.warn('personal device push revoke failed: it will be retried', {
          tags: { deviceId },
          meta: { error: errorText(err), attempts },
        })
        throw err
      }
      this.ports.logger.error(
        'personal device push revoke gave up: the relay device may stay registered at the relay',
        {
          tags: { deviceId },
          meta: { relayDeviceId: body.relayDeviceId, error: errorText(err), attempts },
        },
      )
      await this.forget(deviceId, 'revoke-gave-up', reason)
      return
    }
    if (outcome === 'unauthorized' || outcome === 'rejected' || outcome === 'not-found') {
      // Final answers that did not revoke anything: the relay device may stay registered there.
      this.ports.logger.warn(
        'personal device push: the relay did not revoke the device, and will not be asked again',
        { tags: { deviceId }, meta: { relayDeviceId: body.relayDeviceId, outcome } },
      )
    }
    await this.forget(deviceId, outcome, reason)
  }

  /** The device id of ANOTHER row that holds this relay device, or null. A failed read throws: not known is not none. */
  private async otherRowOf(deviceId: number, relayDeviceId: string): Promise<number | null> {
    const rows = await this.ports.store.list()
    return (
      rows.find((row) => row.deviceId !== deviceId && row.body.relayDeviceId === relayDeviceId)
        ?.deviceId ?? null
    )
  }

  private async forget(deviceId: number, outcome: string, reason: string): Promise<void> {
    await this.ports.store.delete(deviceId)
    this.ports.logger.info('personal device push revoked', {
      tags: { deviceId },
      meta: { outcome, reason },
    })
    this.ports.emit({ deviceId, change: 'revoked', reason })
  }

  private async markLost(deviceId: number, reason: string): Promise<void> {
    await this.ports.store.patch(deviceId, {
      state: 'lost',
      lostReason: reason,
      updatedAt: this.ports.now(),
    })
    this.ports.logger.warn('personal device push lost: the relay will not send to it again', {
      tags: { deviceId },
      meta: { reason },
    })
    this.ports.emit({ deviceId, change: 'lost', reason })
  }

  /** A field of the other platform is refused, never stored. */
  private assertPlatformFields(
    deviceId: number,
    row: PushRegistrationBody,
    input: PersonalDeviceUpdatePushInput,
  ): void {
    const android = isCallsOnly(row)
    const foreign = android
      ? input.apnsToken !== undefined ||
        input.voipToken !== undefined ||
        input.watch !== undefined ||
        input.widgetPush !== undefined
      : input.callPush !== undefined
    const otherPlatform = input.platform !== undefined && (input.platform === 'android') !== android
    if (!foreign && !otherPlatform) return
    this.ports.logger.warn('personal device push refused: a field of another platform', {
      tags: { deviceId },
      meta: { platform: row.platform },
    })
    throw personalDeviceError('push-platform-mismatch', deviceId)
  }

  private assertRelayDeviceId(deviceId: number, relayDeviceId: string): void {
    if (!UUID_PATTERN.test(relayDeviceId)) {
      this.ports.logger.warn('personal device push refused: the relay device id is not a UUID', {
        tags: { deviceId },
      })
      throw personalDeviceError('push-relay-invalid', deviceId)
    }
  }

  private assertInstallation(device: PushDeviceView, installationId: string): void {
    if (device.installationId !== installationId) {
      this.ports.logger.warn('personal device push refused: another installation', {
        tags: { deviceId: device.deviceId },
      })
      throw personalDeviceError('installation-mismatch', device.deviceId)
    }
  }
}
