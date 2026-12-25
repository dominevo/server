/**
 * The `alarm` zone rule stage (D1263): which detections may trigger the alarm, decided once per
 * camera instead of in every rule.
 *
 * It judges a rule that auto-triggers the panel (`ruleAutoTriggersAlarm`, D701) AFTER the rule's
 * own conditions matched. A refusal is an ordinary non-match (`failedCondition: 'alarmZones'`),
 * so it presses nothing, runs no action, consumes no cooldown and marks no track as told.
 *
 * WHERE THE SUBJECT IS NOW. The verdict is `ZoneEngine.filterDetections` — the detection stage's
 * own evaluation — on the event's box, never on the zones the track crossed. Object events come
 * only on a movement-state change or when a zone membership (ANY overlap) changes, so a subject
 * that walks out of an excluded zone while its box still touches it produces no event at all. A
 * refused match is therefore HELD, and every frame that shows the track re-judges its new box
 * ({@link NcAlarmZoneGate.observe}): the first one that passes hands the match back, for that
 * rule only.
 *
 * EVERY DOUBT LETS THE ALARM GO OFF. Rules not in memory, a failed read, a missing or empty box,
 * a deleted zone: none of them is a refusal. The state is read from memory only (D49).
 */
import type { IScopedLogger, NcRuleInput, Zone, ZoneRule } from '@dominevo/types'
import { ruleAutoTriggersAlarm } from '@dominevo/types'
import type { BboxRect } from '../../pipeline-analytics/pipeline/zones/geometry.js'
import { ZoneEngine } from '../../pipeline-analytics/pipeline/zones/zone-engine.js'
import type { NcIncomingEvent } from '../event-intake.js'
import type { NcTracksFused } from '../grouped/grouped-inputs.js'
import type { NcEvaluation, NcRuleSubject } from '../rule-engine.js'
import { normalizeBbox } from '../rule-engine.js'

/** The `failedCondition` id a refusal reports, wherever a rule says why it did not fire. */
export const NC_ALARM_ZONES_CONDITION = 'alarmZones'

/** A polygon needs three points to have an inside; a tripwire has two. */
const MIN_POLYGON_POINTS = 3
/** Boxes and polygons are both normalized 0..1, so the engine's frame is the unit square. */
const UNIT = 1
const HELD_TRACKS_MAX = 512
/** A track no frame has shown for this long is closed: its held match is dropped. */
const HELD_STALE_MS = 10 * 60_000

/** One camera's zones and `alarm` stage rules, as this process holds them in memory. */
export interface NcAlarmZoneState {
  readonly zones: readonly Zone[]
  readonly rules: readonly ZoneRule[]
}

/** The tracks one processed frame really observed, boxes in frame pixels. */
export interface NcTrackBoxes {
  readonly deviceId: number
  readonly timestamp: number
  readonly frameWidth: number
  readonly frameHeight: number
  readonly tracks: readonly { readonly trackId: string; readonly bbox: BboxRect }[]
}

/** Why the alarm stage refused a detection. */
export interface NcAlarmZoneRefusal {
  readonly mode: ZoneRule['mode']
  readonly zoneRuleId: string
  readonly zoneRule?: string
  /** The zones of that rule, by name: the one the subject is in, or the ones it is outside of. */
  readonly zones: readonly string[]
}

export interface NcAlarmZoneGateDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  /** SYNCHRONOUS, from memory. `null` = not known now, which never refuses. */
  readonly state: (deviceId: number) => NcAlarmZoneState | null
}

interface HeldTrack {
  readonly seenAt: number
  /** The refused match, per notification rule. */
  readonly events: ReadonlyMap<string, NcIncomingEvent>
}

type Unjudged = 'state-not-in-memory' | 'no-current-box' | 'no-class'

function trackKey(deviceId: number, trackId: string): string {
  return `${String(deviceId)}|${trackId}`
}

export class NcAlarmZoneGate {
  private readonly engine = new ZoneEngine()
  private readonly held = new Map<string, HeldTrack>()
  /** One line per episode: an unjudged reason per camera, an ignored rule per camera. */
  private readonly reported = new Set<string>()

  constructor(private readonly deps: NcAlarmZoneGateDeps) {}

  /** The rule's evaluation, turned into a non-match when the camera's alarm zones refuse it. */
  judge(
    rule: Pick<NcRuleInput, 'conditions' | 'actions'>,
    subject: NcRuleSubject,
    evaluation: NcEvaluation,
  ): NcEvaluation {
    // A grouped candidate (`pendingOn`) is judged too: it becomes a match without a new box.
    if (!evaluation.matched && evaluation.pendingOn === undefined) return evaluation
    if (!ruleAutoTriggersAlarm(rule)) return evaluation
    if (
      subject.kind !== 'object-event' &&
      subject.kind !== 'package-event' &&
      subject.kind !== 'track-end'
    ) {
      return evaluation
    }
    const refusal = this.refusalOf(subject)
    if (refusal === null) return evaluation
    return {
      matched: false,
      failedCondition: NC_ALARM_ZONES_CONDITION,
      alarmZoneRefusal: refusal,
    }
  }

  /** Say a refusal on the camera, and hold the match for the frames to come. */
  noteRefusal(
    rule: { readonly id: string; readonly name: string },
    event: NcIncomingEvent,
    evaluation: NcEvaluation,
  ): void {
    const refusal = evaluation.alarmZoneRefusal
    if (refusal === undefined) return
    const { subject } = event
    this.deps.logger.info('alarm not triggered — the subject is outside the alarm zones', {
      tags: { deviceId: subject.deviceId },
      meta: {
        ruleId: rule.id,
        rule: rule.name,
        ...refusal,
        eventId: subject.recordId,
        classes: subject.classNames,
        ...(subject.trackId !== undefined ? { trackId: subject.trackId } : {}),
      },
    })
    this.hold(rule.id, event)
  }

  /** The rule fired for this track: nothing is left to judge again. */
  release(ruleId: string, subject: NcRuleSubject): void {
    if (subject.trackId === undefined) return
    const key = trackKey(subject.deviceId, subject.trackId)
    const entry = this.held.get(key)
    if (entry === undefined || !entry.events.has(ruleId)) return
    const events = new Map([...entry.events].filter(([id]) => id !== ruleId))
    if (events.size === 0) this.held.delete(key)
    else this.held.set(key, { ...entry, events })
  }

  /**
   * One processed frame. Returns the held matches whose track is no longer refused, with the
   * box of this frame, each narrowed to its own rule. The caller consumes them.
   */
  observe(frame: NcTrackBoxes): readonly NcIncomingEvent[] {
    if (this.held.size === 0) return []
    const due: NcIncomingEvent[] = []
    for (const track of frame.tracks) {
      const key = trackKey(frame.deviceId, track.trackId)
      const entry = this.held.get(key)
      if (entry === undefined) continue
      const bbox = normalizeBbox(track.bbox, frame.frameWidth, frame.frameHeight)
      const moved = [...entry.events].map(([ruleId, event]): NcIncomingEvent => {
        const { bbox: _refusedBox, ...subject } = event.subject
        return {
          ...event,
          subject: {
            ...subject,
            timestamp: frame.timestamp,
            ...(bbox !== undefined ? { bbox } : {}),
          },
          // Only the refused rule: every other one has already judged this event.
          controls: { ...event.controls, onlyRuleId: ruleId },
        }
      })
      const first = moved[0]
      if (first === undefined || this.refusalOf(first.subject) !== null) {
        this.held.set(key, { ...entry, seenAt: this.deps.now() })
        continue
      }
      this.held.delete(key)
      this.deps.logger.info('alarm zones: the subject moved — the alarm rule is judged again', {
        tags: { deviceId: frame.deviceId },
        meta: { trackId: track.trackId, ruleIds: [...entry.events.keys()] },
      })
      due.push(...moved)
    }
    return due
  }

  /** Two tracks are one subject (D683): the frames now carry the survivor's id. */
  onTracksFused(input: NcTracksFused): void {
    const from = trackKey(input.deviceId, input.absorbedId)
    const entry = this.held.get(from)
    if (entry === undefined) return
    this.held.delete(from)
    const to = trackKey(input.deviceId, input.survivorId)
    const events = new Map(
      [...entry.events, ...(this.held.get(to)?.events ?? [])].map(([ruleId, event]) => [
        ruleId,
        { ...event, subject: { ...event.subject, trackId: input.survivorId } },
      ]),
    )
    this.held.set(to, { seenAt: this.deps.now(), events })
  }

  /** The track was recognised (or un-recognised): the held match must be judged as it is now. */
  relabel(
    deviceId: number,
    trackId: string,
    apply: (subject: NcRuleSubject) => NcRuleSubject,
  ): void {
    const key = trackKey(deviceId, trackId)
    const entry = this.held.get(key)
    if (entry === undefined) return
    this.held.set(key, {
      ...entry,
      events: new Map(
        [...entry.events].map(([ruleId, event]) => [
          ruleId,
          { ...event, subject: apply(event.subject) },
        ]),
      ),
    })
  }

  private hold(ruleId: string, event: NcIncomingEvent): void {
    // Only a live object event has a track the frames will show again: a tester's event must
    // never become a real alarm, and a replayed one belongs to a tracker that is gone.
    if (event.kind !== 'object-event' || event.origin !== 'pipeline') return
    const { trackId, deviceId } = event.subject
    if (trackId === undefined) return
    const now = this.deps.now()
    for (const [key, entry] of this.held) {
      if (now - entry.seenAt > HELD_STALE_MS) this.held.delete(key)
    }
    const key = trackKey(deviceId, trackId)
    const events = new Map([...(this.held.get(key)?.events ?? []), [ruleId, event] as const])
    this.held.delete(key)
    this.held.set(key, { seenAt: now, events })
    if (this.held.size <= HELD_TRACKS_MAX) return
    const oldest = this.held.keys().next()
    if (oldest.done === true) return
    this.held.delete(oldest.value)
    this.deps.logger.warn('alarm zones: too many refused tracks — the oldest is not re-judged', {
      tags: { deviceId: Number(oldest.value.split('|')[0]) },
      meta: { track: oldest.value, limit: HELD_TRACKS_MAX },
    })
  }

  private readState(deviceId: number): NcAlarmZoneState | null {
    try {
      return this.deps.state(deviceId)
    } catch {
      // Same answer as "not in memory", and `refusalOf` says it on the camera.
      return null
    }
  }

  private refusalOf(subject: NcRuleSubject): NcAlarmZoneRefusal | null {
    const { deviceId, bbox } = subject
    const state = this.readState(deviceId)
    if (state === null) return this.unjudged(deviceId, 'state-not-in-memory')
    this.reported.delete(`${String(deviceId)}|state-not-in-memory`)
    const zones = state.zones.filter((zone) => zone.polygon.length >= MIN_POLYGON_POINTS)
    const rules = this.usableRules(deviceId, zones, state.rules)
    if (rules.length === 0) return null
    // A closed track only has the union of everywhere it went, which is not where it is.
    if (subject.kind === 'track-end' || bbox === undefined || !(bbox.w > 0 && bbox.h > 0)) {
      return this.unjudged(deviceId, 'no-current-box')
    }
    const className = subject.classNames[0]
    if (className === undefined && rules.some((rule) => (rule.classFilter ?? []).length > 0)) {
      return this.unjudged(deviceId, 'no-class')
    }
    if (!this.excludes(bbox, className, zones, rules)) return null
    return this.explain(bbox, className, zones, rules)
  }

  /** The active rules that still have a zone. The engine reads an include rule without one as
   *  "nothing is inside", which would silence the camera. */
  private usableRules(
    deviceId: number,
    zones: readonly Zone[],
    rules: readonly ZoneRule[],
  ): readonly ZoneRule[] {
    const known = new Set(zones.map((zone) => zone.id))
    return rules.filter((rule) => {
      if (rule.enabled === false) return false
      const key = `${String(deviceId)}|rule|${rule.id}`
      if (rule.zoneIds.some((id) => known.has(id))) {
        this.reported.delete(key)
        return true
      }
      if (!this.reported.has(key)) {
        this.reported.add(key)
        this.deps.logger.warn('alarm zone rule ignored — none of its zones exist any more', {
          tags: { deviceId },
          meta: { zoneRuleId: rule.id, zoneRule: rule.name, mode: rule.mode, zones: rule.zoneIds },
        })
      }
      return false
    })
  }

  private excludes(
    bbox: BboxRect,
    className: string | undefined,
    zones: readonly Zone[],
    rules: readonly ZoneRule[],
  ): boolean {
    return (
      this.engine.filterDetections([bbox], zones, rules, UNIT, UNIT, () => className).excluded
        .length > 0
    )
  }

  /** Which rule refused: the first exclusion that does so alone, else the include rules. */
  private explain(
    bbox: BboxRect,
    className: string | undefined,
    zones: readonly Zone[],
    rules: readonly ZoneRule[],
  ): NcAlarmZoneRefusal | null {
    const rule =
      rules.find((r) => r.mode === 'exclude' && this.excludes(bbox, className, zones, [r])) ??
      rules.find((r) => r.mode === 'include')
    if (rule === undefined) return null
    const targets = zones.filter((zone) => rule.zoneIds.includes(zone.id))
    const touched = this.engine.annotateDetection(bbox, targets, UNIT, UNIT)
    return {
      mode: rule.mode,
      zoneRuleId: rule.id,
      ...(rule.name !== undefined ? { zoneRule: rule.name } : {}),
      zones:
        rule.mode === 'exclude' && touched.length > 0
          ? touched.map((zone) => zone.zoneName)
          : targets.map((zone) => zone.name),
    }
  }

  /** The stage could not judge, so it refuses nothing — and says so, once per episode. */
  private unjudged(deviceId: number, reason: Unjudged): null {
    const key = `${String(deviceId)}|${reason}`
    if (!this.reported.has(key)) {
      this.reported.add(key)
      this.deps.logger.warn('alarm zones not applied — the alarm may go off', {
        tags: { deviceId },
        meta: { reason },
      })
    }
    return null
  }
}
