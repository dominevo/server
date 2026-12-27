import {
  type CapCaller,
  PERSONAL_DEVICE_MIN_REPORT_SPACING_MS,
  type PersonalDeviceAdoptInput,
  type PersonalDevicePositionAccess,
  type PersonalDeviceRef,
  type PersonalDeviceRegisterInput,
  type PersonalDeviceReportInput,
  type PersonalDeviceReportResult,
  type PersonalDeviceSummary,
} from '@dominevo/types'
import { personalDeviceError } from './personal-device-errors.js'
import {
  chooseSurvivor,
  isFoldable,
  type MergeCandidate,
  mergeDuplicate,
} from './personal-device-merge.js'
import type { PersonalDeviceHandle, PersonalDevicePorts } from './personal-device-ports.js'

/** How long an unowned device must stay unowned before the sweep removes it. */
export const SWEEP_CONFIRM_DELAY_MS = 30_000

/** A provider input carries the session the router injected; it is never in the wire schema. */
interface Called {
  readonly caller: CapCaller
}

function samePositionAccess(
  a: PersonalDevicePositionAccess | null,
  b: PersonalDevicePositionAccess,
): boolean {
  return (
    a !== null &&
    a.background === b.background &&
    a.permission === b.permission &&
    a.precise === b.precise &&
    a.sent === b.sent
  )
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
  /** The tail of each device's report chain. */
  private readonly reports = new Map<number, Promise<undefined>>()

  constructor(private readonly ports: PersonalDevicePorts) {}

  register(input: PersonalDeviceRegisterInput & Called): Promise<PersonalDeviceRef> {
    return this.serialised(() => this.registerNow(input))
  }

  async listMine(input: Called): Promise<PersonalDeviceSummary[]> {
    const summaries: PersonalDeviceSummary[] = []
    for (const handle of this.ports.handles()) {
      const snapshot = handle.snapshot()
      // Matches the REGISTRANT (kept on the device): another user's device costs no owner lookup.
      // Edge, documented: after an admin reassigns the owner, the new owner keeps report and
      // unregister (they check the real owner) but does not see the device here.
      if (snapshot.userId !== input.caller.userId) continue
      if (!(await this.isOwnedBy(handle.deviceId, input.caller.userId))) continue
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

  report(input: PersonalDeviceReportInput & Called): Promise<PersonalDeviceReportResult> {
    // Two reports of one device must not both pass the spacing check before either is applied.
    const previous = this.reports.get(input.deviceId) ?? Promise.resolve()
    const next = previous.then(
      () => this.reportNow(input),
      () => this.reportNow(input),
    )
    const tail = next.then(
      () => undefined,
      () => undefined,
    )
    this.reports.set(input.deviceId, tail)
    void tail.then(() => {
      if (this.reports.get(input.deviceId) === tail) this.reports.delete(input.deviceId)
    })
    return next
  }

  /**
   * Remove personal devices nothing owns: the leftover of a registration that died between the
   * create and the owner. A device is removed only when device-manager answers "row present, no
   * owner" twice, {@link SWEEP_CONFIRM_DELAY_MS} apart; a missing row or a failed read is
   * `unknown` and removes nothing (D49). Each pass runs in the registration queue, so it never
   * meets a registration in flight.
   */
  async sweepUnowned(): Promise<number> {
    const candidates = await this.serialised(() => this.unownedNow([...this.ports.handles()]))
    if (candidates.length === 0) return 0
    await this.ports.delay(SWEEP_CONFIRM_DELAY_MS)
    return this.serialised(async () => {
      let removed = 0
      for (const deviceId of await this.unownedNow(
        candidates.flatMap((id) => this.ports.handle(id) ?? []),
      )) {
        try {
          this.ports.logger.warn('personal device removed: it has no owner', {
            tags: { deviceId },
          })
          await this.ports.removeDevice(deviceId)
          removed += 1
        } catch (err: unknown) {
          this.ports.logger.warn('personal device owner sweep could not remove a device', {
            tags: { deviceId },
            meta: { error: err instanceof Error ? err.message : String(err) },
          })
        }
      }
      return removed
    })
  }

  /** The ids, among these handles, whose row is present with no owner right now. */
  private async unownedNow(handles: readonly PersonalDeviceHandle[]): Promise<number[]> {
    const unowned: number[] = []
    for (const handle of handles) {
      try {
        if ((await this.ports.ownerState(handle.deviceId)).kind === 'unowned') {
          unowned.push(handle.deviceId)
        }
      } catch (err: unknown) {
        this.ports.logger.warn('personal device owner sweep skipped a device', {
          tags: { deviceId: handle.deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
      }
    }
    return unowned
  }

  private async reportNow(
    input: PersonalDeviceReportInput & Called,
  ): Promise<PersonalDeviceReportResult> {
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
    this.logPositionAccess(handle, snapshot.positionAccess)
    if (outcome.locationsSorted) {
      this.ports.logger.debug('personal device report: fixes were out of order, sorted by fixAt', {
        tags: { deviceId: handle.deviceId },
      })
    }
    if (outcome.locationsIgnored !== null) {
      this.ports.logger.warn('personal device location fixes ignored', {
        tags: { deviceId: handle.deviceId },
        meta: {
          stale: outcome.locationsIgnored.stale,
          future: outcome.locationsIgnored.future,
          applied: outcome.locationsApplied,
        },
      })
    }
    // The phone keeps the fixes and sends them again: the live position was not moved, so they are
    // still newer than the stored one. The spacing rule holds the retry for its few seconds only.
    if (outcome.trail === 'not-recorded') return { accepted: false, reason: 'trail-not-recorded' }
    if (outcome.trail === 'recorded') this.ports.trailRecorded(handle.deviceId)
    return { accepted: true }
  }

  /** One line when the phone says something else than last time about its background position. */
  private logPositionAccess(
    handle: PersonalDeviceHandle,
    before: PersonalDevicePositionAccess | null,
  ): void {
    const after = handle.snapshot().positionAccess
    if (after === null || samePositionAccess(before, after)) return
    this.ports.logger.info('personal device position access changed', {
      tags: { deviceId: handle.deviceId },
      meta: { from: before, to: after },
    })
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
    const matches = await this.matchesOf(input.installationId, userId)
    if (matches.length > 0) {
      const survivor = chooseSurvivor(matches)
      const handle = survivor.handle
      if (!survivor.owned) {
        // The leftover of a registration that died between the create and the owner: it already
        // matched this caller's (user, installation), so it is claimed, not duplicated.
        this.ports.logger.warn('personal device registration: an unowned device is claimed', {
          tags: { deviceId: handle.deviceId },
        })
        await this.ports.setOwner(handle.deviceId, userId)
      }
      const appVersionFrom = survivor.snapshot.appVersion
      await handle.refreshInfo(input)
      this.ports.logger.info('personal device registration: info refreshed', {
        tags: { deviceId: handle.deviceId },
        meta: { outcome: 'matched', appVersionFrom, appVersionTo: input.appVersion },
      })
      await this.mergeDuplicates(survivor, matches)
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
      try {
        await this.ports.removeDevice(handle.deviceId)
      } catch (removeErr: unknown) {
        // The sweep at the next hub start removes it; the caller still gets the original failure.
        this.ports.logger.error('personal device left without an owner: its removal failed too', {
          tags: { deviceId: handle.deviceId },
          meta: { error: removeErr instanceof Error ? removeErr.message : String(removeErr) },
        })
      }
      throw err
    }
    this.ports.logger.info('personal device registered', {
      tags: { deviceId: handle.deviceId },
      meta: { kind: input.kind, userId },
    })
    this.ports.logger.info('personal device registration: device created', {
      tags: { deviceId: handle.deviceId },
      meta: { outcome: 'created', appVersionFrom: null, appVersionTo: input.appVersion },
    })
    return { deviceId: handle.deviceId }
  }

  /**
   * Every device that matches one (user, installation), owner read included. An owner that cannot
   * be read yet is a transient refusal to retry, never a second device for the same phone and never a
   * merge on a read that did not answer. No typed code fits without a cap change, so this stays a
   * plain error.
   */
  private async matchesOf(installationId: string, userId: string): Promise<MergeCandidate[]> {
    const matches: MergeCandidate[] = []
    for (const handle of this.ports.handles()) {
      const snapshot = handle.snapshot()
      if (snapshot.installationId !== installationId || snapshot.userId !== userId) continue
      const owner = await this.ports.ownerState(handle.deviceId)
      if (owner.kind === 'owned' && owner.userId !== userId) continue
      if (owner.kind === 'unknown') {
        this.ports.logger.warn('personal device registration refused: the owner is not readable', {
          tags: { deviceId: handle.deviceId },
        })
        throw new Error(
          'This installation is already registered and its owner is not readable yet: retry',
        )
      }
      matches.push({ handle, snapshot, owned: owner.kind === 'owned' })
    }
    return matches
  }

  /** Fold the other records of the same phone into the survivor. Never fails the registration. */
  private async mergeDuplicates(
    survivor: MergeCandidate,
    matches: readonly MergeCandidate[],
  ): Promise<void> {
    const duplicates = matches.filter((other) => other !== survivor && isFoldable(survivor, other))
    // The app reports with the id it saved at setup and nothing in a registration says which record
    // that is. A record that reported is the only evidence: with none, any pick can strand the app.
    if (duplicates.length > 0 && matches.every((m) => m.snapshot.lastReportAt === null)) {
      for (const duplicate of duplicates) {
        this.ports.logger.warn(
          'personal device merge skipped: no record has reported yet, so the survivor cannot be told',
          {
            tags: { deviceId: duplicate.handle.deviceId },
            meta: { survivorDeviceId: survivor.handle.deviceId, records: matches.length },
          },
        )
      }
      return
    }
    for (const duplicate of duplicates) {
      try {
        await mergeDuplicate(
          {
            logger: this.ports.logger,
            merge: this.ports.merge,
            removeDevice: (deviceId) => this.ports.removeDevice(deviceId),
          },
          survivor.handle.deviceId,
          duplicate.handle.deviceId,
        )
      } catch (err: unknown) {
        this.ports.logger.warn('personal device merge failed: the duplicate is kept', {
          tags: { deviceId: duplicate.handle.deviceId },
          meta: {
            survivorDeviceId: survivor.handle.deviceId,
            error: err instanceof Error ? err.message : String(err),
          },
        })
      }
    }
  }

  private async adoptNow(input: PersonalDeviceAdoptInput & Called): Promise<PersonalDeviceRef> {
    const userId = input.caller.userId
    const handle = await this.ownedHandle(input.deviceId, input.caller)
    const placeholders: PersonalDeviceHandle[] = []
    for (const other of this.ports.handles()) {
      if (other.deviceId === handle.deviceId) continue
      const snapshot = other.snapshot()
      if (snapshot.installationId !== input.installationId || snapshot.userId !== userId) continue
      if (!(await this.isOwnedBy(other.deviceId, userId))) continue
      if (snapshot.lastReportAt !== null) {
        throw personalDeviceError('installation-in-use', other.deviceId)
      }
      placeholders.push(other)
    }
    await handle.rebind(input.installationId)
    // The new installation registered itself before the pick: its empty record was the placeholder,
    // and goes only once the rebind has held.
    for (const placeholder of placeholders) await this.ports.removeDevice(placeholder.deviceId)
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
