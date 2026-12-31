/**
 * One unreachable device, one notice per recipient (planning#1773).
 *
 * Two doors tell the same fact: a device fault that says "not reachable"
 * (`DeviceFault.statesReachability`) and the `device-offline` notice. The fault
 * comes first and is never held. The SECOND telling is left out, for a recipient
 * only when the first one really reached them: judged at drain, on the winner's
 * durable row, like a rule that replaces another (`replace-cover.ts`) — a
 * muted, snoozed, limited or failed send has no `deliveredAt` and leaves
 * nothing out.
 *
 *  - `device-offline` is left out when the recipient was told a reachability
 *    fault of this device whose episode is still open, raised since the device
 *    was last online;
 *  - a fault notice with ONLY reachability faults is left out when the recipient
 *    was already told the offline of the outage the device is still in.
 *
 * Both only when the first telling is RECENT (`NC_REACHABILITY_WINDOW_MS`): the
 * ledgers may keep an outage or an episode that ended unseen (the centre was
 * down, another fault holds the episode open), and an old telling says nothing
 * about today's outage.
 *
 * Anything unknown sends. Alarm and critical rows are never left out.
 */
import {
  NC_COVER_CRITICAL_PRIORITY,
  NC_COVER_RECHECK_MS,
  NC_COVER_SETTLE_MS,
} from './replace-cover.js'
import type { NcOutboxEntry } from './outbox.js'

/** What the judge asks of the centre's own durable ledgers. `undefined` = not known. */
export interface NcReachabilityLedgers {
  isEpisodeOpen(episodeId: string): boolean | undefined
  offlineSince(deviceId: number): number | undefined
}

/** The row being judged, and the rows that may already have told its fact. */
export interface NcReachabilityQuestion {
  /** The earliest creation time a telling row may have. */
  readonly since: number
  /** Is this row a telling of the same fact? */
  readonly tells: (row: NcOutboxEntry) => boolean
  /** The offline waits for a fault notice still in flight; a fault never waits. */
  readonly waits: boolean
}

/** How old a telling may be, against the row it silences. Longer than the offline holdoff. */
export const NC_REACHABILITY_WINDOW_MS = 15 * 60_000

const EPISODE_PREFIX = 'alert:'

/** The question this row raises, `null` when it is sent whatever else was told. */
export function reachabilityQuestion(
  entry: NcOutboxEntry,
  ledgers: NcReachabilityLedgers,
): NcReachabilityQuestion | null {
  const { payload } = entry
  const system = payload.subject.systemEvent
  if (system === undefined || system.alarmSource !== undefined) return null
  if (payload.synthetic === true || payload.group !== undefined) return null
  if (payload.alarmMatch === true || payload.priority >= NC_COVER_CRITICAL_PRIORITY) return null
  const recent = entry.createdAt - NC_REACHABILITY_WINDOW_MS
  if (system.kind === 'device-offline') {
    if (system.onlineSince === undefined) return null
    return {
      since: Math.max(system.onlineSince, recent),
      waits: true,
      tells: (row) => {
        const told = row.payload.subject.systemEvent
        return (
          told?.reachability !== undefined &&
          told.subject.startsWith(EPISODE_PREFIX) &&
          ledgers.isEpisodeOpen(told.subject.slice(EPISODE_PREFIX.length)) === true
        )
      },
    }
  }
  if (system.reachability !== 'only') return null
  const since = ledgers.offlineSince(entry.deviceId)
  if (since === undefined) return null
  return {
    since: Math.max(since, recent),
    waits: false,
    tells: (row) => row.payload.subject.systemEvent?.kind === 'device-offline',
  }
}

export type NcReachabilityVerdict =
  | { readonly kind: 'send' }
  | { readonly kind: 'told'; readonly by: NcOutboxEntry }
  | { readonly kind: 'wait'; readonly until: number }

export interface NcTellingCandidate {
  readonly row: NcOutboxEntry
  readonly deliveredAt?: number
  readonly unsettled: boolean
}

export function judgeReachability(input: {
  readonly question: NcReachabilityQuestion
  readonly entry: NcOutboxEntry
  readonly candidates: readonly NcTellingCandidate[]
  readonly now: number
}): NcReachabilityVerdict {
  let wait = false
  for (const candidate of input.candidates) {
    if (candidate.row.id === input.entry.id || !input.question.tells(candidate.row)) continue
    if (candidate.deliveredAt !== undefined) return { kind: 'told', by: candidate.row }
    if (candidate.unsettled && input.question.waits) wait = true
  }
  if (wait && input.now < input.entry.createdAt + NC_COVER_SETTLE_MS) {
    return { kind: 'wait', until: input.now + NC_COVER_RECHECK_MS }
  }
  return { kind: 'send' }
}
