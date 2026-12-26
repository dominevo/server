/**
 * The `alarm` zone rule stage (D1263): which detections may trigger the alarm, decided once per
 * camera instead of in every rule.
 *
 * It judges a rule that auto-triggers the panel (`ruleAutoTriggersAlarm`, D701) AFTER the rule's
 * own conditions matched. A refusal is an ordinary non-match (`failedCondition: 'alarmZones'`),
 * so it presses nothing, runs no action, consumes no cooldown and marks no track as told.
 *
 * WHERE THE SUBJECT IS NOW. The verdict is `ZoneEngine.filterDetections` — the detection stage's
 * own evaluation — on the event's box, never on the zones the track crossed. Two events do not
 * say where the subject is, so the gate keeps the LAST box the frames observed of every track:
 *
 *   - `left` has no box by design: it is judged on the last one. Somebody who crosses an excluded
 *     zone and goes out of view must not set the alarm off by disappearing;
 *   - a subject that walks out of an excluded zone while its box still touches it produces no
 *     event at all. A refused match is therefore HELD, and every frame re-judges it
 *     ({@link NcAlarmZoneGate.observe}) until the rule fires, the track is over, the panel is
 *     disarmed or a bound is reached. A re-judgement the rule itself refuses (the panel is
 *     arming, somebody was named) keeps it: those answers change, and the subject is still there.
 *
 * A CLOSED track is refused only when no frame ever showed it where the alarm may go off: its
 * last box alone would silence somebody who came in and left again through the excluded zone.
 *
 * EVERY DOUBT LETS THE ALARM GO OFF. Rules not in memory, a failed read, no box ever seen, a
 * deleted zone: none of them is a refusal. The state is read from memory only (D49).
 *
 * ORDER. The frames of one camera are not serialised and a fusion may overtake an event that is
 * still queued. So a box replaces another only when its frame is newer, and a fused id answers
 * for its survivor for good.
 */
import type { IScopedLogger, NcRuleInput, Zone, ZoneRule } from '@dominevo/types'
import { errMsg, ruleAutoTriggersAlarm } from '@dominevo/types'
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
/** A track no frame has shown for this long is over: its held match is dropped. */
const HELD_STALE_MS = 10 * 60_000
/** Tracks whose last box is kept. They are freed at their close; this only bounds a leak. */
const SEEN_TRACKS_MAX = 4_096
const ALIASES_MAX = 4_096
/** After the first re-judgement the rule itself refused, ask it again at most this often. */
const RETRY_EVERY_MS = 1_000

/** One camera's zones and `alarm` stage rules, as this process holds them in memory. */
export interface NcAlarmZoneState {
  readonly zones: readonly Zone[]
  readonly rules: readonly ZoneRule[]
}

/** One track a processed frame really observed. The box is in frame pixels. */
export interface NcTrackBox {
  readonly trackId: string
  readonly bbox: BboxRect
  readonly className: string
  /** The zones it is in on this frame, by id. */
  readonly zones: readonly string[]
  /** This same frame queued an event for it: that event judges it, not this box. */
  readonly hasEvent: boolean
}

export interface NcTrackBoxes {
  readonly deviceId: number
  readonly timestamp: number
  readonly frameWidth: number
  readonly frameHeight: number
  readonly tracks: readonly NcTrackBox[]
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
  /** Evaluate a held match again. Never rejects; settles when the rule has answered. */
  readonly rejudge: (event: NcIncomingEvent) => Promise<void>
}

/** The rule fields the gate reads. */
export type NcAlarmZoneRule = Pick<NcRuleInput, 'conditions' | 'actions'>

interface HeldTrack {
  readonly heldAt: number
  /** Frame time of the last re-judgement. Absent = none since it was refused. */
  readonly askedAt?: number
  /** The refused match, per notification rule. */
  readonly events: ReadonlyMap<string, NcIncomingEvent>
}

interface SeenTrack {
  readonly timestamp: number
  /** Normalized 0..1. */
  readonly bbox: BboxRect
  readonly className: string
  readonly zones: readonly string[]
  /** Some frame showed it where the alarm may go off, or could not tell. */
  readonly everAllowed: boolean
}

interface UsableState {
  readonly zones: readonly Zone[]
  readonly rules: readonly ZoneRule[]
}

type Unjudged = 'state-not-in-memory' | 'no-current-box' | 'no-class'

const IGNORED_EXCLUDE = 'alarm zone rule ignored — none of its zones exist any more'
const IGNORED_INCLUDE =
  'alarm include rules not applied — one names a zone that does not exist, the alarm may go off'

function trackKey(deviceId: number, trackId: string): string {
  return `${String(deviceId)}|${trackId}`
}

function isUsableBox(bbox: BboxRect | undefined): bbox is BboxRect {
  return bbox !== undefined && bbox.w > 0 && bbox.h > 0
}

/** Drop the oldest entries of an insertion-ordered map. Returns the dropped keys. */
function trimOldest(map: Map<string, unknown>, max: number): readonly string[] {
  const dropped: string[] = []
  for (const key of map.keys()) {
    if (map.size <= max) break
    map.delete(key)
    dropped.push(key)
  }
  return dropped
}

/** The cameras of `deviceIds` that one of these rules may set the alarm off for. */
export function alarmZoneCameras(
  rules: readonly NcAlarmZoneRule[],
  deviceIds: Iterable<number>,
): readonly number[] {
  const alarmRules = rules.filter((rule) => ruleAutoTriggersAlarm(rule))
  return [...new Set(deviceIds)].filter((id) =>
    alarmRules.some(({ conditions }) => {
      if ((conditions.devicesExclude ?? []).includes(id)) return false
      const scope = conditions.devices ?? []
      return scope.length === 0 || scope.includes(id)
    }),
  )
}

export class NcAlarmZoneGate {
  private readonly engine = new ZoneEngine()
  private readonly held = new Map<string, HeldTrack>()
  private readonly seen = new Map<string, SeenTrack>()
  /** Fused id → surviving id, per camera. */
  private readonly aliases = new Map<string, string>()
  /** Tracks whose held match is being evaluated right now. */
  private readonly asking = new Set<string>()
  /** One line per episode: an unjudged reason per camera, an ignored rule per camera. */
  private readonly reported = new Set<string>()

  constructor(private readonly deps: NcAlarmZoneGateDeps) {}

  /** The rule's evaluation, turned into a non-match when the camera's alarm zones refuse it. */
  judge(rule: NcAlarmZoneRule, subject: NcRuleSubject, evaluation: NcEvaluation): NcEvaluation {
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
    const key = this.keyOf(subject.deviceId, subject.trackId)
    const entry = this.held.get(key)
    if (entry === undefined || !entry.events.has(ruleId)) return
    const events = new Map([...entry.events].filter(([id]) => id !== ruleId))
    if (events.size === 0) this.held.delete(key)
    else this.held.set(key, { ...entry, events })
  }

  /** One processed frame: remember where every track is, and re-judge the held ones. */
  observe(frame: NcTrackBoxes): void {
    const state = this.readState(frame.deviceId)
    // A camera with no alarm rules costs this comparison and nothing else.
    if (state !== null && state.rules.length === 0) return
    for (const track of frame.tracks) {
      const bbox = normalizeBbox(track.bbox, frame.frameWidth, frame.frameHeight)
      if (!isUsableBox(bbox)) continue
      const key = this.keyOf(frame.deviceId, track.trackId)
      const { className, zones } = track
      if (!this.see(key, state, { timestamp: frame.timestamp, bbox, className, zones })) continue
      const entry = this.held.get(key)
      if (entry === undefined) continue
      this.held.set(key, { ...entry, heldAt: this.deps.now() })
      if (!track.hasEvent) this.ask(frame.deviceId, key)
    }
  }

  /** Two tracks are one subject (D683): from now on the absorbed id answers for the survivor. */
  onTracksFused(input: NcTracksFused): void {
    const from = this.keyOf(input.deviceId, input.absorbedId)
    const to = this.keyOf(input.deviceId, input.survivorId)
    if (from === to) return
    this.aliases.set(from, to)
    trimOldest(this.aliases, ALIASES_MAX)
    if (this.asking.delete(from)) this.asking.add(to)
    const seen = this.seen.get(from)
    if (seen !== undefined) {
      const other = this.seen.get(to)
      const newest = other !== undefined && other.timestamp > seen.timestamp ? other : seen
      this.seen.delete(from)
      this.seen.set(to, {
        ...newest,
        everAllowed: seen.everAllowed || (other?.everAllowed ?? false),
      })
    }
    const entry = this.held.get(from)
    if (entry === undefined) return
    this.held.delete(from)
    this.held.set(to, {
      heldAt: this.deps.now(),
      events: new Map([...entry.events, ...(this.held.get(to)?.events ?? [])]),
    })
  }

  /** The track was recognised (or un-recognised): the held match must be judged as it is now. */
  relabel(
    deviceId: number,
    trackId: string,
    apply: (subject: NcRuleSubject) => NcRuleSubject,
  ): void {
    const key = this.keyOf(deviceId, trackId)
    const entry = this.held.get(key)
    if (entry === undefined) return
    // The last answer was about the old name, so `askedAt` goes: the next frame asks at once.
    this.held.set(key, {
      heldAt: entry.heldAt,
      events: new Map(
        [...entry.events].map(([ruleId, event]) => [
          ruleId,
          { ...event, subject: apply(event.subject) },
        ]),
      ),
    })
  }

  /** The track closed and its last event was judged. */
  endTrack(deviceId: number, trackId: string): void {
    const key = trackKey(deviceId, trackId)
    // An absorbed id closing must not take its survivor's state with it.
    if (this.aliases.has(key)) return
    this.held.delete(key)
    this.seen.delete(key)
    for (const [from, to] of this.aliases) if (to === key) this.aliases.delete(from)
  }

  /** The panel was disarmed: that watch is over, and re-arming does not bring it back. */
  dropHeld(): void {
    this.held.clear()
  }

  evictDevice(deviceId: number): void {
    const prefix = `${String(deviceId)}|`
    for (const map of [this.held, this.seen, this.aliases]) {
      for (const key of map.keys()) if (key.startsWith(prefix)) map.delete(key)
    }
    for (const key of this.reported) if (key.startsWith(prefix)) this.reported.delete(key)
  }

  /**
   * A gate for the rule test: these past subjects, the same zones, and nothing shared with the
   * live tracks. Only their events say where a past track was, not its frames.
   */
  rehearsal(subjects: readonly NcRuleSubject[]): NcAlarmZoneGate {
    const gate = new NcAlarmZoneGate({ ...this.deps, rejudge: async () => undefined })
    for (const subject of subjects) gate.remember(subject)
    return gate
  }

  private keyOf(deviceId: number, trackId: string): string {
    let key = trackKey(deviceId, trackId)
    // A chain of fusions is short; the bound only stops a cycle.
    for (let hop = 0; hop < 8; hop += 1) {
      const next = this.aliases.get(key)
      if (next === undefined) return key
      key = next
    }
    return key
  }

  /** `false` = an older frame than the one already remembered. */
  private see(
    key: string,
    state: NcAlarmZoneState | null,
    at: Omit<SeenTrack, 'everAllowed'>,
  ): boolean {
    const before = this.seen.get(key)
    const allowed =
      before?.everAllowed === true ||
      state === null ||
      this.verdict(at.bbox, at.className, this.usable(state)) === null
    if (before !== undefined && before.timestamp > at.timestamp) {
      if (allowed !== before.everAllowed) this.seen.set(key, { ...before, everAllowed: allowed })
      return false
    }
    this.seen.delete(key)
    this.seen.set(key, { ...at, everAllowed: allowed })
    trimOldest(this.seen, SEEN_TRACKS_MAX)
    return true
  }

  /** An event's own box is an observation too: a replayed `left` has no other. */
  private remember(subject: NcRuleSubject): void {
    const { trackId, bbox, deviceId, timestamp, zones } = subject
    const className = subject.classNames[0]
    if (subject.kind !== 'object-event' || trackId === undefined) return
    if (className === undefined || !isUsableBox(bbox)) return
    const state = this.readState(deviceId)
    if (state !== null && state.rules.length === 0) return
    this.see(this.keyOf(deviceId, trackId), state, { timestamp, bbox, className, zones })
  }

  private hold(ruleId: string, event: NcIncomingEvent): void {
    // Only a live object event has a track the frames will show again: a tester's event must
    // never become a real alarm, and a replayed one belongs to a tracker that is gone.
    if (event.kind !== 'object-event' || event.origin !== 'pipeline') return
    const { trackId, deviceId } = event.subject
    if (trackId === undefined) return
    const now = this.deps.now()
    for (const [key, entry] of this.held) {
      if (now - entry.heldAt > HELD_STALE_MS) this.held.delete(key)
    }
    const key = this.keyOf(deviceId, trackId)
    const events = new Map([...(this.held.get(key)?.events ?? []), [ruleId, event] as const])
    this.held.delete(key)
    this.held.set(key, { heldAt: now, events })
    for (const dropped of trimOldest(this.held, HELD_TRACKS_MAX)) {
      this.deps.logger.warn('alarm zones: too many refused tracks — the oldest is not re-judged', {
        tags: { deviceId: Number(dropped.split('|')[0]) },
        meta: { track: dropped, limit: HELD_TRACKS_MAX },
      })
    }
    // The event waited in the queue: a newer frame may already show the subject elsewhere, and
    // it may have been the last one.
    const seen = this.seen.get(key)
    if (seen !== undefined && seen.timestamp > event.subject.timestamp) this.ask(deviceId, key)
  }

  /** Evaluate the held rules of a track again, if it is now where the alarm may go off. */
  private ask(deviceId: number, key: string): void {
    const entry = this.held.get(key)
    const seen = this.seen.get(key)
    if (entry === undefined || seen === undefined || this.asking.has(key)) return
    if (entry.askedAt !== undefined && seen.timestamp - entry.askedAt < RETRY_EVERY_MS) return
    const state = this.readState(deviceId)
    if (state !== null && this.verdict(seen.bbox, seen.className, this.usable(state)) !== null) {
      return
    }
    const trackId = key.slice(key.indexOf('|') + 1)
    if (entry.askedAt === undefined) {
      this.deps.logger.info('alarm zones: the subject moved — the alarm rule is judged again', {
        tags: { deviceId },
        meta: { trackId, ruleIds: [...entry.events.keys()] },
      })
    }
    this.held.set(key, { ...entry, askedAt: seen.timestamp })
    this.asking.add(key)
    const answers = [...entry.events].map(([ruleId, event]) =>
      this.deps.rejudge(asSeenNow(event, trackId, seen, ruleId)),
    )
    void Promise.allSettled(answers).then(() => this.asking.delete(this.keyOf(deviceId, trackId)))
  }

  private readState(deviceId: number): NcAlarmZoneState | null {
    const key = `${String(deviceId)}|read-failed`
    try {
      const state = this.deps.state(deviceId)
      this.reported.delete(key)
      return state
    } catch (error: unknown) {
      if (!this.reported.has(key)) {
        this.reported.add(key)
        this.deps.logger.warn('alarm zones could not be read — the alarm may go off', {
          tags: { deviceId },
          meta: { error: errMsg(error) },
        })
      }
      return null
    }
  }

  private refusalOf(subject: NcRuleSubject): NcAlarmZoneRefusal | null {
    const { deviceId, trackId } = subject
    const state = this.readState(deviceId)
    if (state === null) return this.unjudged(deviceId, 'state-not-in-memory')
    this.reported.delete(`${String(deviceId)}|state-not-in-memory`)
    this.reportIgnored(deviceId, state)
    const usable = this.usable(state)
    if (usable.rules.length === 0) return null
    this.remember(subject)
    const seen = trackId === undefined ? undefined : this.seen.get(this.keyOf(deviceId, trackId))
    if (subject.kind === 'track-end' && seen?.everAllowed === true) return null
    // The box of a closed track is the union of everywhere it went, which is not where it is.
    const own = subject.kind === 'track-end' ? undefined : subject.bbox
    const bbox = isUsableBox(own) ? own : seen?.bbox
    if (bbox === undefined) return this.unjudged(deviceId, 'no-current-box')
    const className = subject.classNames[0] ?? seen?.className
    if (
      className === undefined &&
      usable.rules.some((rule) => (rule.classFilter ?? []).length > 0)
    ) {
      return this.unjudged(deviceId, 'no-class')
    }
    return this.verdict(bbox, className, usable)
  }

  /**
   * What can be judged. An EXCLUDE rule only loses a zone that is gone. An INCLUDE rule that
   * lost one would refuse the people standing where it was, and the include rules answer
   * together: one that is incomplete puts all of them out, and the alarm may go off.
   */
  private usable(state: NcAlarmZoneState): UsableState {
    const enabled = state.rules.filter((rule) => rule.enabled !== false)
    const includesHold = !enabled.some((r) => r.mode === 'include' && isBroken(r, state.zones))
    return {
      zones: state.zones.filter(hasArea),
      rules: enabled.filter((rule) =>
        rule.mode === 'include' ? includesHold : !isBroken(rule, state.zones),
      ),
    }
  }

  /** One line per rule that cannot be applied, until it can again. */
  private reportIgnored(deviceId: number, state: NcAlarmZoneState): void {
    for (const rule of state.rules) {
      if (rule.enabled === false) continue
      const key = `${String(deviceId)}|rule|${rule.id}`
      if (!isBroken(rule, state.zones)) {
        this.reported.delete(key)
        continue
      }
      if (this.reported.has(key)) continue
      this.reported.add(key)
      this.deps.logger.warn(rule.mode === 'include' ? IGNORED_INCLUDE : IGNORED_EXCLUDE, {
        tags: { deviceId },
        meta: {
          zoneRuleId: rule.id,
          zoneRule: rule.name,
          mode: rule.mode,
          zones: rule.zoneIds,
          missing: rule.zoneIds.filter((id) => !state.zones.some((zone) => zone.id === id)),
        },
      })
    }
  }

  /** `null` = the alarm may go off here. */
  private verdict(
    bbox: BboxRect,
    className: string | undefined,
    { zones, rules }: UsableState,
  ): NcAlarmZoneRefusal | null {
    if (!this.excludes(bbox, className, zones, rules)) return null
    return this.explain(bbox, className, zones, rules)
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

function hasArea(zone: Zone): boolean {
  return zone.polygon.length >= MIN_POLYGON_POINTS
}

/** Is this rule unable to say what it was drawn to say, with the zones that exist now? */
function isBroken(rule: ZoneRule, zones: readonly Zone[]): boolean {
  const inside = zones.some((zone) => hasArea(zone) && rule.zoneIds.includes(zone.id))
  if (!inside || rule.mode === 'exclude') return !inside
  return rule.zoneIds.some((id) => !zones.some((zone) => zone.id === id))
}

/** The held match, as the last frame shows its subject, for its own rule only. */
function asSeenNow(
  event: NcIncomingEvent,
  trackId: string,
  seen: SeenTrack,
  ruleId: string,
): NcIncomingEvent {
  const { crossing, ...subject } = event.subject
  return {
    ...event,
    subject: {
      ...subject,
      trackId,
      timestamp: seen.timestamp,
      bbox: seen.bbox,
      classNames: [seen.className],
      zones: seen.zones,
      // An exit stays a fact; an entry would name a zone the subject may have left since.
      ...(crossing?.direction === 'exit' ? { crossing } : {}),
    },
    // Only the refused rule: every other one has already judged this event.
    controls: { ...event.controls, onlyRuleId: ruleId },
  }
}
