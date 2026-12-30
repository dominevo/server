import {
  type IScopedLogger,
  type WalkieDeviceForm,
  type WalkieSkipReason,
  type WalkieWake,
  WalkieWakeSchema,
} from '@dominevo/types'
import { EnvelopeKeyError, encryptWithPublicKey } from '../push/envelope-encryptor.js'
import { isCallsOnly } from '../push/push-record-kinds.js'
import type {
  PushRegistrationStore,
  ResolvedPushRegistration,
} from '../push/push-registration-store.js'
import type {
  RelayCallPayload,
  RelaySendOutcome,
  RelayWakeRequest,
  RelayWakeTarget,
} from '../push/relay-client.js'

/** A walkie wake is worthless late: APNs may retry only this long. */
export const WALKIE_WAKE_EXPIRY_SECONDS = 15

/** The wake push for one key: the wake sealed with it, the session id and the key's fingerprint. */
export async function buildWalkieWakePush(input: {
  readonly wake: WalkieWake
  readonly publicKeyJwk: string
  readonly keyFingerprint: string
}): Promise<RelayCallPayload> {
  const wake = WalkieWakeSchema.parse(input.wake)
  const e = await encryptWithPublicKey(JSON.stringify(wake), input.publicKeyJwk)
  return { e, n: wake.sessionId, f: input.keyFingerprint }
}

/** What a wake to one device did: how many of its endpoints (phone, watch) were reached. */
export type WalkieWakeResult =
  | { readonly status: 'woken'; readonly endpoints: readonly RelayWakeTarget[] }
  | { readonly status: 'skipped'; readonly reason: WalkieSkipReason }

export interface WalkieWakeSenderPorts {
  readonly logger: IScopedLogger
  readonly store: Pick<PushRegistrationStore, 'getResolved'>
  readonly sendWake: (request: Omit<RelayWakeRequest, 'baseUrl'>) => Promise<RelaySendOutcome>
  readonly now: () => number
  /**
   * What a device is and whose push registration reaches it: a phone is its own, a watch is
   * reached through the phone it is paired with. Null when the device is unknown or unpaired.
   */
  routeOf(deviceId: number): WalkieWakeRoute | null
  pushLost(deviceId: number, reason: string): Promise<void>
  walkieTokenLost(deviceId: number, kind: RelayWakeTarget): Promise<void>
}

export interface WalkieWakeRoute {
  readonly form: WalkieDeviceForm
  /** The device whose push registration holds the token. */
  readonly registrationDeviceId: number
}

/** What one endpoint's push came to: reached, out of the walkie budget, or dropped for another reason. */
type WalkieSendResult = 'sent' | 'rate-limited' | 'dropped'

interface Endpoint {
  readonly target: RelayWakeTarget
  readonly publicKeyJwk: string
  readonly keyFingerprint: string
}

/**
 * Wakes one device for a walkie session: a phone through its call token (a call push sealed for
 * the phone's key), a watch through the Watch app's call token on its phone's registration (sealed
 * for the WATCH's key). A device with no such token is skipped `no-transport`. An Android phone,
 * and a watch paired to one, gets calls only (D1337): the skip is logged `calls-only`.
 */
export class WalkieWakeSender {
  constructor(private readonly ports: WalkieWakeSenderPorts) {}

  private endpointsOf(
    row: ResolvedPushRegistration | null,
    form: WalkieDeviceForm,
  ): readonly Endpoint[] {
    if (row === null || row.body.state === 'lost' || row.body.platform !== 'ios') return []
    const out: Endpoint[] = []
    const body = row.body
    if (form === 'phone' && body.voipToken !== undefined && body.voipToken !== '') {
      out.push({
        target: 'voip',
        publicKeyJwk: body.publicKeyJwk,
        keyFingerprint: body.keyFingerprint,
      })
    }
    if (
      form === 'watch' &&
      body.watchVoipToken !== undefined &&
      body.watchVoipToken !== '' &&
      body.watchPublicKeyJwk !== undefined &&
      body.watchKeyFingerprint !== undefined
    ) {
      out.push({
        target: 'watch-voip',
        publicKeyJwk: body.watchPublicKeyJwk,
        keyFingerprint: body.watchKeyFingerprint,
      })
    }
    return out
  }

  /** Whether a wake could leave for this device right now. */
  async canWake(deviceId: number): Promise<boolean> {
    const route = this.ports.routeOf(deviceId)
    if (route === null) return false
    const row = await this.ports.store.getResolved(route.registrationDeviceId)
    return this.endpointsOf(row, route.form).length > 0
  }

  async wake(deviceId: number, wake: WalkieWake): Promise<WalkieWakeResult> {
    const route = this.ports.routeOf(deviceId)
    const row =
      route === null ? null : await this.ports.store.getResolved(route.registrationDeviceId)
    const endpoints = route === null ? [] : this.endpointsOf(row, route.form)
    if (route === null || row === null || endpoints.length === 0) {
      this.ports.logger.info('walkie wake skipped: no push path to this device', {
        tags: { deviceId },
        meta: {
          reason: row !== null && isCallsOnly(row.body) ? 'calls-only' : 'no-transport',
          sessionId: wake.sessionId,
        },
      })
      return { status: 'skipped', reason: 'no-transport' }
    }
    const expiration = Math.ceil(this.ports.now() / 1000) + WALKIE_WAKE_EXPIRY_SECONDS
    const reached: RelayWakeTarget[] = []
    let rateLimited = false
    for (const endpoint of endpoints) {
      const sent = await this.sendOne(
        deviceId,
        route.registrationDeviceId,
        row,
        endpoint,
        wake,
        expiration,
      )
      if (sent === 'sent') reached.push(endpoint.target)
      else if (sent === 'rate-limited') rateLimited = true
    }
    if (reached.length === 0) {
      // The relay's walkie budget is its own answer: it must not read as "no push path".
      return { status: 'skipped', reason: rateLimited ? 'rate-limited' : 'no-transport' }
    }
    return { status: 'woken', endpoints: reached }
  }

  private async sendOne(
    deviceId: number,
    registrationDeviceId: number,
    row: ResolvedPushRegistration,
    endpoint: Endpoint,
    wake: WalkieWake,
    expiration: number,
  ): Promise<WalkieSendResult> {
    const drop = (reason: string, detail?: string): 'dropped' => {
      this.ports.logger.warn(`walkie wake dropped: ${reason}`, {
        tags: { deviceId },
        meta: {
          reason,
          endpoint: endpoint.target,
          sessionId: wake.sessionId,
          ...(detail === undefined ? {} : { detail }),
        },
      })
      return 'dropped'
    }
    let payload: RelayCallPayload
    try {
      payload = await buildWalkieWakePush({
        wake,
        publicKeyJwk: endpoint.publicKeyJwk,
        keyFingerprint: endpoint.keyFingerprint,
      })
    } catch (err: unknown) {
      if (err instanceof EnvelopeKeyError) return drop('key-invalid', err.message)
      throw err
    }
    const outcome = await this.ports.sendWake({
      credential: row.sendCredential,
      payload,
      target: endpoint.target,
      expiration,
    })
    switch (outcome.kind) {
      case 'sent':
        return 'sent'
      case 'credential-lost':
        await this.ports.pushLost(registrationDeviceId, outcome.reason)
        return drop('push-lost', outcome.reason)
      case 'gone':
        // An older relay's 410 names no token: the wake went to THIS endpoint's token, so only it is forgotten.
        if (outcome.tokenKind === undefined || outcome.tokenKind === endpoint.target) {
          await this.ports.walkieTokenLost(registrationDeviceId, endpoint.target)
          return drop('token-dead')
        }
        return drop('token-dead-other', outcome.tokenKind)
      case 'invalid-payload':
        return drop('relay-rejected-payload', outcome.problems.join('; '))
      case 'no-watch-token':
        // The relay holds no such token for this watch: the hub's copy is stale, forget it so the
        // device stops reading as reachable.
        await this.ports.walkieTokenLost(registrationDeviceId, 'watch-voip')
        return drop('relay-has-no-token', outcome.kind)
      case 'no-widget-token':
        // A widget answer: a walkie wake is never routed to that token.
        return drop('relay-failed', outcome.kind)
      case 'invalid-token-kind':
        return drop('relay-rejected-token-kind', endpoint.target)
      case 'rate-limited':
        drop('rate-limited', String(outcome.retryAfter))
        return 'rate-limited'
      case 'refused':
        return drop('relay-refused', outcome.reason)
      case 'failed':
        return drop('relay-failed', outcome.reason)
      case 'no-voip-token':
        // As a doorbell call: the relay may learn its call token any time, nothing is forgotten.
        return drop(outcome.kind, 'the relay has no call token')
      case 'relay-disabled':
      case 'calls-only':
      case 'fcm-unavailable':
      case 'fcm-failed':
        return drop(outcome.kind)
    }
  }
}
