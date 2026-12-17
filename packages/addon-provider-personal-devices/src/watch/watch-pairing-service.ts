import {
  type CapCaller,
  type DeviceTokenMintResult,
  type IScopedLogger,
  type PersonalDeviceCancelWatchPairingInput,
  type PersonalDeviceCreateWatchPairingInput,
  type PersonalDeviceRegisterInput,
  type PersonalDeviceWatchPairing,
  type WatchCredential,
  type WatchPairRedeemBody,
  type WatchPairResult,
} from '@dominevo/types'
import { personalDeviceError } from '../personal-device-errors.js'
import type { PersonalDeviceHandle } from '../personal-device-ports.js'
import type { WatchPairingStore } from './watch-pairing-store.js'

/** The hub facts a paired watch is told. */
export interface WatchHubFacts {
  readonly hubId: string
  readonly hubName: string
  readonly mediaBase: { readonly public: string | null; readonly local: string | null }
}

export interface WatchPairingPorts {
  readonly logger: IScopedLogger
  readonly store: WatchPairingStore
  readonly now: () => number
  handles(): readonly PersonalDeviceHandle[]
  handle(deviceId: number): PersonalDeviceHandle | null
  ownerOf(deviceId: number): Promise<string | null>
  createDevice(
    input: PersonalDeviceRegisterInput,
    userId: string,
    pairedWith: number,
  ): Promise<PersonalDeviceHandle>
  setOwner(deviceId: number, userId: string): Promise<void>
  removeDevice(deviceId: number): Promise<void>
  /** The watch credential of one device for its owner; the hub's `mintDeviceToken`, surface `watch`. */
  mint(input: {
    readonly deviceId: number
    readonly ownerUserId: string
    readonly force: boolean
  }): Promise<DeviceTokenMintResult>
  hub(): Promise<WatchHubFacts>
}

/** What a redeem answers; every refusal is the same `invalid`. */
export type WatchRedeemOutcome =
  | { readonly status: 'paired'; readonly result: WatchPairResult }
  | { readonly status: 'invalid' }
  | { readonly status: 'failed' }

/** What a credential refresh answers. */
export type WatchRefreshOutcome =
  | { readonly status: 'rotated'; readonly credential: WatchCredential }
  | { readonly status: 'fresh'; readonly expiresAt: number }
  | { readonly status: 'refused' }

interface Called {
  readonly caller: CapCaller
}

/**
 * The watch pairing grant (planning#1282, D1190): the phone's signed-in session asks for a
 * one-shot grant, the watch redeems it for a device of its own and a credential of its own. The
 * grant is the only authority at the redeem, and every refusal there is the same `invalid`.
 */
export class WatchPairingService {
  /** Redeems change which device answers an installation; one at a time. */
  private writes: Promise<unknown> = Promise.resolve()

  constructor(private readonly ports: WatchPairingPorts) {}

  async create(
    input: PersonalDeviceCreateWatchPairingInput & Called,
  ): Promise<PersonalDeviceWatchPairing> {
    const { caller } = input
    // A device credential belongs to a phone's extension or a watch: it never mints another one.
    if (caller.deviceBinding !== undefined) {
      this.ports.logger.warn('watch pairing refused: the caller is a device credential', {
        tags: { deviceId: caller.deviceBinding },
      })
      throw personalDeviceError('not-a-session', input.deviceId)
    }
    const phone = this.ports.handle(input.deviceId)
    if (phone === null) throw personalDeviceError('not-found', input.deviceId)
    if ((await this.ports.ownerOf(input.deviceId)) !== caller.userId) {
      throw personalDeviceError('not-owner', input.deviceId)
    }
    const snapshot = phone.snapshot()
    if (snapshot.kind !== 'phone') throw personalDeviceError('not-a-phone', input.deviceId)
    if (snapshot.installationId !== input.installationId) {
      throw personalDeviceError('installation-mismatch', input.deviceId)
    }
    const created = this.ports.store.create({
      userId: caller.userId,
      phoneId: input.deviceId,
      installationId: input.installationId,
    })
    if (created === null) {
      this.ports.logger.warn('watch pairing refused: too many live grants', {
        tags: { deviceId: input.deviceId },
      })
      throw personalDeviceError('too-many-pairings', input.deviceId)
    }
    this.ports.logger.info('watch pairing created', {
      tags: { deviceId: input.deviceId },
      meta: { pairingId: created.pairingId, expiresAt: created.expiresAt },
    })
    return created
  }

  cancel(input: PersonalDeviceCancelWatchPairingInput & Called): { cancelled: boolean } {
    const cancelled = this.ports.store.cancel(input.caller.userId, input.pairingId)
    this.ports.logger.info('watch pairing cancelled', {
      meta: { pairingId: input.pairingId, cancelled },
    })
    return { cancelled }
  }

  redeem(body: WatchPairRedeemBody): Promise<WatchRedeemOutcome> {
    const next = this.writes.then(
      () => this.redeemNow(body),
      () => this.redeemNow(body),
    )
    this.writes = next.catch(() => undefined)
    return next
  }

  /** Refresh a watch's own credential under the hub's rotation rules (30 days, rotate under half). */
  async refresh(deviceId: number, userId: string): Promise<WatchRefreshOutcome> {
    const handle = this.ports.handle(deviceId)
    if (handle === null || handle.snapshot().kind !== 'watch') return { status: 'refused' }
    if ((await this.ports.ownerOf(deviceId)) !== userId) return { status: 'refused' }
    const minted = await this.ports.mint({ deviceId, ownerUserId: userId, force: false })
    if (minted.status === 'refused') return { status: 'refused' }
    if (minted.status === 'fresh') return { status: 'fresh', expiresAt: minted.expiresAt }
    return { status: 'rotated', credential: this.credentialOf(minted.token, minted.expiresAt) }
  }

  private credentialOf(token: string, expiresAt: number): WatchCredential {
    const at = this.ports.now()
    return { token, expiresAt, refreshAfter: at + Math.max(0, expiresAt - at) / 2 }
  }

  private async redeemNow(body: WatchPairRedeemBody): Promise<WatchRedeemOutcome> {
    const { logger } = this.ports
    const pending = this.ports.store.consume(body.grant)
    if (pending === null) {
      logger.info('watch pairing refused: unknown, spent or expired grant')
      return { status: 'invalid' }
    }
    const refuse = (why: string): WatchRedeemOutcome => {
      logger.warn('watch pairing refused', {
        tags: { deviceId: pending.phoneId },
        meta: { why, pairingId: pending.pairingId },
      })
      return { status: 'invalid' }
    }
    const phone = this.ports.handle(pending.phoneId)
    if (phone === null) return refuse('phone-gone')
    const phoneSnapshot = phone.snapshot()
    if (phoneSnapshot.kind !== 'phone') return refuse('not-a-phone')
    if (phoneSnapshot.installationId !== pending.installationId) return refuse('phone-rebound')
    if ((await this.ports.ownerOf(pending.phoneId)) !== pending.userId) return refuse('not-owner')

    const info: PersonalDeviceRegisterInput = {
      installationId: body.installationId,
      name: body.name,
      kind: 'watch',
      model: body.model,
      osName: body.osName,
      osVersion: body.osVersion,
      appVersion: body.appVersion,
    }
    const existing = await this.watchToAdopt(body, pending.userId)
    if (existing === 'refused') return refuse('replace-target')
    try {
      const target = existing ?? (await this.createWatch(info, pending.userId, pending.phoneId))
      const minted = await this.ports.mint({
        deviceId: target.deviceId,
        ownerUserId: pending.userId,
        force: true,
      })
      if (minted.status !== 'ok') {
        logger.warn('watch pairing failed: the credential was not minted', {
          tags: { deviceId: target.deviceId },
          meta: { status: minted.status },
        })
        if (existing === null) await this.ports.removeDevice(target.deviceId)
        return { status: 'failed' }
      }
      if (existing !== null) {
        // The mint came first: a refusal above leaves the old watch exactly as it was, with its
        // working credential. The mint supersedes the old tokens (they end after the rotation
        // grace); a revoke-all here would end the new token too.
        await existing.refreshInfo(info)
        await existing.pairWith(pending.phoneId, body.installationId)
      }
      const hub = await this.ports.hub()
      logger.info('watch paired', {
        tags: { deviceId: target.deviceId },
        meta: { phoneId: pending.phoneId, adopted: existing !== null },
      })
      return {
        status: 'paired',
        result: {
          deviceId: target.deviceId,
          credential: this.credentialOf(minted.token, minted.expiresAt),
          hubId: hub.hubId,
          hubName: hub.hubName,
          mediaBase: hub.mediaBase,
        },
      }
    } catch (err: unknown) {
      logger.error('watch pairing failed', {
        tags: { deviceId: pending.phoneId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return { status: 'failed' }
    }
  }

  /**
   * The watch of this owner the pairing takes over: the one `replaceDeviceId` names, else the
   * one that already runs as this installation. `null` = a new device; `'refused'` = the named
   * one is not an own watch.
   */
  private async watchToAdopt(
    body: WatchPairRedeemBody,
    userId: string,
  ): Promise<PersonalDeviceHandle | null | 'refused'> {
    if (body.replaceDeviceId !== undefined) {
      const named = this.ports.handle(body.replaceDeviceId)
      if (named === null || named.snapshot().kind !== 'watch') return 'refused'
      return (await this.ports.ownerOf(named.deviceId)) === userId ? named : 'refused'
    }
    for (const handle of this.ports.handles()) {
      const snapshot = handle.snapshot()
      if (snapshot.kind !== 'watch' || snapshot.installationId !== body.installationId) continue
      if (snapshot.userId === userId && (await this.ports.ownerOf(handle.deviceId)) === userId) {
        return handle
      }
    }
    return null
  }

  private async createWatch(
    info: PersonalDeviceRegisterInput,
    userId: string,
    phoneId: number,
  ): Promise<PersonalDeviceHandle> {
    const handle = await this.ports.createDevice(info, userId, phoneId)
    try {
      await this.ports.setOwner(handle.deviceId, userId)
    } catch (err: unknown) {
      // An unowned personal device is visible to everyone: it must not outlive this call.
      await this.ports.removeDevice(handle.deviceId).catch(() => undefined)
      throw err
    }
    return handle
  }
}
