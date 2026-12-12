/**
 * "What is this rule doing RIGHT NOW" — the live status behind a rule's title.
 *
 * A rule list answers what an operator ASKED FOR; it never answers what is
 * happening. Two kinds make that gap painful, and they are the two this module
 * serves first:
 *
 *  - an OCCUPANCY rule's whole subject is a live count. "Did it fire?" is
 *    unanswerable from the rule, and the state that would answer it — the
 *    confirmed level and when it last changed — already exists in the watcher's
 *    mirror and in the ZoneAnalytics snapshot the probe reads.
 *  - a TIMELAPSE rule produces one video per window per camera, hours after the
 *    window closed, and for up to thirty minutes of that it is INDISTINGUISH-
 *    ABLE from a rule that produced nothing. "When did it last run, when does it
 *    run next, is it running now" are three facts the stores already hold.
 *
 * SHAPE: a discriminated union on `kind`, so a third rule kind is a new member
 * and never a widened object with half its fields absent. `none` is a real
 * member — "this kind has no live state worth showing" is an answer, and an
 * empty object would read as a failed read.
 *
 * EVERYTHING HERE IS DERIVED, NOTHING IS STORED. A status that were persisted
 * would be a second copy of the watcher's state and would lie the first time a
 * render failed (D62's argument, one level down).
 */

import type { NcOccupancyCondition, NcRule } from '@dominevo/types'
import { z } from 'zod'
import { NcArtifactRecordSchema } from './artifact-index.js'
import type { NcOccupancyProbe } from './occupancy-dry-run.js'
import { type OccupancyStateRow, occupancyKey } from './occupancy-watcher.js'
import { dwellSpecOf, type DwellStatusSnapshot } from './sensor-dwell-watch.js'
import {
  DWELL_GATE_DRY_MS,
  type DwellEpisode,
  type DwellRuleSpec,
  nextDwellDeadline,
} from './sensor-dwell-watcher.js'

/**
 * The live occupancy of the scope ONE rule counts.
 *
 * `count`/`occupied` come from the SAME probe the dry-run uses
 * (`probeOccupancyNow`), so the status and the dry-run can never disagree about
 * a camera. `since` comes from the watcher's CONFIRMED row, which is a
 * different fact and the one the operator actually asks for: the probe reads a
 * level, the watcher records when that level was last confirmed to change.
 */
const NcOccupancyRuleStatusSchema = z.object({
  kind: z.literal('occupancy'),
  deviceId: z.number().int(),
  /** Zone NAME when the snapshot knows one, else the zone id, else absent for
   *  whole-frame — the words a card puts after "in". */
  scope: z.string().optional(),
  /** The class counted; absent = every class. */
  className: z.string().optional(),
  /** The capacity the predicate compares against (`<=C` keys on C+1). */
  threshold: z.number().int(),
  sustainSeconds: z.number().int(),
  /** The count read for the scope. Absent when the probe was unavailable. */
  count: z.number().int().optional(),
  /** `count >= threshold` at the probe. Absent when unavailable. */
  occupied: z.boolean().optional(),
  /** Frame time of the snapshot the count came from — how FRESH it is, which
   *  is a different question from "now". */
  observedAt: z.number().int().optional(),
  /** When the watcher last CONFIRMED a change of this key's level. Absent when
   *  the watcher holds no confirmed row (a cold boot, or a key nothing
   *  watches). */
  since: z.number().int().optional(),
  /** Why there is no count: the two fail-closed shapes of the live path. */
  unavailable: z.enum(['no-snapshot', 'zone-absent']).optional(),
  /** A scope the counter can never answer (a sub-type class) — stated, because
   *  its reading of 0 is pixel-identical to an empty zone. */
  warning: z.string().optional(),
})
export type NcOccupancyRuleStatus = z.infer<typeof NcOccupancyRuleStatusSchema>

/** One camera of a timelapse rule — each renders its own video. */
const NcTimelapseDeviceStatusSchema = z.object({
  deviceId: z.number().int(),
  /** Last successful generation for THIS camera (the per-device map, with the
   *  rule-wide fallback). Absent = never generated. */
  lastGeneratedAt: z.number().int().optional(),
  /** The artefact that generation produced, when it is still on the shelf. */
  lastArtifact: NcArtifactRecordSchema.optional(),
  /** A render this process is waiting on right now. */
  rendering: z
    .object({
      startedAt: z.number().int(),
      windowStartMs: z.number().int(),
      windowEndMs: z.number().int(),
    })
    .optional(),
})
export type NcTimelapseDeviceStatus = z.infer<typeof NcTimelapseDeviceStatusSchema>

const NcTimelapseRuleStatusSchema = z.object({
  kind: z.literal('timelapse'),
  devices: z.array(NcTimelapseDeviceStatusSchema),
  /** The most recent window that has already closed — what the next tick would
   *  render for any camera that has not got it yet. Absent = none in the
   *  lookback (a schedule that never closes, or a rule younger than its window). */
  lastWindow: z.object({ startMs: z.number(), endMs: z.number() }).optional(),
  /** The next OPENING. `endMs` null = the close is beyond the scan horizon. */
  nextWindow: z.object({ startMs: z.number(), endMs: z.number().nullable() }).optional(),
  /** How long after a close the producer waits for the footage to settle. */
  settleMs: z.number().int(),
})
export type NcTimelapseRuleStatus = z.infer<typeof NcTimelapseRuleStatusSchema>

/**
 * One OPEN window of a grouped rule (D692 §7): a window that is waiting is otherwise
 * invisible — the operator sees a rule that "did not fire" while it holds up to
 * `groupingSec` of people it has not yet been able to name.
 */
const NcGroupedWindowStatusSchema = z.object({
  deviceId: z.number().int(),
  windowKey: z.string(),
  /** The first event's own timestamp (the footage anchor). */
  openedAt: z.number().int(),
  /** The latest the window closes: `openedAt + groupingSec`. It may close earlier. */
  closesAt: z.number().int(),
  members: z.number().int(),
  /** The members whose outlook is NOT final at the moment of the read. */
  pending: z.number().int(),
})
export type NcGroupedWindowStatus = z.infer<typeof NcGroupedWindowStatusSchema>

/** A grouped immediate rule: its window length and the windows open on it right now. */
const NcGroupedRuleStatusSchema = z.object({
  kind: z.literal('grouped'),
  groupingSec: z.number().int(),
  /**
   * `null` = UNKNOWN (D315): this node cannot answer, which is not the same as "no window
   * open". `reason` then says why.
   */
  openWindows: z.array(NcGroupedWindowStatusSchema).nullable(),
  reason: z.string().optional(),
})
export type NcGroupedRuleStatus = z.infer<typeof NcGroupedRuleStatusSchema>

/** A gate verdict: `null` = could not be read (D393) — never "false". */
export const NcDwellGateVerdictSchema = z.boolean().nullable()
export type NcDwellGateVerdict = z.infer<typeof NcDwellGateVerdictSchema>

/** What the rule's gates say right now, from the engine's caches (no read, up to one tick old). */
export const NcDwellGateStatusSchema = z.object({
  deviceState: z
    .object({ deviceId: z.number().int(), verdict: NcDwellGateVerdictSchema })
    .optional(),
  deviceReading: z
    .object({
      deviceId: z.number().int(),
      verdict: NcDwellGateVerdictSchema,
      /** The cached number behind the verdict; `null` = cold, stale or unreadable. */
      value: z.number().nullable(),
      unit: z.string().optional(),
    })
    .optional(),
})
export type NcDwellGateStatus = z.infer<typeof NcDwellGateStatusSchema>

const dwellSensorBase = {
  sensorId: z.number().int(),
  sensorKind: z.string(),
  /** When this process last read the sensor; `null` = never. */
  lastReadAt: z.number().int().nullable(),
  /** The last read FAILED — what is shown may be older than the sensor. */
  lastReadFailed: z.boolean(),
}

/** One watched sensor of a dwell rule: what its episode is doing. */
export const NcDwellSensorStatusSchema = z.discriminatedUnion('phase', [
  z.object({
    ...dwellSensorBase,
    phase: z.literal('unknown'),
    reason: z.enum(['not-read', 'read-failed', 'no-level']),
  }),
  z.object({ ...dwellSensorBase, phase: z.literal('idle') }),
  z.object({
    ...dwellSensorBase,
    phase: z.literal('holding'),
    since: z.number().int(),
    dueAt: z.number().int(),
  }),
  z.object({
    ...dwellSensorBase,
    phase: z.literal('owed'),
    since: z.number().int(),
    dueAt: z.number().int(),
    gateEpoch: z.number().int(),
    blockedBy: z.enum(['gate-false', 'gate-unreadable', 'sensor-unreadable', 'next-pass']),
  }),
  z.object({
    ...dwellSensorBase,
    phase: z.literal('notified'),
    since: z.number().int(),
    firedCount: z.number().int(),
    lastFiredAt: z.number().int(),
    nextRepeatAt: z.number().int().nullable(),
    gateFalseSince: z.number().int().nullable(),
    reopensAt: z.number().int().nullable(),
    notifyOnEnd: z.boolean(),
  }),
])
export type NcDwellSensorStatus = z.infer<typeof NcDwellSensorStatusSchema>

/** At most this many sensors are listed; the rest set `truncated`. */
export const DWELL_STATUS_MAX_SENSORS = 20

/**
 * A sensor DWELL rule: one entry per watched sensor. `sensors: null` = UNKNOWN (D315, D393):
 * this node cannot say, and `reason` says why — never an empty list.
 */
export const NcDwellRuleStatusSchema = z.object({
  kind: z.literal('dwell'),
  at: z.number().int(),
  state: z.enum(['raised', 'cleared']),
  afterSec: z.number(),
  repeatEverySec: z.number().optional(),
  maxRepeats: z.number().int().optional(),
  /** `named` = the rule lists its sensors; `kind` = every sensor of the kind (only open episodes shown). */
  scope: z.enum(['named', 'kind']),
  sensors: z.array(NcDwellSensorStatusSchema).nullable(),
  reason: z
    .enum([
      'rule-disabled',
      'not-evaluating',
      'cannot-read-slices',
      'ledger-unanswered',
      'rules-not-loaded',
    ])
    .optional(),
  gate: NcDwellGateStatusSchema.optional(),
  truncated: z.boolean(),
})
export type NcDwellRuleStatus = z.infer<typeof NcDwellRuleStatusSchema>

export const NcRuleStatusSchema = z.discriminatedUnion('kind', [
  /** A rule kind with no live state worth showing. An ANSWER, not an error. */
  z.object({ kind: z.literal('none'), reason: z.string() }),
  NcOccupancyRuleStatusSchema,
  NcTimelapseRuleStatusSchema,
  NcGroupedRuleStatusSchema,
  NcDwellRuleStatusSchema,
])
export type NcRuleStatus = z.infer<typeof NcRuleStatusSchema>

/**
 * Assemble the occupancy status from the probe and the watcher's confirmed row.
 *
 * Pure. The two inputs are deliberately separate rather than one blob: they
 * answer different questions from different substrates, and merging them at the
 * source would let a missing snapshot erase a `since` the watcher still knows.
 */
export function buildOccupancyStatus(input: {
  readonly deviceId: number
  readonly condition: NcOccupancyCondition
  readonly probe: NcOccupancyProbe
  readonly confirmed: readonly OccupancyStateRow[]
  readonly threshold: number
  /** The impossible-class warning, when the scope has one. */
  readonly warning?: string
}): NcOccupancyRuleStatus {
  const { condition, probe, threshold } = input
  const key = occupancyKey(input.deviceId, condition.zoneId, condition.className, threshold)
  const row = input.confirmed.find((r) => r.key === key)
  const scope = probe.kind === 'probed' ? (probe.zoneName ?? condition.zoneId) : condition.zoneId
  return {
    kind: 'occupancy',
    deviceId: input.deviceId,
    ...(scope !== undefined ? { scope } : {}),
    ...(condition.className !== undefined ? { className: condition.className } : {}),
    threshold,
    sustainSeconds: condition.sustainSeconds,
    ...(probe.kind === 'probed'
      ? {
          count: probe.count,
          occupied: probe.subject.occupancy?.occupied === true,
          observedAt: probe.observedAt,
        }
      : { unavailable: probe.reason }),
    ...(row !== undefined ? { since: row.lastChangeAt } : {}),
    ...(input.warning !== undefined ? { warning: input.warning } : {}),
  }
}

/** One member of an open window, its finality already judged by the caller. */
export interface NcGroupedStatusMember {
  readonly trackId: string
  readonly final: boolean
}

/** What {@link buildGroupedStatus} reads of one open window: finality is already judged. */
export interface NcGroupedStatusWindow {
  readonly key: string
  readonly deviceId: number
  readonly openedAt: number
  readonly deadlineAt: number
  readonly members: readonly NcGroupedStatusMember[]
}

/** What {@link buildGroupedStatus} needs: the window length and the windows open now. */
export interface NcGroupedStatusInput {
  readonly groupingSec: number
  readonly windows: readonly NcGroupedStatusWindow[]
}

/**
 * A grouped rule's status when this node cannot say which windows are open (it does not run
 * rule evaluation): UNKNOWN, never an empty list (D315).
 */
export function buildGroupedStatusUnknown(
  groupingSec: number,
  reason: string,
): NcGroupedRuleStatus {
  return { kind: 'grouped', groupingSec, openWindows: null, reason }
}

/**
 * Assemble a grouped rule's status. Pure: the caller judges each member's finality (the
 * outlook is a live read of the recogniser) and hands the answer in, so the status can
 * never disagree with the early close, which asks the same question the same way.
 */
export function buildGroupedStatus(input: NcGroupedStatusInput): NcGroupedRuleStatus {
  return {
    kind: 'grouped',
    groupingSec: input.groupingSec,
    openWindows: input.windows.map((w) => ({
      deviceId: w.deviceId,
      windowKey: w.key,
      openedAt: w.openedAt,
      closesAt: w.deadlineAt,
      members: w.members.length,
      pending: w.members.filter((m) => !m.final).length,
    })),
  }
}

/** What {@link buildDwellStatus} reads: the rule, the clock, the watch's snapshot and the gate peek. */
export interface NcDwellStatusInput {
  readonly rule: NcRule
  readonly at: number
  readonly evaluationActive: boolean
  readonly snapshot: DwellStatusSnapshot
  /** From the engine's caches; absent when the rule carries no gate. */
  readonly gate?: NcDwellGateStatus
}

function lowerKind(kind: string): string {
  return kind.trim().toLowerCase()
}

function dwellRowOf(
  spec: DwellRuleSpec,
  at: number,
  snapshot: DwellStatusSnapshot,
  sensorId: number,
  kind: string,
  episode: DwellEpisode | undefined,
): NcDwellSensorStatus {
  const read = snapshot.reads.find(
    (r) => r.sensorId === sensorId && lowerKind(r.kind) === lowerKind(kind),
  )
  const base = {
    sensorId,
    sensorKind: kind,
    lastReadAt: read?.at ?? null,
    lastReadFailed: read?.failed ?? false,
  }
  if (episode !== undefined) {
    if (episode.firedCount > 0) {
      return {
        ...base,
        phase: 'notified',
        since: episode.since,
        firedCount: episode.firedCount,
        lastFiredAt: episode.lastFiredAt,
        nextRepeatAt: nextDwellDeadline(spec, episode),
        gateFalseSince: episode.gateFalseSince > 0 ? episode.gateFalseSince : null,
        reopensAt: episode.gateFalseSince > 0 ? episode.gateFalseSince + DWELL_GATE_DRY_MS : null,
        notifyOnEnd: spec.notifyOnEnd,
      }
    }
    const dueAt = episode.since + spec.afterMs
    if (dueAt > at) return { ...base, phase: 'holding', since: episode.since, dueAt }
    const skip = snapshot.gateSkips.find((g) => g.sensorId === sensorId)
    const blockedBy =
      skip === undefined
        ? read?.failed === true
          ? 'sensor-unreadable'
          : 'next-pass'
        : skip.gate === false
          ? 'gate-false'
          : 'gate-unreadable'
    return {
      ...base,
      phase: 'owed',
      since: episode.since,
      dueAt,
      gateEpoch: episode.gateEpoch,
      blockedBy,
    }
  }
  if (read === undefined) return { ...base, phase: 'unknown', reason: 'not-read' }
  if (read.failed) return { ...base, phase: 'unknown', reason: 'read-failed' }
  if (read.level === undefined) return { ...base, phase: 'unknown', reason: 'no-level' }
  return { ...base, phase: 'idle' }
}

/** The (sensor, kind) pairs a rule lists, in the rule's order. */
function namedPairs(rule: NcRule): readonly { sensorId: number; kind: string }[] {
  const { devices, devicesExclude, sensorKinds } = rule.conditions
  const kinds = [...new Set((sensorKinds ?? []).map(lowerKind))]
  const pairs: { sensorId: number; kind: string }[] = []
  for (const sensorId of devices ?? []) {
    if (devicesExclude?.includes(sensorId) === true) continue
    for (const kind of kinds) pairs.push({ sensorId, kind })
  }
  return pairs
}

/**
 * Assemble a dwell rule's status. PURE: the clock, the watch's in-memory snapshot and the
 * gate peek come in; nothing is read (D49). Anything that cannot be said is `null` /
 * `unknown`, never idle, false or empty (D393, D315).
 */
export function buildDwellStatus(input: NcDwellStatusInput): NcDwellRuleStatus {
  const { rule, at, snapshot } = input
  const dwell = rule.conditions.sensorDwell
  const spec = dwellSpecOf(rule)
  if (dwell === undefined || spec === null) throw new Error(`rule ${rule.id} is not a dwell rule`)
  const named = (rule.conditions.devices ?? []).length > 0
  const head = {
    kind: 'dwell' as const,
    at,
    state: dwell.state,
    afterSec: dwell.afterSec,
    ...(dwell.repeatEverySec !== undefined ? { repeatEverySec: dwell.repeatEverySec } : {}),
    ...(dwell.maxRepeats !== undefined ? { maxRepeats: dwell.maxRepeats } : {}),
    scope: named ? ('named' as const) : ('kind' as const),
  }
  const unknown = (reason: NonNullable<NcDwellRuleStatus['reason']>): NcDwellRuleStatus => ({
    ...head,
    sensors: null,
    reason,
    truncated: false,
  })
  if (!rule.enabled) return unknown('rule-disabled')
  if (!input.evaluationActive) return unknown('not-evaluating')
  if (snapshot.inert !== null) return unknown(snapshot.inert)
  const episodeOf = (sensorId: number, kind: string): DwellEpisode | undefined =>
    snapshot.episodes.find((e) => e.sensorId === sensorId && lowerKind(e.kind) === lowerKind(kind))
  const rows: readonly NcDwellSensorStatus[] = named
    ? namedPairs(rule).map((p) =>
        dwellRowOf(spec, at, snapshot, p.sensorId, p.kind, episodeOf(p.sensorId, p.kind)),
      )
    : [...snapshot.episodes]
        .sort((a, b) => a.since - b.since)
        .map((e) => dwellRowOf(spec, at, snapshot, e.sensorId, e.kind, e))
  return {
    ...head,
    sensors: rows.slice(0, DWELL_STATUS_MAX_SENSORS),
    ...(input.gate !== undefined ? { gate: input.gate } : {}),
    truncated: rows.length > DWELL_STATUS_MAX_SENSORS,
  }
}
