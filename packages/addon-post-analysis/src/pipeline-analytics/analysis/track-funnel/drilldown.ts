/** The notification drill-down of `track_funnel`: one delivery, back through its event and track to a decision or to none. */
import type { NcHistoryEntry, NcHistoryFilter, NcRule, TrackFunnelResult } from '@dominevo/types'
import { attempt } from '../read.js'
import { formatLocalTime } from '../time.js'
import {
  type Decision,
  type Episode,
  type FunnelTrack,
  isPassage,
  nearestDecision,
  type ObjectRow,
} from './core.js'

/** The notification history ceiling (`NC_HISTORY_LIMIT_MAX`): one page, truncation is stated. */
const NOTIFICATION_PAGE = 500

/** The slice of a delivery row the drill-down reads. */
export type HistoryEntry = Pick<
  NcHistoryEntry,
  | 'id'
  | 'ruleId'
  | 'ruleName'
  | 'recordKind'
  | 'recordId'
  | 'trackId'
  | 'status'
  | 'createdAt'
  | 'subject'
>
/** The slice of a notification rule the drill-down reads. */
export interface RuleSlice {
  readonly enabled?: NcRule['enabled']
  readonly conditions?: unknown
}

/** The notification reads the drill-down needs; `ctx.api.notificationRules` satisfies them. */
export interface NotificationPorts {
  readonly getHistory: (
    filter: NcHistoryFilter,
  ) => Promise<{ readonly entries: readonly HistoryEntry[] }>
  readonly getRule: (ruleId: string) => Promise<{ readonly rule: RuleSlice | null }>
}

type DrillDown = NonNullable<TrackFunnelResult['drillDown']>
type Around = NonNullable<DrillDown['aroundRequested']>

const NEAR_MS = 5 * 60_000

export async function drillDown(
  ports: NotificationPorts,
  deviceId: number,
  anchorAt: number | null,
  notificationId: string | undefined,
  ctx: {
    since: number
    until: number
    windowMs: number
    tz: string
    episodes: readonly Episode[] | null
    objects: readonly ObjectRow[] | null
    tracks: readonly FunnelTrack[] | null
    decisions: readonly Decision[] | null
  },
): Promise<DrillDown> {
  const history = await attempt(() =>
    ports.getHistory({
      deviceId,
      since: ctx.since,
      until: ctx.until,
      limit: NOTIFICATION_PAGE,
    }),
  )
  if (!history.ok) {
    return { notifications: { read: false, reason: history.reason } }
  }
  const all = history.value.entries
  const byId =
    notificationId === undefined
      ? []
      : all.filter((e) => e.id.startsWith(notificationId) || e.id === notificationId)
  const near =
    anchorAt === null
      ? []
      : all
          .filter((e) => Math.abs(e.createdAt - anchorAt) <= NEAR_MS)
          .toSorted((a, b) => Math.abs(a.createdAt - anchorAt) - Math.abs(b.createdAt - anchorAt))
  const picked = (byId.length > 0 ? byId : near).slice(0, 5)
  const notifications = await Promise.all(
    picked.map(async (e) => {
      const subjectAt = e.subject?.timestamp ?? e.createdAt
      const rule = await attempt(() => ports.getRule(e.ruleId))
      const track =
        e.trackId === undefined ? null : (ctx.tracks?.find((t) => t.trackId === e.trackId) ?? null)
      const decision =
        e.trackId === undefined
          ? null
          : (ctx.decisions?.find((d) => d.sourceTrackId === e.trackId) ?? null)
      const objectEvent =
        e.recordKind === 'object-event'
          ? (ctx.objects?.find((o) => String(o.id) === e.recordId) ?? null)
          : null
      const path: string[] = []
      if (e.recordKind === 'object-event' || e.recordKind === 'track-end') {
        path.push(
          `${e.recordKind} ${e.recordId}` +
            (objectEvent === null
              ? ' (not in the object-event sample)'
              : ` (${objectEvent.className})`),
        )
        path.push(
          e.trackId === undefined
            ? 'no track id on the delivery: the event carries no track'
            : track === null
              ? `track ${e.trackId} (not among the camera's tracks read in this window)`
              : `track ${e.trackId} (${track.className}, ${(track.lastSeen - track.firstSeen) / 1000}s)`,
        )
        path.push(
          decision === null
            ? 'no birth decision recorded for that track (ledger row trimmed, or the gate was off)'
            : `birth decision: ${decision.verdict}${decision.reason ? ` / ${decision.reason}` : ''}`,
        )
      } else {
        path.push(
          `${e.recordKind} ${e.recordId}: a ${e.recordKind} notification does not descend from a track — nothing was ever going to be promoted`,
        )
      }
      return {
        id: e.id,
        firedAt: formatLocalTime(e.createdAt, ctx.tz),
        rule: e.ruleName,
        status: e.status,
        recordKind: e.recordKind,
        recordId: e.recordId,
        trackId: e.trackId ?? null,
        subject: e.subject ?? null,
        ruleConditions: rule.ok ? recordOrNull(rule.value.rule?.conditions) : null,
        ruleEnabled: rule.ok ? (rule.value.rule?.enabled ?? null) : null,
        ruleUnreadable: rule.ok ? null : rule.reason,
        path,
        around: around(subjectAt, ctx),
      }
    }),
  )
  return {
    notifications: {
      read: true,
      scanned: all.length,
      scanTruncated: all.length >= NOTIFICATION_PAGE,
      matchedBy: byId.length > 0 ? 'notificationId' : 'time (±5 min)',
      found: notifications.length,
      entries: notifications,
    },
    ...(notifications.length === 0 && anchorAt !== null
      ? { aroundRequested: around(anchorAt, ctx) }
      : {}),
  }
}

function around(
  at: number,
  ctx: {
    windowMs: number
    tz: string
    episodes: readonly Episode[] | null
    objects: readonly ObjectRow[] | null
    tracks: readonly FunnelTrack[] | null
    decisions: readonly Decision[] | null
  },
): Around {
  const from = at - ctx.windowMs
  const to = at + ctx.windowMs
  const slice = <T>(rows: readonly T[] | null, f: (r: T) => boolean): T[] | null =>
    rows === null ? null : rows.filter(f)
  const episodes = slice(ctx.episodes, (e) => e.timestamp >= from && e.timestamp <= to)
  const objects = slice(ctx.objects, (o) => o.timestamp >= from && o.timestamp <= to)
  const tracks = slice(ctx.tracks, (t) => isPassage(t) && t.firstSeen <= to && t.lastSeen >= from)
  const decisions = slice(ctx.decisions, (d) => d.at >= from && d.at <= to)
  const classes = new Map<string, number>()
  for (const o of objects ?? []) classes.set(o.className, (classes.get(o.className) ?? 0) + 1)
  return {
    interval: `${formatLocalTime(from, ctx.tz)} .. ${formatLocalTime(to, ctx.tz)}`,
    motionEpisodes: episodes === null ? null : episodes.length,
    objectEvents: objects === null ? null : Object.fromEntries(classes),
    tracks:
      tracks === null
        ? null
        : tracks.slice(0, 10).map((t) => ({
            trackId: t.trackId,
            className: t.className,
            firstSeen: formatLocalTime(t.firstSeen, ctx.tz),
            seconds: Math.round((t.lastSeen - t.firstSeen) / 1000),
          })),
    decisions:
      decisions === null
        ? null
        : decisions.slice(0, 10).map((d) => ({
            at: formatLocalTime(d.at, ctx.tz),
            className: d.className,
            verdict: d.verdict,
            reason: d.reason ?? null,
            bestScore: d.bestScore ?? null,
          })),
    nearestDecision:
      ctx.decisions === null
        ? null
        : (nearestDecision(at, ctx.decisions, 5 * 60_000) ?? 'no decision recorded within 5 min'),
  }
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return Object.fromEntries(Object.entries(value))
}
