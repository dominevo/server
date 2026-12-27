/** What the scheduler engine's one queue holds, and which point an entry is about. */
import type { Scheduler, SchedulerPoint, SchedulerProfile } from '@dominevo/types'

export type QueueEntry =
  | {
      readonly kind: 'point'
      readonly at: number
      readonly schedulerId: string
      readonly profileId: string
      readonly pointId: string
    }
  | {
      readonly kind: 'wake'
      readonly at: number
      readonly schedulerId: string
    }

export type PointEntry = Extract<QueueEntry, { kind: 'point' }>

export interface PlacedPoint {
  readonly scheduler: Scheduler
  readonly profile: SchedulerProfile
  readonly point: SchedulerPoint
}

/** The point of an entry; `null` when it is not there any more. */
export function pointOf(schedulers: readonly Scheduler[], entry: PointEntry): PlacedPoint | null {
  const scheduler = schedulers.find((s) => s.id === entry.schedulerId)
  const profile = scheduler?.profiles.find((p) => p.id === entry.profileId)
  const point = profile?.points.find((p) => p.id === entry.pointId)
  return scheduler === undefined || profile === undefined || point === undefined
    ? null
    : { scheduler, profile, point }
}

/** The same moment of the same thing: it is queued once. */
export function isSameEntry(a: QueueEntry, b: QueueEntry): boolean {
  if (a.at !== b.at || a.schedulerId !== b.schedulerId) return false
  if (a.kind === 'wake' || b.kind === 'wake') return a.kind === b.kind
  return a.profileId === b.profileId && a.pointId === b.pointId
}
