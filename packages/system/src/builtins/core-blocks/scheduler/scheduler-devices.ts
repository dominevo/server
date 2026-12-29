/**
 * The devices a scheduler names (planning#1464), read and rewritten through the
 * ONE walker of device references (`mapDeviceIds`): step targets at any depth,
 * every `when` leaf of `activeWhen` (scheduler, profile) and of a point's
 * `conditions` and step guards. Nothing here lists a place by hand, so a place
 * the walker learns later serves a scheduler too.
 *
 * Writes go through the scheduler STORE, not through the service's save: the
 * save refuses a scheduler that names any device that no longer exists, and an
 * unrelated missing device must not block a re-point. The engine is reloaded
 * after a write. A hold in progress on the old id is not released on it: the
 * reload re-applies the window against the new body, so the hold now keeps the
 * new device and the old one is left as the hold last set it.
 */
import {
  deviceIdsNamedIn,
  type IScopedLogger,
  namesDeviceId,
  removeDeviceFromSteps,
  repointDeviceIds,
  type Scheduler,
} from '@dominevo/types'
import { type SchedulerRowBody, SchedulerRowBodySchema } from '../record-kinds.js'
import type { SchedulersStore } from './scheduler-store.js'

export type SchedulerRepointOutcome =
  | 'would-repoint'
  | 'repointed'
  | 'unreadable'
  | 'changed-meanwhile'

export interface SchedulerRepointed {
  readonly schedulerId: string
  readonly name: string
  readonly outcome: SchedulerRepointOutcome
  readonly detail: string
}

export interface SchedulerDropped {
  readonly schedulerId: string
  readonly name: string
  /** Step targets that lost the device but still act on others. */
  readonly narrowedTargets: number
  /** Steps that named only the device and went. */
  readonly removedSteps: number
  /** Points left without a step and dropped with them. */
  readonly removedPoints: number
  /** No step left anywhere: the scheduler is kept and switched off. */
  readonly switchedOff: boolean
  /** A condition (or a guard) still names the device: kept, reported as missing. */
  readonly stillNames: boolean
  readonly written: boolean
}

function bodyOf(scheduler: Scheduler): SchedulerRowBody {
  const { id: _id, ...body } = scheduler
  return body
}

/** The scheduler with `from` replaced by `to`; null when it names neither. */
export function schedulerRepointed(
  scheduler: Scheduler,
  from: number,
  to: number,
): { readonly body: SchedulerRowBody } | { readonly error: string } | null {
  const walked = repointDeviceIds(bodyOf(scheduler), from, to)
  if (!walked.changed) return null
  const parsed = SchedulerRowBodySchema.safeParse(walked.value)
  return parsed.success
    ? { body: parsed.data }
    : { error: parsed.error.issues[0]?.message ?? 'the re-pointed scheduler does not parse' }
}

/** What deleting `deviceId` does to a scheduler: null when it names the device nowhere. */
export function schedulerWithoutDevice(
  scheduler: Scheduler,
  deviceId: number,
):
  | {
      readonly body: SchedulerRowBody
      readonly report: Omit<SchedulerDropped, 'schedulerId' | 'name' | 'written'>
    }
  | { readonly error: string }
  | null {
  const before = bodyOf(scheduler)
  if (!namesDeviceId(before, deviceId)) return null
  let narrowedTargets = 0
  let removedSteps = 0
  let removedPoints = 0
  const profiles = before.profiles.map((profile) => ({
    ...profile,
    points: profile.points.flatMap((point) => {
      const removal = removeDeviceFromSteps(point.steps, deviceId)
      narrowedTargets += removal.narrowed
      removedSteps += removal.removedSteps
      const steps = Array.isArray(removal.value) ? removal.value : point.steps
      if (point.mode !== 'release' && steps.length === 0 && point.steps.length > 0) {
        removedPoints += 1
        return []
      }
      return [{ ...point, steps }]
    }),
  }))
  const nothingActs =
    removedSteps > 0 &&
    profiles.every((profile) => profile.points.every((point) => point.steps.length === 0))
  const next = { ...before, profiles, ...(nothingActs ? { enabled: false } : {}) }
  const parsed = SchedulerRowBodySchema.safeParse(next)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'the scheduler does not parse without it' }
  }
  return {
    body: parsed.data,
    report: {
      narrowedTargets,
      removedSteps,
      removedPoints,
      switchedOff: nothingActs && before.enabled,
      stillNames: namesDeviceId(parsed.data, deviceId),
    },
  }
}

export interface SchedulerDevices {
  /** Every scheduler that names the device, with the ids it names. Reads only. */
  naming(deviceId: number): Promise<readonly Scheduler[]>
  /** Every device id a scheduler names, with how many schedulers name it (listDeviceData). */
  countByDevice(): Promise<ReadonlyMap<number, number>>
  /** `selects` limits the move to the schedulers (by id) it accepts; absent, every one. */
  repoint(
    from: number,
    to: number,
    dryRun: boolean,
    selects?: (schedulerId: string) => boolean,
  ): Promise<readonly SchedulerRepointed[]>
  drop(deviceId: number): Promise<readonly SchedulerDropped[]>
}

export interface SchedulerDevicesDeps {
  readonly store: SchedulersStore
  readonly reload: () => Promise<void>
  readonly logger: IScopedLogger
}

export function createSchedulerDevices(deps: SchedulerDevicesDeps): SchedulerDevices {
  return {
    naming: async (deviceId) =>
      (await deps.store.list()).filter((s) => namesDeviceId(bodyOf(s), deviceId)),

    countByDevice: async () => {
      const counts = new Map<number, number>()
      for (const scheduler of await deps.store.list()) {
        for (const id of deviceIdsNamedIn(bodyOf(scheduler)))
          counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      return counts
    },

    repoint: async (from, to, dryRun, selects) => {
      const out: SchedulerRepointed[] = []
      let written = 0
      for (const scheduler of await deps.store.list()) {
        if (selects !== undefined && !selects(scheduler.id)) continue
        const change = schedulerRepointed(scheduler, from, to)
        if (change === null) continue
        const base = { schedulerId: scheduler.id, name: scheduler.name }
        if ('error' in change) {
          deps.logger.warn('scheduler: not re-pointed, the result does not parse', {
            tags: { deviceId: from },
            meta: { schedulerId: scheduler.id, to, error: change.error },
          })
          out.push({ ...base, outcome: 'unreadable', detail: change.error })
          continue
        }
        if (dryRun) {
          out.push({ ...base, outcome: 'would-repoint', detail: `device ${from} becomes ${to}` })
          continue
        }
        if (!(await deps.store.replaceBody(scheduler, change.body))) {
          deps.logger.warn('scheduler: not re-pointed, it was edited meanwhile', {
            tags: { deviceId: from },
            meta: { schedulerId: scheduler.id, to },
          })
          out.push({
            ...base,
            outcome: 'changed-meanwhile',
            detail: 'the scheduler was edited while it was being re-pointed: re-point it yourself',
          })
          continue
        }
        written += 1
        deps.logger.info('scheduler: re-pointed', {
          tags: { deviceId: from },
          meta: { schedulerId: scheduler.id, to },
        })
        out.push({ ...base, outcome: 'repointed', detail: `device ${from} became ${to}` })
      }
      if (written > 0) await deps.reload()
      return out
    },

    drop: async (deviceId) => {
      const out: SchedulerDropped[] = []
      let written = 0
      for (const scheduler of await deps.store.list()) {
        const change = schedulerWithoutDevice(scheduler, deviceId)
        if (change === null) continue
        const base = { schedulerId: scheduler.id, name: scheduler.name }
        if ('error' in change) {
          deps.logger.warn('scheduler: still names a deleted device, it could not be rewritten', {
            tags: { deviceId },
            meta: { schedulerId: scheduler.id, error: change.error },
          })
          out.push({
            ...base,
            narrowedTargets: 0,
            removedSteps: 0,
            removedPoints: 0,
            switchedOff: false,
            stillNames: true,
            written: false,
          })
          continue
        }
        const { report } = change
        const changed =
          report.narrowedTargets + report.removedSteps + report.removedPoints > 0 ||
          report.switchedOff
        const ok = changed && (await deps.store.replaceBody(scheduler, change.body))
        if (ok) written += 1
        if (changed && !ok) {
          deps.logger.warn('scheduler: still names a deleted device, it was edited meanwhile', {
            tags: { deviceId },
            meta: { schedulerId: scheduler.id },
          })
        }
        if (ok && report.switchedOff) {
          deps.logger.warn(
            'scheduler: kept and switched off, its last step named the deleted device',
            { tags: { deviceId }, meta: { schedulerId: scheduler.id } },
          )
        }
        if (report.stillNames) {
          deps.logger.warn('scheduler: a condition still names a deleted device, kept as it is', {
            tags: { deviceId },
            meta: { schedulerId: scheduler.id },
          })
        }
        out.push({
          ...base,
          ...report,
          stillNames: report.stillNames || (changed && !ok),
          written: ok,
        })
      }
      if (written > 0) await deps.reload()
      return out
    },
  }
}
