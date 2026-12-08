import {
  type CapCaller,
  PERSONAL_DEVICE_MIN_REPORT_SPACING_MS,
  type PersonalDeviceAdoptInput,
  type PersonalDeviceRef,
  type PersonalDeviceRegisterInput,
  type PersonalDeviceReportInput,
  type PersonalDeviceReportResult,
  type PersonalDeviceSummary,
} from '@dominevo/types'
import { personalDeviceError } from './personal-device-errors.js'
import type { PersonalDeviceHandle, PersonalDevicePorts } from './personal-device-ports.js'

/** A provider input carries the session the router injected; it is never in the wire schema. */
interface Called {
  readonly caller: CapCaller
}

/**
 * The app-facing behaviour of `personal-device-app`: every method runs as the caller, a device
 * belongs to the user who registered it and reports only from the installation that did.
 * The kernel is reached through {@link PersonalDevicePorts}, so this class holds the rules and
 * nothing else.
 */
export class PersonalDeviceService {
  /** Register and adopt change which device answers a key; one at a time, or two calls make two. */
  private writes: Promise<unknown> = Promise.resolve()

  constructor(private readonly ports: PersonalDevicePorts) {}

  register(input: PersonalDeviceRegisterInput & Called): Promise<PersonalDeviceRef> {
    return this.serialised(() => this.registerNow(input))
  }

  async listMine(input: Called): Promise<PersonalDeviceSummary[]> {
    const summaries: PersonalDeviceSummary[] = []
    for (const handle of this.ports.handles()) {
      if (!(await this.isOwnedBy(handle.deviceId, input.caller.userId))) continue
      const snapshot = handle.snapshot()
      summaries.push({
        deviceId: handle.deviceId,
        installationId: snapshot.installationId,
        name: snapshot.name,
        kind: snapshot.kind,
        model: snapshot.model,
        lastReportAt: snapshot.lastReportAt,
      })
    }
    return summaries
  }

  adopt(input: PersonalDeviceAdoptInput & Called): Promise<PersonalDeviceRef> {
    return this.serialised(() => this.adoptNow(input))
  }

  async report(input: PersonalDeviceReportInput & Called): Promise<PersonalDeviceReportResult> {
    const handle = await this.ownedHandle(input.deviceId, input.caller)
    const snapshot = handle.snapshot()
    if (snapshot.installationId !== input.installationId) {
      this.ports.logger.warn('personal device report refused: another installation', {
        tags: { deviceId: handle.deviceId },
      })
      throw personalDeviceError('installation-mismatch', handle.deviceId)
    }
    const now = this.ports.now()
    if (
      snapshot.lastReportAt !== null &&
      now - snapshot.lastReportAt < PERSONAL_DEVICE_MIN_REPORT_SPACING_MS
    ) {
      this.ports.logger.warn('personal device report dropped: too soon after the last one', {
        tags: { deviceId: handle.deviceId },
        meta: { sinceLastMs: now - snapshot.lastReportAt },
      })
      return { accepted: false, reason: 'too-soon' }
    }
    const outcome = await handle.applyReport(input, now)
    if (outcome.locationIgnored !== null) {
      this.ports.logger.warn('personal device location ignored: older than the stored fix', {
        tags: { deviceId: handle.deviceId },
        meta: {
          storedFixAt: outcome.locationIgnored.storedFixAt,
          reportedFixAt: outcome.locationIgnored.reportedFixAt,
        },
      })
    }
    return { accepted: true }
  }

  async unregister(input: PersonalDeviceRef & Called): Promise<{ removed: boolean }> {
    const handle = this.ports.handle(input.deviceId)
    if (handle === null) return { removed: false }
    if (!input.caller.isAdmin && !(await this.isOwnedBy(handle.deviceId, input.caller.userId))) {
      throw personalDeviceError('not-owner', handle.deviceId)
    }
    await this.ports.removeDevice(handle.deviceId)
    this.ports.logger.info('personal device unregistered', {
      tags: { deviceId: handle.deviceId },
      meta: { by: input.caller.userId },
    })
    return { removed: true }
  }

  // ── internals ───────────────────────────────────────────────────────

  private serialised<T>(run: () => Promise<T>): Promise<T> {
    const next = this.writes.then(run, run)
    this.writes = next.catch(() => undefined)
    return next
  }

  private async registerNow(
    input: PersonalDeviceRegisterInput & Called,
  ): Promise<PersonalDeviceRef> {
    const userId = input.caller.userId
    for (const handle of this.ports.handles()) {
      const snapshot = handle.snapshot()
      if (snapshot.installationId !== input.installationId || snapshot.userId !== userId) continue
      if (!(await this.isOwnedBy(handle.deviceId, userId))) continue
      await handle.refreshInfo(input)
      return { deviceId: handle.deviceId }
    }
    const handle = await this.ports.createDevice(input, userId)
    try {
      await this.ports.setOwner(handle.deviceId, userId)
    } catch (err: unknown) {
      // An unowned personal device would be visible to everyone: it must not outlive this call.
      this.ports.logger.error('personal device registration undone: the owner could not be set', {
        tags: { deviceId: handle.deviceId },
      })
      await this.ports.removeDevice(handle.deviceId)
      throw err
    }
    this.ports.logger.info('personal device registered', {
      tags: { deviceId: handle.deviceId },
      meta: { kind: input.kind, userId },
    })
    return { deviceId: handle.deviceId }
  }

  private async adoptNow(input: PersonalDeviceAdoptInput & Called): Promise<PersonalDeviceRef> {
    const userId = input.caller.userId
    const handle = await this.ownedHandle(input.deviceId, input.caller)
    for (const other of this.ports.handles()) {
      if (other.deviceId === handle.deviceId) continue
      const snapshot = other.snapshot()
      if (snapshot.installationId !== input.installationId || snapshot.userId !== userId) continue
      if (!(await this.isOwnedBy(other.deviceId, userId))) continue
      if (snapshot.lastReportAt !== null) {
        throw personalDeviceError('installation-in-use', other.deviceId)
      }
      // The new installation registered itself before the pick: its empty record is the placeholder.
      await this.ports.removeDevice(other.deviceId)
    }
    await handle.rebind(input.installationId)
    this.ports.logger.info('personal device adopted by a new installation', {
      tags: { deviceId: handle.deviceId },
    })
    return { deviceId: handle.deviceId }
  }

  /** The live device when the caller owns it; the typed refusal otherwise. */
  private async ownedHandle(deviceId: number, caller: CapCaller): Promise<PersonalDeviceHandle> {
    const handle = this.ports.handle(deviceId)
    if (handle === null) throw personalDeviceError('not-found', deviceId)
    if (!(await this.isOwnedBy(deviceId, caller.userId))) {
      this.ports.logger.warn('personal device call refused: not the owner', {
        tags: { deviceId },
      })
      throw personalDeviceError('not-owner', deviceId)
    }
    return handle
  }

  private async isOwnedBy(deviceId: number, userId: string): Promise<boolean> {
    return (await this.ports.ownerOf(deviceId)) === userId
  }
}
