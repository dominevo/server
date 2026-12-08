import {
  type CapCaller,
  type PersonalDeviceRef,
  type PersonalDeviceRegisterPushInput,
  type PersonalDevicePushResult,
  type PersonalDeviceUnregisterPushResult,
  type PersonalDeviceUpdatePushInput,
  type IScopedLogger,
} from '@dominevo/types'
import { personalDeviceError } from '../personal-device-errors.js'
import { EnvelopeKeyError, sealEnvelope } from './envelope-encryptor.js'
import { type CanonicalNotification, PayloadTooLargeError, buildRelayPush } from './push-payload.js'
import type { PushRegistrationBody } from './push-record-kinds.js'
import type { PushRegistrationStore } from './push-registration-store.js'
import type { RelayClient } from './relay-client.js'
import { isAcceptableRelayUrl } from './relay-url.js'

/** A provider input carries the session the router injected; it is never in the wire schema. */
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
}

export interface PersonalPushPorts {
  readonly logger: IScopedLogger
  readonly store: Pick<PushRegistrationStore, 'get' | 'getResolved' | 'put' | 'patch' | 'delete'>
  readonly relay: Pick<RelayClient, 'send' | 'revoke'>
  device(deviceId: number): PushDeviceView | null
  ownerOf(deviceId: number): Promise<string | null>
  emit(change: PushChange): void
  now(): number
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
  | { readonly status: 'failed'; readonly reason: string }

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * A phone's push registration: the cap methods the app calls (`registerPush`, `updatePush`,
 * `unregisterPush`), the revoke the removal hook runs, and the send to one phone. The relay
 * credential is read only to send or revoke, and never reaches a log line or an event.
 */
export class PersonalPushService {
  /** The relay answers 404 while its feature flag is off: say so once, then stay quiet. */
  private relayDisabledLogged = false
  /** One registration changes at a time per device. */
  private readonly writes = new Map<number, Promise<undefined>>()

  constructor(private readonly ports: PersonalPushPorts) {}

  registerPush(input: PersonalDeviceRegisterPushInput & Called): Promise<PersonalDevicePushResult> {
    return this.serialised(input.deviceId, () => this.registerNow(input))
  }

  updatePush(input: PersonalDeviceUpdatePushInput & Called): Promise<PersonalDevicePushResult> {
    return this.serialised(input.deviceId, () => this.updateNow(input))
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

  /** Seal and send one notification to one phone. Never throws for a relay answer. */
  async send(deviceId: number, notification: CanonicalNotification): Promise<PushSendResult> {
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
    let built: Awaited<ReturnType<typeof buildRelayPush>>
    try {
      built = await buildRelayPush({
        notification,
        publicKeyJwk: row.body.publicKeyJwk,
        threadId: `device-${deviceId}`,
      })
    } catch (err: unknown) {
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
    const outcome = await this.ports.relay.send({
      baseUrl: row.body.relayBaseUrl,
      credential: row.sendCredential,
      payload: built.payload,
      priority: built.priority,
    })
    switch (outcome.kind) {
      case 'sent':
        return { status: 'sent', trimmed: built.trimmed }
      case 'relay-disabled':
        if (!this.relayDisabledLogged) {
          this.relayDisabledLogged = true
          this.ports.logger.warn(
            'personal device push dropped: the relay is disabled (404); further drops are not logged',
            { tags: { deviceId }, meta: { relay: row.body.relayBaseUrl } },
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
          meta: { status: outcome.status, reason: outcome.reason },
        })
        return { status: 'failed', reason: outcome.reason }
    }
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
    if (!isAcceptableRelayUrl(input.relay.baseUrl)) {
      this.ports.logger.warn('personal device push refused: the relay address is not acceptable', {
        tags: { deviceId },
      })
      throw personalDeviceError('push-relay-invalid', deviceId)
    }
    await this.assertKey(deviceId, input.publicKeyJwk)
    const existing = await this.ports.store.getResolved(deviceId)
    const now = this.ports.now()
    await this.ports.store.put(deviceId, {
      installationId: input.installationId,
      platform: input.platform,
      appId: input.appId,
      environment: input.environment,
      relayBaseUrl: input.relay.baseUrl,
      relayDeviceId: input.relay.relayDeviceId,
      sendCredential: input.relay.sendCredential,
      publicKeyJwk: input.publicKeyJwk,
      keyFingerprint: input.keyFingerprint,
      apnsToken: input.apnsToken,
      state: 'active',
      registeredAt: existing?.body.registeredAt ?? now,
      updatedAt: now,
    })
    this.ports.logger.info('personal device push registered', {
      tags: { deviceId },
      meta: { appId: input.appId, relayDeviceId: input.relay.relayDeviceId },
    })
    this.ports.emit({ deviceId, change: 'registered' })
    // A reinstall registers a NEW relay device; the one it replaces is revoked with its own credential.
    if (existing !== null && existing.body.relayDeviceId !== input.relay.relayDeviceId) {
      await this.revokeReplaced(deviceId, existing.body, existing.sendCredential)
    }
    return { ok: true }
  }

  private async revokeReplaced(
    deviceId: number,
    body: PushRegistrationBody,
    credential: string,
  ): Promise<void> {
    try {
      const outcome = await this.ports.relay.revoke({
        baseUrl: body.relayBaseUrl,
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
    if ((input.publicKeyJwk === undefined) !== (input.keyFingerprint === undefined)) {
      throw personalDeviceError('push-key-invalid', deviceId)
    }
    const partial: Record<string, unknown> = {
      state: 'active',
      lostReason: null,
      updatedAt: this.ports.now(),
    }
    if (input.apnsToken !== undefined) partial.apnsToken = input.apnsToken
    if (input.sendCredential !== undefined) partial.sendCredential = input.sendCredential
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
        key: input.publicKeyJwk !== undefined,
        credential: input.sendCredential !== undefined,
      },
    })
    this.ports.emit({ deviceId, change: 'updated' })
    return { ok: true }
  }

  private async unregisterNow(
    input: PersonalDeviceRef & Called,
  ): Promise<PersonalDeviceUnregisterPushResult> {
    const deviceId = input.deviceId
    await this.ownedDevice(deviceId, input.caller)
    const row = await this.ports.store.getResolved(deviceId)
    if (row === null) {
      if ((await this.ports.store.get(deviceId)) === null) return { revoked: false }
      await this.ports.store.delete(deviceId)
      return { revoked: true }
    }
    await this.revokeAndForget(deviceId, row.body, row.sendCredential, 'unregistered')
    return { revoked: true }
  }

  /** Revoke at the relay, then delete the row. A network error throws and keeps the row. */
  private async revokeAndForget(
    deviceId: number,
    body: PushRegistrationBody,
    credential: string,
    reason: string,
  ): Promise<void> {
    let outcome: Awaited<ReturnType<RelayClient['revoke']>>
    try {
      outcome = await this.ports.relay.revoke({
        baseUrl: body.relayBaseUrl,
        relayDeviceId: body.relayDeviceId,
        credential,
      })
    } catch (err: unknown) {
      this.ports.logger.warn('personal device push revoke failed: it will be retried', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
      throw err
    }
    if (outcome === 'unauthorized') {
      this.ports.logger.warn('personal device push: the relay no longer accepts this credential', {
        tags: { deviceId },
        meta: { relayDeviceId: body.relayDeviceId },
      })
    }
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

  private assertInstallation(device: PushDeviceView, installationId: string): void {
    if (device.installationId !== installationId) {
      this.ports.logger.warn('personal device push refused: another installation', {
        tags: { deviceId: device.deviceId },
      })
      throw personalDeviceError('installation-mismatch', device.deviceId)
    }
  }
}
