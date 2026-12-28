/**
 * The notifications sent about one track (planning#1377), derived from the notification centre's
 * history by `trackId`. Nothing is stored a second time: the outbox row IS the record.
 *
 * - A piece fused into the asked track (D683 L2) keeps its notification under the piece's id, so
 *   the read widens to the asked id plus every id the alias store says was absorbed into it.
 * - A notification centre that cannot answer is `unavailable`, never an empty list (D315, D393).
 * - An image past its shelf is `expired` per artifact, never silently missing.
 */
import type {
  NcHistoryEntry,
  TrackNotification,
  TrackNotificationArtifact,
  TrackNotificationsResult,
} from '@dominevo/types'

const HISTORY_LIMIT = 500

/** The slice of `ctx.api.notificationRules` the read needs; `ctx.api` satisfies it. */
export interface TrackNotificationsApi {
  readonly getHistory: (input: {
    filter: { deviceId: number; trackIds: string[]; limit: number }
  }) => Promise<{
    entries: readonly NcHistoryEntry[]
    trackHistory?: { historyFrom: number | null; truncated: boolean }
  }>
  readonly resolveArtifactUrl: (input: { artifactId: string }) => Promise<{ url: string | null }>
}

export interface TrackNotificationsDeps {
  readonly api: () => TrackNotificationsApi
  /** Every id absorbed into one of `ids` by an L2 fusion. */
  readonly aliasesOf: (ids: readonly string[]) => Promise<readonly string[]>
  readonly warn: (message: string, deviceId: number, error: unknown) => void
}

async function artifactState(
  deps: TrackNotificationsDeps,
  deviceId: number,
  artifactId: string,
): Promise<TrackNotificationArtifact> {
  try {
    const { url } = await deps.api().resolveArtifactUrl({ artifactId })
    return url === null
      ? { artifactId, state: 'expired', url: null }
      : { artifactId, state: 'available', url }
  } catch (error) {
    deps.warn('track notification artifact could not be resolved', deviceId, error)
    return { artifactId, state: 'unknown', url: null }
  }
}

/** One notification per (rule, source track): its deliveries grouped as targets. */
function groupDeliveries(
  entries: readonly NcHistoryEntry[],
): readonly (readonly NcHistoryEntry[])[] {
  const groups = new Map<string, NcHistoryEntry[]>()
  for (const entry of entries) {
    const key = `${entry.ruleId}\u0000${entry.trackId ?? entry.recordId}`
    const list = groups.get(key)
    if (list) list.push(entry)
    else groups.set(key, [entry])
  }
  return [...groups.values()]
}

export async function listTrackNotifications(
  deps: TrackNotificationsDeps,
  input: { readonly deviceId: number; readonly trackId: string },
): Promise<TrackNotificationsResult> {
  const { deviceId, trackId } = input
  let ids: string[]
  try {
    ids = [trackId, ...(await deps.aliasesOf([trackId]))]
  } catch (error) {
    // Without the fusion map a notified piece fused into this track would be missing from the
    // answer: say so rather than answer for the asked id alone (D315).
    deps.warn('track notifications: fusion map unreadable', deviceId, error)
    return { outcome: 'unavailable', reason: 'alias-read-failed' }
  }
  let entries: readonly NcHistoryEntry[]
  let historyFrom: number | null = null
  let truncated = false
  try {
    const answer = await deps.api().getHistory({
      filter: { deviceId, trackIds: ids.slice(0, 200), limit: HISTORY_LIMIT },
    })
    entries = answer.entries
    historyFrom = answer.trackHistory?.historyFrom ?? null
    truncated = answer.trackHistory?.truncated ?? false
  } catch (error) {
    deps.warn('track notifications: the notification centre could not answer', deviceId, error)
    return {
      outcome: 'unavailable',
      reason: error instanceof Error ? error.message : String(error),
    }
  }
  const notifications: TrackNotification[] = []
  // A row another rule replaced (planning#1481), or whose recipient stopped the camera
  // (planning#1504), reached nobody: not a notification of the track.
  const reached = entries.filter(
    (e) => e.replacedBy === undefined && e.stoppedByRecipient === undefined,
  )
  for (const group of groupDeliveries(reached)) {
    const first = group[0]
    if (first === undefined) continue
    const artifactIds = [...new Set(group.flatMap((e) => e.artifactIds ?? []))]
    const sent = group.filter((e) => e.status === 'sent').map((e) => e.updatedAt)
    const title = group.find((e) => e.title !== undefined)?.title
    const body = group.find((e) => e.body !== undefined)?.body
    notifications.push({
      ruleId: first.ruleId,
      ruleName: first.ruleName,
      sentAt: sent.length > 0 ? Math.max(...sent) : Math.max(...group.map((e) => e.createdAt)),
      sourceTrackId: first.trackId ?? first.recordId,
      ...(title !== undefined ? { title } : {}),
      ...(body !== undefined ? { body } : {}),
      targets: group.map((e) => ({
        targetId: e.targetId,
        status: e.status,
        ...(e.error !== undefined ? { error: e.error } : {}),
      })),
      artifacts: await Promise.all(artifactIds.map((id) => artifactState(deps, deviceId, id))),
    })
  }
  notifications.sort((a, b) => b.sentAt - a.sentAt)
  return { outcome: 'ok', notifications, historyFrom, truncated }
}
