/**
 * The `audio` trigger: its shape (shared by the `when` leaf and the linked
 * trigger source) and its per-event decision — does this audio-heard event
 * start a run, and if not, WHY not.
 *
 * Source: `EventCategory.PipelineAnalyticsAudioHeard` — payload {@link AudioHeard}
 * (`deviceId`, `timestamp`, `origin` classified|level, `className`, `score`,
 * `dbfs`). The device is in the DATA.
 *
 * Stateless: the producer emits one fire per persisted audio event and one per
 * level peak, already debounced (episodes, the level detector's cooldown), so
 * there is nothing to remember here and no per-window matching. Events are
 * telemetry (D8): a dropped one misses a fire, and nothing durable depends on it.
 *
 * The rule is `labels` OR `loud`:
 * - `labels` (with the optional `minScore`) match a `classified` fire only;
 * - `loudDbfs` matches ANY fire whose measured level is at or over it, a
 *   level-only one included.
 * A source that sets both fires on either. AND would hide exactly the loud,
 * unlabelled bang the loud condition exists for.
 *
 * An empty `labels` is NOT "any sound": it is refused, and so is a source with
 * neither `labels` nor `loudDbfs`. "Any sound" would fire on every persisted
 * episode of every class the camera hears; an operator who wants that picks
 * the labels, or a loud threshold.
 */
import { z } from 'zod'
import type { AudioHeardOrigin } from '../capabilities/schemas/audio-heard.js'
import { AUDIO_MACRO_LABELS } from '../catalogs/audio-classmap.js'
import type { LabelDefinition } from '../types/labels.js'

/** The label no fire carries: the classified route never persists silence. */
const NEVER_FIRED_LABEL = 'silence'

/** The labels an audio source may list — what a UI offers in its multi-select. */
export const AUDIO_TRIGGER_LABELS: readonly LabelDefinition[] = AUDIO_MACRO_LABELS.filter(
  (label) => label.id !== NEVER_FIRED_LABEL,
)

const AUDIO_TRIGGER_LABEL_IDS: ReadonlySet<string> = new Set(
  AUDIO_TRIGGER_LABELS.map((label) => label.id),
)

export function isAudioTriggerLabel(id: string): boolean {
  return AUDIO_TRIGGER_LABEL_IDS.has(id)
}

/** dBFS is 0 at full scale and negative below it. */
export const AUDIO_TRIGGER_LOUD_DBFS_MIN = -100
export const AUDIO_TRIGGER_LOUD_DBFS_MAX = 0

/** The fields of an audio source, without its `kind`: spread into the leaf and the linked source. */
export const audioTriggerFields = {
  /** The camera that hears. */
  deviceId: z.number().int().nonnegative(),
  /** Macro labels (`AUDIO_TRIGGER_LABELS` ids); a classified fire of any listed one matches. */
  labels: z
    .array(z.string().refine(isAudioTriggerLabel, { message: 'not an audio label a fire carries' }))
    .min(1)
    .max(AUDIO_TRIGGER_LABELS.length)
    .optional(),
  /** The score a listed label must reach; meaningless without `labels`. */
  minScore: z.number().min(0).max(1).optional(),
  /** Any fire measured at or over this level matches, labelled or not. */
  loudDbfs: z.number().min(AUDIO_TRIGGER_LOUD_DBFS_MIN).max(AUDIO_TRIGGER_LOUD_DBFS_MAX).optional(),
}

interface AudioTriggerConditions {
  readonly labels?: readonly string[] | undefined
  readonly minScore?: number | undefined
  readonly loudDbfs?: number | undefined
}

/** The rule every audio source obeys, said once for the leaf and the linked source. */
export function refineAudioTrigger(value: AudioTriggerConditions, ctx: z.RefinementCtx): void {
  if (value.labels === undefined && value.loudDbfs === undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'an audio source needs labels, a loud threshold, or both',
      path: ['labels'],
    })
  }
  if (value.minScore !== undefined && value.labels === undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'a minimum score applies to labels: there are none',
      path: ['minScore'],
    })
  }
}

export const AudioTriggerSpecSchema = z.object(audioTriggerFields).superRefine(refineAudioTrigger)
export type AudioTriggerSpec = z.infer<typeof AudioTriggerSpecSchema>

/** The fields of an audio fire the trigger reads (all `unknown`: off the bus). */
export interface AudioHeardInput {
  readonly deviceId?: unknown
  readonly origin?: unknown
  readonly className?: unknown
  readonly score?: unknown
  readonly dbfs?: unknown
}

/** What an audio run exposes to conditions and actions. */
export interface AudioVars {
  readonly deviceId: number
  /** The macro label; null on a level-only fire: it carries none, which is not an empty one. */
  readonly className: string | null
  /** The label's score; null on a level-only fire: unscored is never a number a floor could compare. */
  readonly score: number | null
  /** The measured level; null when the frame carried none. */
  readonly dbfs: number | null
  readonly origin: AudioHeardOrigin
}

export type AudioDecision =
  /** Another camera's event: not this trigger's business, neither fired nor traced. */
  | { readonly kind: 'ignore'; readonly why: string }
  /**
   * Not an audio-heard event at all. Neither fired nor traced, but the caller
   * LOGS it: a payload that stopped parsing would otherwise look like a camera
   * that hears nothing. `deviceId` is null when even that was unreadable.
   */
  | { readonly kind: 'malformed'; readonly why: string; readonly deviceId: number | null }
  | { readonly kind: 'reject'; readonly reason: string; readonly vars: AudioVars }
  | { readonly kind: 'fire'; readonly reason: string; readonly vars: AudioVars }

function isOrigin(value: unknown): value is AudioHeardOrigin {
  return value === 'classified' || value === 'level'
}

/** The event's own facts, or why it is not an audio-heard event. */
function varsOf(event: AudioHeardInput): AudioVars | string {
  const { deviceId, origin } = event
  if (typeof deviceId !== 'number') return 'no numeric deviceId'
  if (!isOrigin(origin)) return `unknown origin ${String(origin)}`
  const dbfs = typeof event.dbfs === 'number' && Number.isFinite(event.dbfs) ? event.dbfs : null
  if (origin === 'level') return { deviceId, className: null, score: null, dbfs, origin }
  if (typeof event.className !== 'string') return 'a classified event with no label'
  if (typeof event.score !== 'number') return 'a classified event with no score'
  return { deviceId, className: event.className, score: event.score, dbfs, origin }
}

/** Why the labels do not match this fire, or null when they do. */
function labelMiss(trigger: AudioTriggerConditions, vars: AudioVars): string | null {
  if (trigger.labels === undefined) return 'no labels asked'
  if (vars.className === null || vars.score === null) return 'a level peak carries no label'
  if (!trigger.labels.includes(vars.className)) {
    return `${vars.className} is not one of [${trigger.labels.join(', ')}]`
  }
  if (trigger.minScore !== undefined && vars.score < trigger.minScore) {
    return `${vars.className} score ${vars.score} < ${trigger.minScore}`
  }
  return null
}

/** Why the fire is not loud enough, or null when it is. */
function loudMiss(trigger: AudioTriggerConditions, vars: AudioVars): string | null {
  if (trigger.loudDbfs === undefined) return 'no loud threshold asked'
  if (vars.dbfs === null) return 'the level was not measured'
  if (vars.dbfs < trigger.loudDbfs) return `${vars.dbfs} dBFS < ${trigger.loudDbfs}`
  return null
}

/**
 * A source as the decision reads it. The camera is optional because a `when` leaf
 * the editor has not finished holds none; such a leaf is never stored, and here it
 * simply matches no event.
 */
export interface AudioTriggerInput extends AudioTriggerConditions {
  readonly deviceId?: number | undefined
}

export function evaluateAudioTrigger(
  trigger: AudioTriggerInput,
  event: AudioHeardInput,
): AudioDecision {
  const vars = varsOf(event)
  if (typeof vars === 'string') {
    return {
      kind: 'malformed',
      why: `malformed audio-heard event: ${vars}`,
      deviceId: typeof event.deviceId === 'number' ? event.deviceId : null,
    }
  }
  if (vars.deviceId !== trigger.deviceId) {
    return { kind: 'ignore', why: `device ${vars.deviceId} is not the trigger's camera` }
  }
  const label = labelMiss(trigger, vars)
  if (label === null) {
    return {
      kind: 'fire',
      reason: `${vars.className} ${vars.score} on device ${vars.deviceId}`,
      vars,
    }
  }
  const loud = loudMiss(trigger, vars)
  if (loud === null) {
    return { kind: 'fire', reason: `${vars.dbfs} dBFS on device ${vars.deviceId}`, vars }
  }
  return { kind: 'reject', reason: `${label}; ${loud}`, vars }
}
