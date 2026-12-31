import type { IScopedLogger } from '@dominevo/types'
import type { CallPhone } from './doorbell-call-service.js'

/**
 * Who may see each doorbell that has a call list, held in memory: a phone rings only while its
 * owner may see the doorbell (administrators always may; the hub's matcher says so).
 *
 * The press reads the memory only (D49). It is refreshed off that path: when the lists are loaded
 * or saved, when the phones are restored, when a device changes, and on a period, because a change
 * of a person's access is announced to nobody. A read that fails keeps the last known answer, and
 * what was never known lets the phone ring. A read that never settles is let go after a bound and
 * counts as failed, so it cannot hold back the reads after it.
 */

/** As often as the hub judges open media again (`OPEN_MEDIA_REVIEW_MS`). */
export const DOORBELL_ACCESS_REFRESH_MS = 30_000

/** How long one read may take before it counts as failed. */
export const DOORBELL_ACCESS_READ_TIMEOUT_MS = 10_000

export interface DoorbellCallAccessPorts {
  readonly logger: IScopedLogger
  /** Run `run` once after `ms`; the answer cancels it. */
  after(ms: number, run: () => void): () => void
  /** The doorbells that have a call list. */
  doorbells(): readonly number[]
  phones(): readonly CallPhone[]
  /** Who owns a device now. */
  ownerOf(deviceId: number): Promise<string | null>
  /** Which of `userIds` may open the device (`auth.usersWhoSeeDevice`). */
  usersWhoSeeDevice(deviceId: number, userIds: readonly string[]): Promise<readonly string[]>
}

export class DoorbellCallAccess {
  private readonly owners = new Map<number, string>()
  private readonly seen = new Map<number, ReadonlyMap<string, boolean>>()
  private running: Promise<void> | null = null
  private stale = false

  constructor(private readonly ports: DoorbellCallAccessPorts) {}

  mayRing(doorbellDeviceId: number, phone: CallPhone): boolean {
    const owner = this.owners.get(phone.deviceId) ?? phone.userId
    return this.seen.get(doorbellDeviceId)?.get(owner) ?? true
  }

  /** Read again. A call made while a read is out gets one more read after it. Never rejects. */
  refresh(): Promise<void> {
    this.stale = true
    this.running ??= this.drain()
    return this.running
  }

  private async drain(): Promise<void> {
    try {
      while (this.stale) {
        this.stale = false
        await this.readAll()
      }
    } finally {
      this.running = null
    }
  }

  private async readAll(): Promise<void> {
    const doorbells = this.ports.doorbells()
    if (doorbells.length === 0) return
    const phones = this.ports.phones()
    await Promise.all(phones.map((phone) => this.readOwner(phone.deviceId)))
    const userIds = [
      ...new Set(phones.map((phone) => this.owners.get(phone.deviceId) ?? phone.userId)),
    ]
    if (userIds.length === 0) return
    await Promise.all(doorbells.map((doorbellId) => this.readDoorbell(doorbellId, userIds)))
  }

  private async readOwner(phoneDeviceId: number): Promise<void> {
    try {
      const owner = await this.bounded(this.ports.ownerOf(phoneDeviceId))
      if (owner === null) this.owners.delete(phoneDeviceId)
      else this.owners.set(phoneDeviceId, owner)
    } catch (err: unknown) {
      this.failed(phoneDeviceId, 'who owns this phone', err)
    }
  }

  private async readDoorbell(doorbellId: number, userIds: readonly string[]): Promise<void> {
    try {
      const may = new Set(await this.bounded(this.ports.usersWhoSeeDevice(doorbellId, userIds)))
      this.seen.set(doorbellId, new Map(userIds.map((id) => [id, may.has(id)])))
    } catch (err: unknown) {
      this.failed(doorbellId, 'who may see this doorbell', err)
    }
  }

  /** `read`, or a failure once the bound runs out; a late answer is then ignored. */
  private async bounded<T>(read: Promise<T>): Promise<T> {
    let cancel = (): void => {}
    const expired = new Promise<never>((_resolve, reject) => {
      cancel = this.ports.after(DOORBELL_ACCESS_READ_TIMEOUT_MS, () =>
        reject(new Error(`no answer in ${DOORBELL_ACCESS_READ_TIMEOUT_MS} ms`)),
      )
    })
    try {
      return await Promise.race([read, expired])
    } finally {
      cancel()
    }
  }

  private failed(deviceId: number, what: string, err: unknown): void {
    this.ports.logger.warn(`doorbell call access: ${what} could not be read, last answer kept`, {
      tags: { deviceId },
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
  }
}
