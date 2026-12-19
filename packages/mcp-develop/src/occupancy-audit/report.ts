/** The issue-ready markdown of `occupancy_audit`: problem, timeline, findings per flip, verdict, what could not be determined. */
import { logSection } from '../analysis/log-section.js'
import type { LogExcerpt } from '../analysis/logs.js'
import { mdTable } from '../analysis/output.js'
import type { OccupancyFlip } from './edges.js'
import type { RegistryEvent } from './registry.js'
import type { FlipVerdict } from './verdict.js'

export interface AuditedFlip {
  readonly at: string
  readonly atMs: number
  readonly source: OccupancyFlip['source']
  readonly edge: OccupancyFlip['edge']
  readonly className: string | null
  readonly firedNotifications: readonly {
    rule: string
    deliveries: number
    statuses: readonly string[]
    firedAt: string
  }[]
  readonly occluders: readonly { trackId: string; className: string; from: string; to: string }[]
  readonly sameClassTracks: readonly { trackId: string; className: string; seconds: number }[]
  readonly registryNear: readonly RegistryEvent[]
  readonly verdict: FlipVerdict
  readonly logs: LogExcerpt
}

export interface RuleRow {
  readonly ruleId: string
  readonly name: string
  readonly enabled: boolean | null
  readonly op: string | null
  readonly className: string | null
  readonly count: number | null
  readonly sustainSeconds: number | null
}

export interface ParkedRow {
  readonly entryId: string
  readonly className: string
  readonly firstSeen: string
  readonly parkedSince: string
  readonly lastConfirmed: string
}

export interface OccupancyReportInput {
  readonly camera: { readonly deviceId: number; readonly name: string | null }
  readonly zone: { readonly id: string; readonly name: string }
  readonly window: {
    readonly from: string
    readonly to: string
    readonly timeZone: string
    readonly timeZoneNote: string
  }
  readonly rules: readonly RuleRow[] | null
  readonly nowOccupancy: {
    readonly total: number
    readonly byClass: Readonly<Record<string, number>>
  } | null
  readonly parkedNow: readonly ParkedRow[]
  readonly totalFlips: number
  readonly flips: readonly AuditedFlip[]
  readonly notAvailable: readonly string[]
}

const EDGE_WORDS: Record<OccupancyFlip['edge'], string> = {
  occupied: 'became occupied',
  free: 'became free',
  flicker: 'flickered (mixed samples inside one 5-minute bucket)',
}

function registryLine(e: RegistryEvent, at: (ms: number) => string): string {
  const bits = [
    e.kind,
    e.entryId === null ? null : `entry ${e.entryId}`,
    e.cause === null ? null : `cause ${e.cause}`,
    e.reason === null ? null : `reason ${e.reason}`,
    e.absentReads === null ? null : `absentReads ${e.absentReads}`,
    e.strikeAgeMs === null ? null : `strikeAgeMs ${e.strikeAgeMs}`,
    e.armedBy === null ? null : `armedBy ${e.armedBy}`,
  ].filter((b): b is string => b !== null)
  return `${at(0)} ${bits.join(', ')}`
}

export function buildOccupancyReport(i: OccupancyReportInput): string {
  const cam =
    i.camera.name === null
      ? `camera ${i.camera.deviceId}`
      : `${i.camera.name} (device ${i.camera.deviceId})`
  const out: string[] = []
  out.push(`## Occupancy audit: ${cam}, zone "${i.zone.name}"`, '')
  out.push('### Problem', '')
  out.push(
    `Zone occupancy flipped between ${i.window.from} and ${i.window.to} (${i.window.timeZone}: ${i.window.timeZoneNote}): ${i.totalFlips} flip(s) found, ${i.flips.length} analysed. Question: was each flip real?`,
    '',
  )
  out.push('### State now', '')
  out.push(
    i.nowOccupancy === null
      ? '_The live reading is not available from the hub API (no snapshot)._'
      : `Occupancy now: ${i.nowOccupancy.total} (${
          Object.entries(i.nowOccupancy.byClass)
            .map(([c, n]) => `${c} ${n}`)
            .join(', ') || 'none'
        }).`,
    '',
  )
  if (i.parkedNow.length > 0) {
    out.push(
      mdTable(
        ['parked entry', 'class', 'first seen', 'parked since', 'last confirmed'],
        i.parkedNow.map((p) => [
          p.entryId,
          p.className,
          p.firstSeen,
          p.parkedSince,
          p.lastConfirmed,
        ]),
      ),
      '',
    )
  }
  out.push('Rules listening to this zone:', '')
  if (i.rules === null)
    out.push('_not available from the hub API: the rule list could not be read_', '')
  else if (i.rules.length === 0) out.push('_No notification rule listens to this zone._', '')
  else {
    out.push(
      mdTable(
        ['rule', 'enabled', 'op', 'class', 'count', 'sustain (s)'],
        i.rules.map((r) => [
          r.name,
          String(r.enabled),
          r.op ?? '',
          r.className ?? 'any',
          String(r.count ?? ''),
          String(r.sustainSeconds ?? ''),
        ]),
      ),
      '',
    )
  }
  out.push('### Timeline', '')
  if (i.flips.length === 0) out.push('_No flip found in the window._', '')
  else {
    out.push(
      mdTable(
        ['time', 'edge', 'class', 'source', 'notifications fired', 'verdict'],
        i.flips.map((f) => [
          f.at,
          EDGE_WORDS[f.edge],
          f.className ?? '',
          f.source === 'notification' ? 'committed edge' : 'series (5 min)',
          f.firedNotifications.length === 0
            ? 'none'
            : f.firedNotifications
                .map((n) => `${n.rule} x${n.deliveries} (${n.statuses.join('/')})`)
                .join('; '),
          f.verdict.verdict,
        ]),
      ),
      '',
    )
  }
  out.push('### Findings per flip', '')
  for (const f of i.flips) {
    out.push(`#### ${f.at}: ${EDGE_WORDS[f.edge]} (${f.verdict.verdict})`, '')
    for (const e of f.verdict.evidence) out.push(`- ${e}`)
    if (f.occluders.length > 0) {
      out.push(
        `- Tracks of another class in the zone around it: ${f.occluders.map((o) => `${o.className} ${o.trackId} (${o.from} .. ${o.to})`).join('; ')}`,
      )
    }
    if (f.sameClassTracks.length > 0) {
      out.push(
        `- Same-class tracks in the zone around it: ${f.sameClassTracks.map((t) => `${t.trackId} (${t.seconds} s)`).join('; ')}`,
      )
    }
    if (f.registryNear.length > 0) {
      out.push('- Registry events within two minutes:')
      for (const e of f.registryNear) out.push(`  - ${registryLine(e, () => formatShort(e.atMs))}`)
    }
    for (const m of f.verdict.missing) out.push(`- Not determinable: ${m}`)
    out.push('', logSection(f.logs, 'nothing logged for this camera near the flip'), '')
  }
  out.push('### What could not be determined (not available from the hub API)', '')
  for (const n of i.notAvailable) out.push(`- ${n}`)
  return out.join('\n')
}

function formatShort(ms: number): string {
  return new Date(ms).toISOString()
}
