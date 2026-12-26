/**
 * Whose export is it (planning#1644). An export belongs to the person who asked for it: an
 * administrator reaches every one, anybody else their own, and only while they may still view its
 * camera. A row that names nobody (the system made it, or it is older than the field) is for
 * administrators.
 */
import {
  callerMayView,
  type CapCaller,
  type DataPlaneCaller,
  type ExportRecord,
} from '@dominevo/types'

type Owned = Pick<ExportRecord, 'requestedBy'>

/** Whether this user asked for the export. The camera is a separate question. */
function askedFor(rec: Owned, userId: string): boolean {
  return rec.requestedBy !== undefined && rec.requestedBy === userId
}

/**
 * The download plane: whose export. The camera is judged by the hub, which reads it off the
 * answer (`deviceGate: 'recording-export'`).
 */
export function mayDownload(rec: Owned, caller: DataPlaneCaller): boolean {
  if (caller.kind !== 'person') return false
  return caller.isAdmin || askedFor(rec, caller.userId)
}

/**
 * Whether `caller` reaches the export. No caller is the system itself. The camera is judged with
 * the devices the hub stamped for this very credential, so a token that acts for a person reaches
 * no more than the token itself.
 */
export function mayReach(rec: ExportRecord, caller: CapCaller | undefined): boolean {
  if (caller === undefined || caller.isAdmin) return true
  return askedFor(rec, caller.userId) && callerMayView(caller, rec.deviceId)
}
