/** The issue-ready markdown of `track_funnel`: problem, what happened, findings, what could not be determined. */
import { z } from 'zod'
import { logSection } from '../analysis/log-section.js'
import { type LogExcerpt, LogExcerptSchema } from '../analysis/logs.js'
import { mdTable } from '../analysis/output.js'
import type { ClassFunnel, WhyNotEntry } from './core.js'

export interface FunnelReportInput {
  readonly camera: { readonly deviceId: number; readonly name: string | null }
  readonly window: {
    readonly days: number
    readonly since: string
    readonly until: string
    readonly timeZone: string
    readonly timeZoneNote: string
  }
  readonly totals: { readonly motion: number; readonly object: number } | null
  readonly episodesRead: number | null
  readonly withTrack: number | null
  readonly decidedNoTrack: number | null
  readonly noDecision: number | null
  readonly funnels: readonly ClassFunnel[]
  readonly suppressed: readonly WhyNotEntry[] | null
  readonly bornUnmeasured: readonly WhyNotEntry[]
  readonly cameraState: { readonly read: boolean; readonly switchedOff: readonly string[] | null }
  readonly unmatched: readonly {
    readonly at: string
    readonly trigger: string | null
    readonly nearest: unknown
  }[]
  readonly unmatchedTotal: number
  readonly eventLogs: readonly { readonly at: string; readonly logs: LogExcerpt }[]
  readonly drill: Record<string, unknown> | null
  readonly comparison: readonly string[]
  readonly unreadable: readonly string[]
  readonly notRecorded: readonly string[]
}

const num = (v: number | null): string => (v === null ? 'unknown' : String(v))
const rate = (v: number | null): string => (v === null ? 'n/a' : `${v}%`)

const DrillSchema = z.looseObject({
  notifications: z.looseObject({
    read: z.boolean(),
    reason: z.string().optional(),
    matchedBy: z.string().optional(),
    entries: z
      .array(
        z.looseObject({
          id: z.string(),
          firedAt: z.string(),
          rule: z.string(),
          status: z.string(),
          path: z.array(z.string()),
          logs: LogExcerptSchema,
        }),
      )
      .optional(),
  }),
})

function drillSection(drill: Record<string, unknown>): string[] {
  const parsed = DrillSchema.safeParse(drill)
  if (!parsed.success) return ['```json', JSON.stringify(drill, null, 2), '```']
  const n = parsed.data.notifications
  if (!n.read)
    return [`_Notification history not available from the hub API: ${n.reason ?? 'unknown'}_`]
  const entries = n.entries ?? []
  if (entries.length === 0) return ['_No notification matched the requested time or id._']
  return entries.flatMap((e) => [
    `#### Notification ${e.id} (${e.rule}, ${e.status}, fired ${e.firedAt})`,
    ...e.path.map((p) => `- ${p}`),
    '',
    logSection(e.logs, 'nothing logged for this camera near the notification'),
    '',
  ])
}

export function buildFunnelReport(i: FunnelReportInput): string {
  const label =
    i.camera.name === null
      ? `camera ${i.camera.deviceId}`
      : `${i.camera.name} (device ${i.camera.deviceId})`
  const out: string[] = []
  out.push(`## Track funnel: ${label}`, '')
  out.push('### Problem', '')
  out.push(
    `Events on ${label} between ${i.window.since} and ${i.window.until} (${i.window.timeZone}: ${i.window.timeZoneNote}; last ${i.window.days} day(s)): which motion and detection events became tracks, which did not, and the recorded reason.`,
    '',
  )
  out.push('### What happened', '')
  out.push(
    `- Motion episodes: ${num(i.totals?.motion ?? null)} in the window (${num(i.episodesRead)} read). With a track: ${num(i.withTrack)}. A birth decision but no track: ${num(i.decidedNoTrack)}. No decision recorded at all: ${num(i.noDecision)}.`,
    `- Object events: ${num(i.totals?.object ?? null)}.`,
  )
  if (i.cameraState.read && (i.cameraState.switchedOff?.length ?? 0) > 0) {
    out.push(
      `- Functions switched off on this camera right now: ${i.cameraState.switchedOff?.join(', ')}.`,
    )
  }
  out.push('')
  if (i.funnels.length > 0) {
    out.push(
      mdTable(
        [
          'class',
          'object events',
          'candidates',
          'confirmed',
          'fallback',
          'suppressed',
          'tracks born',
          'parked',
          'candidate to gate',
          'gate to track',
          'track to media',
        ],
        i.funnels.map((f) => [
          f.className,
          String(f.objectEvents),
          num(f.candidates),
          num(f.confirmed),
          num(f.exhaustedFallback),
          num(f.suppressed),
          num(f.tracksBorn),
          num(f.tracksParked),
          rate(f.conversionPct.candidateToPassedGate),
          rate(f.conversionPct.passedGateToTrack),
          rate(f.conversionPct.trackToCompleteMedia),
        ]),
      ),
      '',
    )
  }
  out.push('### Findings', '')
  if (i.suppressed === null)
    out.push(
      '_The birth-decision ledger could not be read, so suppression reasons are unknown._',
      '',
    )
  else if (i.suppressed.length === 0)
    out.push('No birth candidate was suppressed in the window.', '')
  else {
    out.push('Suppressed birth candidates, by recorded reason:', '')
    out.push(
      mdTable(
        ['reason', 'count', 'share', 'meaning', 'governing setting (current value)'],
        i.suppressed.map((r) => [
          r.reason,
          num(r.count),
          rate(r.sharePct),
          r.meaning,
          r.settings.map((s) => `${s.key}=${s.read ? String(s.value) : 'not reported'}`).join(', '),
        ]),
      ),
      '',
    )
  }
  if (i.bornUnmeasured.length > 0) {
    out.push(
      `Became tracks without a measurement (exhausted-fallback): ${i.bornUnmeasured.map((r) => `${r.reason} x${num(r.count)}`).join(', ')}.`,
      '',
    )
  }
  if (i.comparison.length > 0)
    out.push('Against the other cameras of the cluster:', ...i.comparison.map((c) => `- ${c}`), '')
  out.push(`Motion episodes with no track (${i.unmatchedTotal}), newest first:`, '')
  if (i.unmatched.length > 0) {
    out.push(
      mdTable(
        ['time', 'trigger', 'nearest birth decision'],
        i.unmatched.map((u) => [u.at, u.trigger ?? 'unknown', describeNearest(u.nearest)]),
      ),
      '',
    )
  }
  if (i.drill !== null) {
    out.push('### Notification drill-down', '', ...drillSection(i.drill), '')
  }
  out.push('### Server log excerpts', '')
  if (i.eventLogs.length === 0) out.push('_No log excerpts requested._', '')
  for (const e of i.eventLogs)
    out.push(
      `#### Around ${e.at}`,
      '',
      logSection(e.logs, 'nothing logged for this camera near the event'),
      '',
    )
  out.push('### What could not be determined', '')
  for (const n of i.notRecorded) out.push(`- ${n}`)
  for (const u of i.unreadable) out.push(`- not available from the hub API: ${u}`)
  return out.join('\n')
}

const NearestSchema = z.looseObject({
  verdict: z.string(),
  reason: z.string().nullable(),
  className: z.string().optional(),
  deltaSec: z.number(),
  bestScore: z.number().nullable().optional(),
})

/** One cell for the nearest birth decision: words, with the offset signed (negative = before the episode). */
function describeNearest(nearest: unknown): string {
  if (typeof nearest === 'string') return nearest
  const parsed = NearestSchema.safeParse(nearest)
  if (!parsed.success) return JSON.stringify(nearest)
  const d = parsed.data
  const score = d.bestScore === null || d.bestScore === undefined ? '' : `, score ${d.bestScore}`
  return `${d.verdict}${d.reason === null || d.reason === d.verdict ? '' : ` (${d.reason})`}${d.className === undefined ? '' : ` ${d.className}`}${score}, ${d.deltaSec} s from the episode`
}
