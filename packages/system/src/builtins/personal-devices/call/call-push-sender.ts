import type { IScopedLogger, LiveProtocolDefault } from '@dominevo/types'
import { EnvelopeKeyError } from '../push/envelope-encryptor.js'
import { isCallsOnly } from '../push/push-record-kinds.js'
import type {
  PushRegistrationStore,
  ResolvedPushRegistration,
} from '../push/push-registration-store.js'
import type { RelayCallPayload, RelaySendOutcome } from '../push/relay-client.js'
import {
  type BuiltRingPush,
  buildRingPush,
  type RingRequest,
  RingRequestError,
} from './call-wire.js'

/** A ring does not wait longer than this for the hub's word on the live protocol. */
export const RING_WORD_MAX_MS = 1_000

/** One call push on its way out, whatever carries it. */
export interface CallTransportRequest {
  readonly credential: string
  readonly payload: RelayCallPayload
  readonly expiration: number
}

/** How a call push leaves the hub for the phones of one platform. */
export interface CallTransport {
  send(request: CallTransportRequest): Promise<RelaySendOutcome>
}

/**
 * The platforms a phone may be called on. Both leave through the push relay, which picks the
 * push service from the registration (D1337). A platform with no transport is refused by name
 * with `no-transport` (D1160).
 */
export const CALL_PLATFORMS = ['ios', 'android'] as const
export type CallPlatform = (typeof CALL_PLATFORMS)[number]
export type CallTransports = Readonly<Partial<Record<CallPlatform, CallTransport>>>

/** The one relay send carries the call push of every platform. */
export function relayCallTransports(send: CallTransport['send']): CallTransports {
  const transport: CallTransport = { send }
  return { ios: transport, android: transport } satisfies Record<CallPlatform, CallTransport>
}

function isCallPlatform(platform: string): platform is CallPlatform {
  return CALL_PLATFORMS.some((known) => known === platform)
}

/** What a call push to one phone did. Everything but `sent` is a drop, and was logged. */
export type CallSendResult =
  | { readonly status: 'sent' }
  | {
      readonly status: 'dropped'
      readonly reason: CallDropReason
      readonly detail?: string
    }

export type CallDropReason =
  | 'no-registration'
  | 'push-lost'
  | 'no-call-token'
  | 'no-transport'
  | 'key-invalid'
  | 'ring-invalid'
  | 'relay-disabled'
  | 'rate-limited'
  | 'relay-refused'
  | 'relay-rejected-payload'
  | 'relay-failed'
  | 'call-token-dead'
  | 'no-voip-token'
  | 'calls-only'
  | 'fcm-unavailable'
  | 'fcm-failed'

/** Where a call push to one phone goes, or why it cannot go at all. */
type CallRoute =
  | {
      readonly kind: 'transport'
      readonly transport: CallTransport
      readonly row: ResolvedPushRegistration
    }
  | { readonly kind: 'refused'; readonly reason: CallDropReason; readonly detail?: string }

export interface CallPushSenderPorts {
  readonly logger: IScopedLogger
  readonly store: Pick<PushRegistrationStore, 'getResolved'>
  readonly transports: CallTransports
  /** The hub's word on the live protocol, which a ring carries. */
  liveProtocolDefault(): Promise<LiveProtocolDefault>
  /** The relay will never send to this phone again (unknown credential, revoked, gone). */
  pushLost(deviceId: number, reason: string): Promise<void>
  /**
   * APNs declared this phone's CALL token dead (relay 410, `tokenKind: voip`): forget it, so the
   * phone can no longer be rung until the app registers a new one. Its alerts are untouched.
   */
  callTokenLost(deviceId: number): Promise<void>
}

/**
 * Sends one ring (or its cancel) to one phone as a call push. Never throws for an answer of the
 * transport; every push that did not leave is logged with its reason and the call it belonged to.
 */
export class CallPushSender {
  /** Per phone and call: resolves once the latest push of it was handed to its transport. */
  private readonly issuing = new Map<string, Promise<void>>()

  constructor(private readonly ports: CallPushSenderPorts) {}

  /**
   * The pushes of one call to one phone leave in the order they were asked for: a cancel never
   * overtakes a ring that is still being sealed. It does not wait for the relay's answer.
   */
  async send(deviceId: number, ring: RingRequest): Promise<CallSendResult> {
    const key = `${deviceId}:${ring.callId}`
    const previous = this.issuing.get(key)
    let issued = (): void => {}
    const mine = new Promise<void>((resolve) => {
      issued = resolve
    })
    this.issuing.set(key, mine)
    try {
      await previous
      return await this.sendNow(deviceId, ring, issued)
    } finally {
      issued()
      if (this.issuing.get(key) === mine) this.issuing.delete(key)
    }
  }

  private async sendNow(
    deviceId: number,
    ring: RingRequest,
    issued: () => void,
  ): Promise<CallSendResult> {
    const route = this.routeOf(await this.ports.store.getResolved(deviceId))
    if (route.kind === 'refused') return this.dropped(deviceId, ring, route.reason, route.detail)
    const { row, transport } = route
    const liveProtocolDefault =
      ring.operation === 'ring' ? await this.wordFor(deviceId, ring) : undefined
    let built: BuiltRingPush
    try {
      built = await buildRingPush({
        liveProtocolDefault,
        ring,
        publicKeyJwk: row.body.publicKeyJwk,
        keyFingerprint: row.body.keyFingerprint,
      })
    } catch (err: unknown) {
      if (err instanceof EnvelopeKeyError) {
        return this.dropped(deviceId, ring, 'key-invalid', err.message)
      }
      if (err instanceof RingRequestError) {
        return this.dropped(deviceId, ring, 'ring-invalid', err.field)
      }
      throw err
    }
    const answer = transport.send({
      credential: row.sendCredential,
      payload: built.payload,
      expiration: built.expiration,
    })
    issued()
    const outcome = await answer
    switch (outcome.kind) {
      case 'sent':
        return { status: 'sent' }
      case 'relay-disabled':
        return this.dropped(deviceId, ring, 'relay-disabled')
      case 'rate-limited':
        return this.dropped(deviceId, ring, 'rate-limited')
      case 'credential-lost':
        await this.ports.pushLost(deviceId, outcome.reason)
        return this.dropped(deviceId, ring, 'push-lost', outcome.reason)
      case 'gone':
        if (outcome.tokenKind === 'voip') {
          await this.ports.callTokenLost(deviceId)
          return this.dropped(deviceId, ring, 'call-token-dead')
        }
        await this.ports.pushLost(deviceId, 'gone')
        return this.dropped(deviceId, ring, 'push-lost', 'gone')
      case 'no-voip-token':
        // The hub holds a call token the relay does not: logged per phone, nothing is forgotten
        // (the relay may learn its token any time), so canRing keeps answering from the hub's row.
        return this.dropped(deviceId, ring, 'no-voip-token', 'the relay has no call token')
      case 'calls-only':
      case 'fcm-unavailable':
      case 'fcm-failed':
        return this.dropped(deviceId, ring, outcome.kind)
      case 'no-watch-token':
      case 'no-widget-token':
      case 'invalid-token-kind':
        // Walkie answers: a call push is never routed to those tokens.
        return this.dropped(deviceId, ring, 'relay-failed', outcome.kind)
      case 'refused':
        return this.dropped(deviceId, ring, 'relay-refused', outcome.reason)
      case 'invalid-payload':
        // A relay that does not know the call push type answers this.
        return this.dropped(deviceId, ring, 'relay-rejected-payload', outcome.problems.join('; '))
      case 'failed':
        return this.dropped(deviceId, ring, 'relay-failed', outcome.reason)
    }
  }

  /** The word, or nothing when it cannot be read in time: the ring leaves either way. */
  private async wordFor(
    deviceId: number,
    ring: RingRequest,
  ): Promise<LiveProtocolDefault | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('the read took too long')), RING_WORD_MAX_MS)
    })
    try {
      return await Promise.race([this.ports.liveProtocolDefault(), late])
    } catch (err: unknown) {
      this.ports.logger.warn('doorbell ring sent without the live protocol word', {
        tags: { deviceId },
        meta: { callId: ring.callId, error: err instanceof Error ? err.message : String(err) },
      })
      return undefined
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Whether a call push to this phone could leave right now: it is registered, its push is not
   * lost, it handed over a call token and its platform has a transport. The form says so next to
   * a phone a `call` entry would not reach. Decided where {@link send} decides it.
   */
  async canRing(deviceId: number): Promise<boolean> {
    return (await this.refusalOf(deviceId)) === null
  }

  /** Why a call push to this phone cannot leave right now; null when it can. */
  async refusalOf(deviceId: number): Promise<CallDropReason | null> {
    const route = this.routeOf(await this.ports.store.getResolved(deviceId))
    return route.kind === 'refused' ? route.reason : null
  }

  private routeOf(row: ResolvedPushRegistration | null): CallRoute {
    if (row === null) return { kind: 'refused', reason: 'no-registration' }
    if (row.body.state === 'lost') {
      return { kind: 'refused', reason: 'push-lost', detail: row.body.lostReason }
    }
    const hasCallToken = isCallsOnly(row.body)
      ? row.body.callPush === true
      : row.body.voipToken !== undefined && row.body.voipToken !== ''
    if (!hasCallToken) {
      return { kind: 'refused', reason: 'no-call-token' }
    }
    const transport = isCallPlatform(row.body.platform)
      ? this.ports.transports[row.body.platform]
      : undefined
    if (transport === undefined) {
      return { kind: 'refused', reason: 'no-transport', detail: row.body.platform }
    }
    return { kind: 'transport', transport, row }
  }

  private dropped(
    deviceId: number,
    ring: RingRequest,
    reason: CallDropReason,
    detail?: string,
  ): CallSendResult {
    this.ports.logger.warn(`doorbell call push dropped: ${reason}`, {
      tags: { deviceId },
      meta: {
        reason,
        ...(detail === undefined || detail === '' ? {} : { detail }),
        operation: ring.operation,
        callId: ring.callId,
        cameraId: ring.cameraId,
      },
    })
    return {
      status: 'dropped',
      reason,
      ...(detail === undefined ? {} : { detail }),
    }
  }
}
