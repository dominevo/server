/**
 * "Triggered by" on a device's Customize tab: the `builtin:linked-trigger`
 * automations that command this device, read as one row per SOURCE device.
 *
 * One automation per source device is what the tab writes, so a row is edited
 * and removed on its own. An automation written elsewhere may name several
 * source devices: it reads as several rows sharing one action, and removing a
 * row removes that device from it.
 */
import {
  allTwoStateSources,
  type AutomationWhen,
  type DetectionSubject,
  type LinkedTriggerActionParams,
  type LinkedTriggerSource,
  linkedTriggerActionParamsOf,
  type TemplateActionValue,
  type TemplateInstance,
} from '@dominevo/types'
import {
  AUDIO_ANALYSIS_CAP,
  type AudioMatch,
  audioMatchOf,
  audioMatchProblem,
  audioMatchStored,
  DEFAULT_AUDIO_MATCH,
} from '../../../../pages/build/automation/audio-match-model'
import {
  canTurnOff,
  DEFAULT_ON_FOR_SECONDS,
  type SourceEndWords,
  sourceEndWordsOf,
} from '../../../device-do-action/turn-off'
import { linkValues } from './link-values'
import { hasAreas, type LinkArea, linkAreaOf, withCameraAreas, withRowZones } from './link-areas'
import { type StateOrigin, stateOriginOf, stateSourceOf } from './state-origin-model'

/** The classes a camera source may fire on, in the order they are offered. */
export const DETECTION_CLASSES = ['person', 'vehicle', 'animal', 'package'] as const
export type DetectionClass = (typeof DETECTION_CLASSES)[number]

/** What kind of source a picked device is, from what it can report. */
export type TriggerSourceKind = 'emitter' | 'motion' | 'camera' | 'audio' | 'state'
export const MOTION_CAP = 'motion'
const EVENT_EMITTER_CAP = 'event-emitter'
const MOTION_FIELD = 'detected'

/** What a row fires on. Empty `events` / `parts`: the stored link names none, so it is unfiltered. */
export type TriggerFilter =
  | {
      readonly kind: 'fired'
      readonly events: readonly string[]
      readonly parts: readonly string[]
    }
  | { readonly kind: 'category'; readonly categories: readonly string[] }
  /** A motion sensor reporting motion. */
  | { readonly kind: 'motion' }
  /** A two-state reading of a device turning on, off, open, closed (planning#1714). */
  | { readonly kind: 'state'; readonly origin: StateOrigin }
  /** A camera detecting one of these classes. */
  | { readonly kind: 'detection'; readonly classes: readonly DetectionClass[] }
  /** A camera hearing one of the labels, or a loud noise. */
  | { readonly kind: 'audio'; readonly match: AudioMatch }
  /** Narrowed in a way one event-and-part pick cannot say; shown, never rewritten from here. */
  | { readonly kind: 'custom'; readonly of?: TriggerSourceKind }

export interface TriggerRow {
  readonly key: string
  readonly blockId: string
  /** The device whose event commands this one. */
  readonly deviceId: number
  /** The vocabulary action the target is sent, with the args it opens. */
  readonly action: TemplateActionValue
  /** With a turn-on action: turned off after this long. Null: never. */
  readonly onForSeconds: number | null
  /** The time counts from when the area is empty, not from the event. */
  readonly onForAreaEmpty: boolean
  /** The time counts from when the source is back at rest, not from the event. */
  readonly onForSourceEnds: boolean
  /** How that end is said, for every source of the link: the wait is for all of them. */
  readonly sourceEnd: SourceEndWords
  /** The condition tree that limits when the trigger runs; null: always. It belongs to the whole automation. */
  readonly condition: AutomationWhen | null
  readonly enabled: boolean
  /** The last re-expansion refused the stored values. */
  readonly flagged: boolean
  readonly filter: TriggerFilter
  /** The areas of the picture a camera source is limited to; null: the whole picture, or no camera. */
  readonly area: LinkArea | null
}

export interface UnreadableTrigger {
  readonly blockId: string
  readonly name: string
}

export interface TriggerRowsRead {
  readonly rows: readonly TriggerRow[]
  readonly unreadable: readonly UnreadableTrigger[]
}

export interface FiredPick {
  readonly events: readonly string[]
  readonly parts: readonly string[]
}

export type RowRemoval =
  | { readonly kind: 'delete' }
  | { readonly kind: 'update'; readonly params: LinkedTriggerActionParams }

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v) => b.includes(v))
}

function union(lists: readonly (readonly string[])[]): readonly string[] {
  return [...new Set(lists.flat())]
}

/** The devices a source watches. */
export function sourceDeviceIds(source: LinkedTriggerSource): readonly number[] {
  return source.kind === 'detection' ? source.deviceIds : [source.deviceId]
}

function classOf(subject: DetectionSubject): DetectionClass | null {
  if ('label' in subject && subject.label !== undefined) return null
  return DETECTION_CLASSES.find((c) => c === subject.macro) ?? null
}

function stateFilterOf(sources: readonly LinkedTriggerSource[]): TriggerFilter | null {
  const [only] = sources
  if (only === undefined || sources.length !== 1) return null
  if (only.kind === 'device-becomes') {
    const motion =
      only.cap === MOTION_CAP && only.fieldPath === MOTION_FIELD && only.becomes === true
    if (motion) return { kind: 'motion' }
    const origin = stateOriginOf(only)
    if (origin !== null) return { kind: 'state', origin }
    return { kind: 'custom', of: only.cap === MOTION_CAP ? 'motion' : 'state' }
  }
  if (only.kind === 'audio') return { kind: 'audio', match: audioMatchOf(only) }
  if (only.kind === 'detection') {
    const classes = only.subjects.map(classOf)
    const plain = classes.flatMap((c) => (c === null ? [] : [c]))
    return plain.length === classes.length
      ? { kind: 'detection', classes: plain }
      : { kind: 'custom', of: 'camera' }
  }
  return null
}

function filterOf(sources: readonly LinkedTriggerSource[]): TriggerFilter {
  const state = stateFilterOf(sources)
  if (state !== null) return state
  const categories = sources.flatMap((s) => (s.kind === 'device-event' ? [s.category] : []))
  if (categories.length === sources.length) return { kind: 'category', categories }
  const fired = sources.flatMap((s) => (s.kind === 'device-fired' ? [s] : []))
  if (fired.length !== sources.length) return { kind: 'custom' }
  if (fired.some((s) => s.kinds !== undefined || s.match !== undefined)) return { kind: 'custom' }
  const events = fired.map((s) => s.eventIds ?? [])
  const parts = fired.map((s) => s.sourceIds ?? [])
  const first = { events: events[0] ?? [], parts: parts[0] ?? [] }
  if (events.every((e) => sameSet(e, first.events))) {
    return { kind: 'fired', events: first.events, parts: anyOf(parts) }
  }
  if (parts.every((p) => sameSet(p, first.parts))) {
    return { kind: 'fired', events: anyOf(events), parts: first.parts }
  }
  return { kind: 'custom' }
}

/** One unfiltered list means "any", so the union is empty; otherwise every id any list names. */
function anyOf(lists: readonly (readonly string[])[]): readonly string[] {
  return lists.some((l) => l.length === 0) ? [] : union(lists)
}

/**
 * Where the filter dialog starts for a row. A fired row starts from its own pick; a
 * narrower or foreign filter (per-part events, a payload predicate, a category) starts
 * from what its fired sources name together, or from "any" — saving replaces it with
 * the one pick the dialog can say.
 */
export function editPickOf(instance: TemplateInstance | undefined, deviceId: number): FiredPick {
  const params = instance === undefined ? null : linkedTriggerActionParamsOf(instance.values)
  if (params === null) return { events: [], parts: [] }
  const fired = params.sources.flatMap((s) =>
    s.kind === 'device-fired' && s.deviceId === deviceId ? [s] : [],
  )
  return {
    events: anyOf(fired.map((s) => s.eventIds ?? [])),
    parts: anyOf(fired.map((s) => s.sourceIds ?? [])),
  }
}

/** What kind of source a stored row has, read from its filter. */
export function rowSourceKindOf(filter: TriggerFilter): TriggerSourceKind {
  if (filter.kind === 'motion') return 'motion'
  if (filter.kind === 'detection') return 'camera'
  if (filter.kind === 'audio') return 'audio'
  if (filter.kind === 'state') return 'state'
  return filter.kind === 'custom' && filter.of !== undefined ? filter.of : 'emitter'
}

/** Whether saving the filter dialog drops something the dialog cannot show. */
export function replacesFilter(filter: TriggerFilter): boolean {
  return filter.kind === 'custom' || filter.kind === 'category'
}

export function triggerRows(instances: readonly TemplateInstance[]): TriggerRowsRead {
  const rows: TriggerRow[] = []
  const unreadable: UnreadableTrigger[] = []
  for (const instance of instances) {
    const params = linkedTriggerActionParamsOf(instance.values)
    if (params === null) {
      unreadable.push({ blockId: instance.blockId, name: instance.name })
      continue
    }
    const deviceIds = [...new Set(params.sources.flatMap(sourceDeviceIds))]
    for (const deviceId of deviceIds) {
      rows.push({
        key: `${instance.blockId}:${String(deviceId)}`,
        blockId: instance.blockId,
        deviceId,
        action: params.action,
        onForSeconds: params.onForSeconds ?? null,
        onForAreaEmpty: params.onForAreaEmpty === true,
        onForSourceEnds: params.onForSourceEnds === true,
        sourceEnd: sourceEndWordsOf(params.sources) ?? 'other',
        condition: params.condition ?? null,
        enabled: instance.enabled,
        flagged: instance.problems !== undefined && instance.problems.length > 0,
        filter: filterOf(params.sources.filter((s) => sourceDeviceIds(s).includes(deviceId))),
        area: linkAreaOf(params.sources, deviceId),
      })
    }
  }
  return { rows, unreadable }
}

/** The instance limited by a condition tree, or with the limit removed (undefined). */
export function withCondition(
  instance: TemplateInstance,
  condition: AutomationWhen | undefined,
): LinkedTriggerActionParams | null {
  const params = linkedTriggerActionParamsOf(instance.values)
  if (params === null) return null
  const { condition: _dropped, ...rest } = params
  return condition === undefined ? rest : { ...rest, condition }
}

/** The instance with one camera's source firing on these classes. */
export function withRowClasses(
  instance: TemplateInstance,
  deviceId: number,
  classes: readonly DetectionClass[],
): LinkedTriggerActionParams | null {
  const params = linkedTriggerActionParamsOf(instance.values)
  if (params === null || classes.length === 0) return null
  const sources = params.sources.map(
    (source): LinkedTriggerSource =>
      source.kind === 'detection' && source.deviceIds.includes(deviceId)
        ? { ...source, subjects: classes.map((macro) => ({ macro })) }
        : source,
  )
  return { ...params, sources }
}

/** The instance with one camera's audio source matching this. Null when it asks for nothing. */
export function withRowAudio(
  instance: TemplateInstance,
  deviceId: number,
  match: AudioMatch,
): LinkedTriggerActionParams | null {
  const params = linkedTriggerActionParamsOf(instance.values)
  if (params === null || audioMatchProblem(match) !== null) return null
  const sources = params.sources.map(
    (source): LinkedTriggerSource =>
      source.kind === 'audio' && source.deviceId === deviceId
        ? audioSourceOf(deviceId, match)
        : source,
  )
  return { ...params, sources }
}

/** The instance with one device's sources replaced by a single two-state reading. */
export function withRowState(
  instance: TemplateInstance,
  deviceId: number,
  origin: StateOrigin,
): LinkedTriggerActionParams | null {
  const params = linkedTriggerActionParamsOf(instance.values)
  return params === null ? null : withSourceOf(params, deviceId, stateSourceOf(deviceId, origin))
}

/** The parameters with every source of one device replaced by `source`, in the place of the first. */
function withSourceOf(
  params: LinkedTriggerActionParams,
  deviceId: number,
  source: LinkedTriggerSource,
): LinkedTriggerActionParams {
  const at = params.sources.findIndex((s) => sourceDeviceIds(s).includes(deviceId))
  const others = sourcesWithout(params.sources, deviceId)
  return {
    ...params,
    sources: at < 0 ? [...others, source] : [...others.slice(0, at), source, ...others.slice(at)],
  }
}

function audioSourceOf(deviceId: number, match: AudioMatch): LinkedTriggerSource {
  const stored = audioMatchStored(match)
  return {
    kind: 'audio',
    deviceId,
    ...(stored.labels === undefined ? {} : { labels: [...stored.labels] }),
    ...(stored.minScore === undefined ? {} : { minScore: stored.minScore }),
    ...(stored.loudDbfs === undefined ? {} : { loudDbfs: stored.loudDbfs }),
  }
}

function motionSourceOf(deviceId: number): LinkedTriggerSource {
  return {
    kind: 'device-becomes',
    deviceId,
    cap: MOTION_CAP,
    fieldPath: MOTION_FIELD,
    becomes: true,
  }
}

/**
 * How the end of what starts the link in the dialog is said, or null when it has no end: the
 * source as the dialog shows it, with the other sources the stored link keeps. Only a link whose
 * every source is a two-state reading can be turned off when its source ends. `storedKept`: the
 * dialog has no words for the stored source of this row and saves it as it is, so that one counts.
 */
export function dialogSourceEnd(
  opened: TemplateInstance | null,
  from: number | null,
  deviceId: number | null,
  kind: TriggerSourceKind | null,
  origin: StateOrigin | null,
  storedKept = false,
): SourceEndWords | null {
  if (deviceId === null) return null
  const stored = opened === null ? null : linkedTriggerActionParamsOf(opened.values)
  if (storedKept) return stored === null ? null : sourceEndWordsOf(stored.sources)
  const own =
    kind === 'motion'
      ? motionSourceOf(deviceId)
      : kind === 'state' && origin !== null
        ? stateSourceOf(deviceId, origin)
        : null
  if (own === null) return null
  const others = stored === null || from === null ? [] : sourcesWithout(stored.sources, from)
  return sourceEndWordsOf([...others, own])
}

/** The sources without one device: a camera source keeps its other cameras. */
function sourcesWithout(
  sources: readonly LinkedTriggerSource[],
  deviceId: number,
): LinkedTriggerSource[] {
  return sources.flatMap((source): LinkedTriggerSource[] => {
    if (source.kind !== 'detection') return source.deviceId === deviceId ? [] : [source]
    const deviceIds = source.deviceIds.filter((id) => id !== deviceId)
    return deviceIds.length === 0 ? [] : [{ ...source, deviceIds }]
  })
}

/** The instance with one device's sources replaced by a single event-and-part pick. */
export function withRowFilter(
  instance: TemplateInstance,
  deviceId: number,
  pick: FiredPick,
): LinkedTriggerActionParams | null {
  const params = linkedTriggerActionParamsOf(instance.values)
  if (params === null) return null
  const source: LinkedTriggerSource = {
    kind: 'device-fired',
    deviceId,
    ...(pick.parts.length === 0 ? {} : { sourceIds: [...pick.parts] }),
    ...(pick.events.length === 0 ? {} : { eventIds: [...pick.events] }),
  }
  return withSourceOf(params, deviceId, source)
}

/**
 * The instance with one source device swapped for another. The same kind of source
 * keeps every condition (events, parts, classes, payload) but the areas, and only names
 * the new device; another kind starts from that kind's default source, in the old position.
 * The action, time, window and state stay as stored.
 */
export function withRowSource(
  instance: TemplateInstance,
  from: number,
  to: number,
  fromKind: TriggerSourceKind,
  toKind: TriggerSourceKind,
): LinkedTriggerActionParams | null {
  const params = linkedTriggerActionParamsOf(instance.values)
  if (params === null) return null
  if (from === to && fromKind === toKind) return params
  if (fromKind === toKind) {
    // An area belongs to its camera: another one starts on the whole picture.
    if (linkAreaOf(params.sources, from) !== null) return withCameraAreas(params, from, to, [])
    const sources = params.sources.map((source): LinkedTriggerSource => {
      if (source.kind === 'detection') {
        if (!source.deviceIds.includes(from)) return source
        const ids = source.deviceIds.map((id) => (id === from ? to : id))
        return { ...source, deviceIds: [...new Set(ids)] }
      }
      return source.deviceId === from ? { ...source, deviceId: to } : source
    })
    return { ...params, sources }
  }
  // A reading has no default: the device keeps its sources until `withRowState` names one.
  if (toKind === 'state') return withSourceOf(params, from, { kind: 'device-fired', deviceId: to })
  const fresh = newTriggerParams(params.targetDeviceId, to, params.action, toKind)
  const [source] = fresh?.sources ?? []
  if (source === undefined) return null
  return withSourceOf(params, from, source)
}

/** What the trigger dialog changed about a source's conditions; null = left as stored. */
export interface TriggerConditions {
  readonly fired: FiredPick | null
  readonly classes: readonly DetectionClass[] | null
  /** The areas a camera is limited to, none for the whole picture; absent or null: left as stored. */
  readonly zones?: readonly string[] | null
  /** What an audio source matches; absent or null: left as stored. */
  readonly audio?: AudioMatch | null
  /** The two-state reading a "state" source starts from; absent or null: left as stored. */
  readonly state?: StateOrigin | null
  /** The condition tree the dialog ended with; undefined: no limit. Always applied. */
  readonly condition: AutomationWhen | undefined
}

/** The instance's params with one source's touched conditions and the run limit applied. */
export function withConditions(
  instance: TemplateInstance,
  deviceId: number,
  conditions: TriggerConditions,
): LinkedTriggerActionParams | null {
  const asInstance = (params: LinkedTriggerActionParams): TemplateInstance => ({
    ...instance,
    values: linkValues(params),
  })
  let params: LinkedTriggerActionParams | null = linkedTriggerActionParamsOf(instance.values)
  if (params !== null && conditions.fired !== null) {
    params = withRowFilter(asInstance(params), deviceId, conditions.fired)
  }
  if (params !== null && conditions.classes !== null) {
    params = withRowClasses(asInstance(params), deviceId, conditions.classes)
  }
  if (params !== null && conditions.zones !== undefined && conditions.zones !== null) {
    params = withRowZones(params, deviceId, conditions.zones)
  }
  if (params !== null && conditions.audio !== undefined && conditions.audio !== null) {
    params = withRowAudio(asInstance(params), deviceId, conditions.audio)
  }
  if (params !== null && conditions.state !== undefined && conditions.state !== null) {
    params = withRowState(asInstance(params), deviceId, conditions.state)
  }
  return params === null ? null : withCondition(asInstance(params), conditions.condition)
}

/** Removing a row: the instance without that device, or its deletion when nothing is left. */
export function withoutRow(instance: TemplateInstance, deviceId: number): RowRemoval {
  const params = linkedTriggerActionParamsOf(instance.values)
  if (params === null) return { kind: 'delete' }
  const sources = sourcesWithout(params.sources, deviceId)
  if (sources.length === 0) return { kind: 'delete' }
  const { onForAreaEmpty, ...rest } = params
  const next: LinkedTriggerActionParams = { ...rest, sources }
  // "when the area is empty" leaves with the last camera that has an area: nothing would end it
  return {
    kind: 'update',
    params: onForAreaEmpty === true && hasAreas(next) ? { ...next, onForAreaEmpty } : next,
  }
}

/** The kind a new link starts on: a camera that reports motion starts there, any other device on its first. */
export function defaultKindOf(kinds: readonly TriggerSourceKind[]): TriggerSourceKind | null {
  return kinds.includes('camera') && kinds.includes('motion') ? 'motion' : (kinds[0] ?? null)
}

/**
 * Every kind of source a picked device is, in the order the dialog offers them (event,
 * state, detection, sound): a camera detects, a motion sensor reports a state, a device
 * with the event-emitter cap fires events, and one device can be several (a doorbell
 * camera, a PIR with a tamper event). A device with only other caps still fires events.
 * A camera HEARS only while audio analysis is bound and active on it: `caps` is the
 * binding index's answer, and a camera whose analysis is switched off has no such binding.
 * `twoState`: the device has a two-state reading of the vocabulary; it is offered last, so
 * it never becomes the kind a device with another one starts on.
 */
export function sourceKindsOf(
  type: string | null,
  caps: readonly string[],
  twoState = false,
): readonly TriggerSourceKind[] {
  const camera = type === 'camera'
  const state = caps.includes(MOTION_CAP)
  const hears = camera && caps.includes(AUDIO_ANALYSIS_CAP)
  const others = caps.some((cap) => cap !== AUDIO_ANALYSIS_CAP)
  const emits = caps.includes(EVENT_EMITTER_CAP) || (!camera && !state && others)
  return [
    ...(emits ? (['emitter'] as const) : []),
    ...(state ? (['motion'] as const) : []),
    ...(camera ? (['camera'] as const) : []),
    ...(hears ? (['audio'] as const) : []),
    ...(twoState ? (['state'] as const) : []),
  ]
}

/**
 * A new row. A button sends the target's default action on any of its events.
 * A motion sensor or a camera holds a switch on for a time: what follows
 * motion is light for a while, not a light left on.
 */
export function newTriggerParams(
  targetDeviceId: number,
  sourceDeviceId: number,
  action: TemplateActionValue,
  sourceKind: TriggerSourceKind = 'emitter',
): LinkedTriggerActionParams | null {
  // Which reading a "state" link starts from is the operator's pick (`withRowState`).
  if (sourceKind === 'emitter' || sourceKind === 'state') {
    return {
      targetDeviceId,
      action,
      sources: [{ kind: 'device-fired', deviceId: sourceDeviceId }],
    }
  }
  const source: LinkedTriggerSource =
    sourceKind === 'motion'
      ? motionSourceOf(sourceDeviceId)
      : sourceKind === 'audio'
        ? audioSourceOf(sourceDeviceId, DEFAULT_AUDIO_MATCH)
        : {
            kind: 'detection',
            deviceIds: [sourceDeviceId],
            subjects: [{ macro: 'person' }],
          }
  return {
    targetDeviceId,
    action,
    ...(canTurnOff(action.actionId) ? { onForSeconds: DEFAULT_ON_FOR_SECONDS } : {}),
    // what follows motion goes off when the motion is over, not while it still lasts
    ...(canTurnOff(action.actionId) && sourceKind === 'motion'
      ? { onForSourceEnds: true as const }
      : {}),
    sources: [source],
  }
}

/** The chips of one axis: what the device declares, then stored ids it no longer declares. */
export function chipIds(declared: readonly string[], stored: readonly string[]): readonly string[] {
  return [...declared, ...stored.filter((id) => !declared.includes(id))]
}

/** The part chips that are off. A pick naming no part is every part: every chip on. */
export function chipsOff(ids: readonly string[], picked: readonly string[]): ReadonlySet<string> {
  return new Set(picked.length === 0 ? [] : ids.filter((id) => !picked.includes(id)))
}

/** The parts the chips say: every chip on names no part (unfiltered); every chip off is no pick at all (null). */
export function pickedOf(
  ids: readonly string[],
  off: ReadonlySet<string>,
): readonly string[] | null {
  const on = ids.filter((id) => !off.has(id))
  if (on.length === 0) return null
  return on.length === ids.length ? [] : on
}

/**
 * The event chips that are off. The dialog's own pick (`explicit`) is exactly the events
 * it names, none included. A stored link that names no event is unfiltered, and shows
 * every chip on.
 */
export function eventChipsOff(
  ids: readonly string[],
  picked: readonly string[],
  explicit: boolean,
): ReadonlySet<string> {
  if (!explicit && picked.length === 0) return new Set()
  return new Set(ids.filter((id) => !picked.includes(id)))
}

/** The most ids one narrowing list of a link may carry: the stored source refuses a longer one. */
export const FIRED_LIST_MAX = 64

/** Which chips a change in the dialog touched. */
export type FiredAxis = 'events' | 'parts'

function everyOn(chips: readonly string[] | null, picked: readonly string[]): boolean {
  return chips !== null && chips.length > 0 && chips.every((id) => picked.includes(id))
}

export interface SavedFiredInput {
  /** What the dialog holds; null: nothing was touched. */
  readonly fired: FiredPick | null
  /** The operator changed an event chip. Off: the events are the stored ones, as stored. */
  readonly eventsTouched: boolean
  /** The event chips offered; null until the device answered. */
  readonly chips: readonly string[] | null
}

/**
 * The pick Save hands back; null leaves the stored link alone. Events the operator did
 * not touch go back exactly as stored: a link that names none stays unfiltered, and
 * keeps firing on an event its device declares later. Touched events with every chip on
 * are stored as no list too, like the parts.
 */
export function savedFired(input: SavedFiredInput): FiredPick | null {
  const { fired, eventsTouched, chips } = input
  if (fired === null || !eventsTouched) return fired
  return everyOn(chips, fired.events) ? { events: [], parts: fired.parts } : fired
}

/**
 * Whether an event link has its events: none picked (`missing`), not yet known
 * (`loading`), or more than a link can store (`tooMany`).
 */
export type EventsNeed = 'ok' | 'missing' | 'loading' | 'tooMany'

export interface EventsNeedInput {
  readonly kind: TriggerSourceKind | null
  /** The events are the dialog's own pick: a new link, another kind, or a touched event chip. */
  readonly explicit: boolean
  /** The events and parts the dialog shows on. */
  readonly pick: FiredPick
  /** The event chips offered; null until the device answered. */
  readonly chips: readonly string[] | null
}

/**
 * What stops an event link from being saved. A pick the operator made needs at least one
 * event, unless the device declares none: that link is unfiltered. A stored link whose
 * events the operator did not touch is saved as it is. No list goes out longer than the
 * stored source takes; every chip on is no list, whatever their number.
 */
export function eventsNeed(input: EventsNeedInput): EventsNeed {
  const { kind, explicit, pick, chips } = input
  if (kind !== 'emitter') return 'ok'
  if (pick.parts.length > FIRED_LIST_MAX) return 'tooMany'
  if (!explicit) return 'ok'
  if (pick.events.length === 0) {
    if (chips === null) return 'loading'
    return chips.length === 0 ? 'ok' : 'missing'
  }
  if (everyOn(chips, pick.events)) return 'ok'
  return pick.events.length > FIRED_LIST_MAX ? 'tooMany' : 'ok'
}

export interface FilterSummary {
  /** Event tokens, or categories; empty: the link names none. */
  readonly events: readonly string[]
  /** Parts of the device; empty: the link names none. */
  readonly parts: readonly string[]
  readonly custom: boolean
}

export function filterSummary(filter: TriggerFilter): FilterSummary {
  if (
    filter.kind === 'custom' ||
    filter.kind === 'motion' ||
    filter.kind === 'state' ||
    filter.kind === 'detection' ||
    filter.kind === 'audio'
  ) {
    return { events: [], parts: [], custom: filter.kind === 'custom' }
  }
  if (filter.kind === 'category') return { events: filter.categories, parts: [], custom: false }
  return { events: filter.events, parts: filter.parts, custom: false }
}

/**
 * The parameters with another action and hold: a hold stays only on an action that can be held,
 * counts from the empty area only while a camera of the link is limited to one, and from the end
 * of the source only while every source of the link is a two-state reading.
 */
export function withActionHold(
  params: LinkedTriggerActionParams,
  action: TemplateActionValue,
  holdSeconds: number | null,
  areaEmpty: boolean,
  sourceEnds = false,
): LinkedTriggerActionParams {
  const { onForSeconds: _held, onForAreaEmpty: _empty, onForSourceEnds: _ends, ...plain } = params
  if (!canTurnOff(action.actionId) || holdSeconds === null) return { ...plain, action }
  const untilEmpty = areaEmpty && hasAreas(params)
  return {
    ...plain,
    action,
    onForSeconds: holdSeconds,
    ...(untilEmpty ? { onForAreaEmpty: true as const } : {}),
    ...(sourceEnds && !untilEmpty && allTwoStateSources(params.sources)
      ? { onForSourceEnds: true as const }
      : {}),
  }
}

/** What the link dialog still needs, in the order it shows them. */
export type DialogMissing =
  | 'source'
  | 'events'
  | 'eventsLoading'
  | 'eventsTooMany'
  | 'audio'
  | 'state'
  | 'target'
  | 'action'
  | 'condition'

export interface DialogMissingInput {
  readonly deviceId: number | null
  readonly kind: TriggerSourceKind | null
  /** An event link with the device's events known and none picked. */
  readonly eventsMissing: boolean
  /** An event link with none picked whose device has not yet answered which events it declares. */
  readonly eventsLoading: boolean
  /** An event link whose picked events or parts are more than a link can store. */
  readonly eventsTooMany?: boolean
  /** A sound link that asks for neither a label nor a loud noise. */
  readonly audioEmpty?: boolean
  /** A state link with no reading picked. */
  readonly stateMissing?: boolean
  /** The device the link commands is not picked yet. */
  readonly targetMissing?: boolean
  readonly action: TemplateActionValue | null
  readonly conditionBroken: boolean
}

export function dialogMissing(input: DialogMissingInput): readonly DialogMissing[] {
  return [
    ...(input.deviceId === null || input.kind === null ? (['source'] as const) : []),
    ...(input.eventsMissing ? (['events'] as const) : []),
    ...(input.eventsLoading ? (['eventsLoading'] as const) : []),
    ...(input.eventsTooMany === true ? (['eventsTooMany'] as const) : []),
    ...(input.audioEmpty === true ? (['audio'] as const) : []),
    ...(input.stateMissing === true ? (['state'] as const) : []),
    // Its action is asked for once the device is picked.
    ...(input.targetMissing === true ? (['target'] as const) : []),
    ...(input.action === null && input.targetMissing !== true ? (['action'] as const) : []),
    ...(input.conditionBroken ? (['condition'] as const) : []),
  ]
}
