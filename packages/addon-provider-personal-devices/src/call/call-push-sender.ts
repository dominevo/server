import type { IScopedLogger } from '@dominevo/types'
import { EnvelopeKeyError } from '../push/envelope-encryptor.js'
import type { PushRegistrationStore } from '../push/push-registration-store.js'
import type { RelayCallPayload, RelaySendOutcome } from '../push/relay-client.js'
import { type RingRequest, RingRequestError, buildRingPush } from './call-wire.js'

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
 * The platforms a phone may be called on. `android` is a SEAM, deliberately empty (D1160): the
 * app has no push transport there, so no transport is wired and such a phone is refused with
 * `no-transport`. Building one means adding its entry to the addon's transports, nothing here.
 */
export const CALL_PLATFORMS = ['ios', 'android'] as const
export type CallPlatform = (typeof CALL_PLATFORMS)[number]
export type CallTransports = Readonly<Partial<Record<CallPlatform, CallTransport>>>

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

export interface CallPushSenderPorts {
  readonly logger: IScopedLogger
  readonly store: Pick<PushRegistrationStore, 'getResolved'>
  readonly transports: CallTransports
  /** The relay will never send to this phone again (unknown credential, revoked, gone). */
  pushLost(deviceId: number, reason: string): Promise<void>
}

/**
 * Sends one ring (or its cancel) to one phone as a call push. Never throws for an answer of the
 * transport; every push that did not leave is logged with its reason and the call it belonged to.
 */
export class CallPushSender {
  constructor(private readonly ports: CallPushSenderPorts) {}

  async send(deviceId: number, ring: RingRequest): Promise<CallSendResult> {
    const row = await this.ports.store.getResolved(deviceId)
    if (row === null) return this.dropped(deviceId, ring, 'no-registration')
    if (row.body.state === 'lost') {
      return this.dropped(deviceId, ring, 'push-lost', row.body.lostReason)
    }
    if (row.body.voipToken === undefined || row.body.voipToken === '') {
      return this.dropped(deviceId, ring, 'no-call-token')
    }
    const transport = isCallPlatform(row.body.platform)
      ? this.ports.transports[row.body.platform]
      : undefined
    if (transport === undefined) {
      return this.dropped(deviceId, ring, 'no-transport', row.body.platform)
    }
    let built: Awaited<ReturnType<typeof buildRingPush>>
    try {
      built = await buildRingPush({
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
    const outcome = await transport.send({
      credential: row.sendCredential,
      payload: built.payload,
      expiration: built.expiration,
    })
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
        await this.ports.pushLost(deviceId, 'gone')
        return this.dropped(deviceId, ring, 'push-lost', 'gone')
      case 'refused':
        return this.dropped(deviceId, ring, 'relay-refused', outcome.reason)
      case 'invalid-payload':
        // A relay that does not know the call push type answers this.
        return this.dropped(deviceId, ring, 'relay-rejected-payload', outcome.problems.join('; '))
      case 'failed':
        return this.dropped(deviceId, ring, 'relay-failed', outcome.reason)
    }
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
