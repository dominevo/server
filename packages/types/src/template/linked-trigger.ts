/**
 * The typed parameters of the `builtin:linked-trigger` automation template
 * (D1086): "this device is commanded when that device fires an event". An
 * instance is an ordinary automation made from the template, so the engine's
 * traces and run modes apply; the template only fixes the shape. The operator
 * reads and writes it from the COMMANDED device's Customize tab.
 *
 * A source is something that HAPPENS: a device that fired (`device-fired`,
 * optionally one part, event, shared kind and payload predicates), a device
 * event of a category, a device field taking a value (`device-becomes`: motion
 * detected), a camera detecting a class (`detection`), or a camera hearing a
 * listed sound or a loud one (`audio`). The action is a plain
 * on, off or toggle of one capability of the target, or (the generic form) any
 * vocabulary action the target offers with its typed args. "Turn on" may be turned off
 * again (`onForSeconds`): after a time, which the hub keeps (`timed-run`, D1315), or that
 * long after the area that started it is empty or the two-state source that started it is
 * back at rest (D1353), which the link keeps (`automation/on-for.ts`).
 * Either way the target is turned on only if it is off, and each new event restarts the time. An optional condition tree (time, device states, any mix) limits when it runs. A
 * linked trigger commands the target; it never claims the target's state (that
 * belongs to the target's own provider, D663).
 */
import { z } from 'zod'
import { EventVocabularyKindSchema } from '../capabilities/event-vocabulary.js'
import { audioTriggerFields, refineAudioTrigger } from '../automation/audio-trigger.js'
import { DetectionSubjectSchema } from '../automation/detection-subject.js'
import type { LooseVocabAction, LooseVocabOpenArg } from '../device/cap-vocabulary/types.js'
import { findVocabAction } from '../device/cap-vocabulary/action-index.js'
import { unitDimension, unitsForDimension, unitsForQuantity } from '../units/index.js'
import { ON_FOR_MAX_SECONDS, onForActionOf } from '../automation/on-for.js'
import { retiredRunRefusal } from '../automation/retired-timed-runs.js'
import { allTwoStateSources, SOURCE_ENDS_NEEDS_TWO_STATE } from '../automation/source-ends.js'
import {
  TemplateActionValueSchema,
  TemplateConditionValueSchema,
  TemplateDeviceStateValueSchema,
  TemplateTimeWindowValueSchema,
  type TemplateInputValues,
} from '../automation/template-link.js'
import { DeviceFiredMatchSchema, type AutomationWhen } from '../automation/when.js'

export { LINKED_TRIGGER_TEMPLATE_ID } from './linked-trigger-id.js'
/** The input key whose value is the commanded device: the read keys on it. */
export const LINKED_TRIGGER_TARGET_INPUT = 'target'
export const LINKED_TRIGGER_SOURCES_MAX = 10

const deviceId = z.number().int().nonnegative()

/** A device of the `event-emitter` capability reported an event (a button press). */
export const LinkedTriggerFiredSourceSchema = z.object({
  kind: z.literal('device-fired'),
  deviceId,
  /** Parts of the device (a button's channel); absent matches any. */
  sourceIds: z.array(z.string().min(1)).min(1).max(64).optional(),
  /** The device's own event tokens (`PRESS_SHORT`); absent matches any. */
  eventIds: z.array(z.string().min(1)).min(1).max(64).optional(),
  kinds: z.array(EventVocabularyKindSchema).min(1).optional(),
  /** Payload predicates: each value at `path` of the fire's data equals `equals`. */
  match: z.array(DeviceFiredMatchSchema).min(1).max(8).optional(),
})

/** A device event of a category (an `EventCategory` value). */
export const LinkedTriggerEventSourceSchema = z.object({
  kind: z.literal('device-event'),
  deviceId,
  category: z.string().min(1),
})

/** A field of a device takes a value (a motion sensor's `detected` becomes true). */
export const LinkedTriggerBecomesSourceSchema = z.object({
  kind: z.literal('device-becomes'),
  deviceId,
  cap: z.string().min(1),
  fieldPath: z.string().min(1),
  becomes: z.union([z.string(), z.number(), z.boolean()]),
})

/** A camera detects one of the listed classes. */
export const LinkedTriggerDetectionSourceSchema = z.object({
  kind: z.literal('detection'),
  deviceIds: z.array(deviceId).min(1),
  subjects: z.array(DetectionSubjectSchema).min(1),
  /**
   * Only what entered one of these areas (zone ids); absent is the whole picture. A zone id
   * belongs to one camera, so a source with areas names the cameras that have them. An area that
   * was deleted matches nothing: the source stops, it never widens.
   */
  zones: z.array(z.string().min(1)).min(1).optional(),
})

/**
 * A camera hears a listed label, a level at or over `loudDbfs`, or either when
 * both are set (`audio-trigger.ts`). Offer it only for a camera whose audio
 * analysis is active: without it nothing ever fires.
 */
export const LinkedTriggerAudioSourceSchema = z
  .object({ kind: z.literal('audio'), ...audioTriggerFields })
  .superRefine(refineAudioTrigger)

export const LinkedTriggerSourceSchema = z.discriminatedUnion('kind', [
  LinkedTriggerFiredSourceSchema,
  LinkedTriggerEventSourceSchema,
  LinkedTriggerBecomesSourceSchema,
  LinkedTriggerDetectionSourceSchema,
  LinkedTriggerAudioSourceSchema,
])
export type LinkedTriggerSource = z.infer<typeof LinkedTriggerSourceSchema>

export const LINKED_TRIGGER_ACTIONS = ['on', 'off', 'toggle'] as const
export const LinkedTriggerActionSchema = z.enum(LINKED_TRIGGER_ACTIONS)
export type LinkedTriggerAction = z.infer<typeof LinkedTriggerActionSchema>

/** The template input keys of the optional duration and condition. */
export const LINKED_TRIGGER_ON_FOR_INPUT = 'onFor'
/** Whether the time counts from when the area is empty, not from the event (planning#1710). */
export const LINKED_TRIGGER_AREA_EMPTY_INPUT = 'onForAreaEmpty'
/** Whether the time counts from when the source is back at rest, not from the event (planning#1826). */
export const LINKED_TRIGGER_SOURCE_ENDS_INPUT = 'onForSourceEnds'
export const LINKED_TRIGGER_CONDITION_INPUT = 'condition'
/** The retired inputs the condition replaced (D1144): read only by the migration. */
const LEGACY_WINDOW_INPUT = 'active'
const LEGACY_STATE_INPUT = 'activeWhen'

export const LinkedTriggerParamsSchema = z
  .object({
    targetDeviceId: deviceId,
    action: LinkedTriggerActionSchema,
    /** The capability the action is sent to (`switch.on`); a vocabulary action must exist for it. */
    capability: z.string().min(1).default('switch'),
    /** With `on`: on only if it is off, and off again after this long. */
    onForSeconds: z.number().int().min(1).max(ON_FOR_MAX_SECONDS).optional(),
    /** Only while this condition tree holds; absent is always active. */
    condition: TemplateConditionValueSchema.optional(),
    sources: z.array(LinkedTriggerSourceSchema).min(1).max(LINKED_TRIGGER_SOURCES_MAX),
  })
  .superRefine((params, ctx) => {
    if (params.onForSeconds === undefined) return
    if (onForActionOf(`${params.capability}.${params.action}`) === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'only "on" can be held for a time',
        path: ['onForSeconds'],
      })
    }
  })
/**
 * The recursive condition schema takes `unknown` in, so `z.input` would type
 * `condition` as unknown: it is named as the tree it is.
 */
export type LinkedTriggerParams = Omit<z.input<typeof LinkedTriggerParamsSchema>, 'condition'> & {
  readonly condition?: AutomationWhen
}

/** The template input values for the parameters; the template judges them again. */
export function linkedTriggerValues(params: LinkedTriggerParams): TemplateInputValues {
  const parsed = LinkedTriggerParamsSchema.parse(params)
  return {
    [LINKED_TRIGGER_TARGET_INPUT]: parsed.targetDeviceId,
    action: { actionId: `${parsed.capability}.${parsed.action}` },
    when: parsed.sources.map((source) => ({ ...source })),
    ...(parsed.onForSeconds === undefined
      ? {}
      : { [LINKED_TRIGGER_ON_FOR_INPUT]: parsed.onForSeconds }),
    ...(parsed.condition === undefined
      ? {}
      : { [LINKED_TRIGGER_CONDITION_INPUT]: parsed.condition }),
  }
}

const ActionValueSchema = z.object({ actionId: z.string().min(1) })

/**
 * The parameters stored values describe, or null when they are not a linked
 * trigger this release can read (an unknown action, a source kind it does not
 * know). The Customize tab shows such an instance as unreadable; it never
 * rewrites what it could not read.
 */
export function linkedTriggerParamsOf(
  values: TemplateInputValues,
): z.output<typeof LinkedTriggerParamsSchema> | null {
  const action = ActionValueSchema.safeParse(values['action'])
  if (!action.success) return null
  const dot = action.data.actionId.lastIndexOf('.')
  if (dot <= 0) return null
  const parsed = LinkedTriggerParamsSchema.safeParse({
    targetDeviceId: values[LINKED_TRIGGER_TARGET_INPUT],
    capability: action.data.actionId.slice(0, dot),
    action: action.data.actionId.slice(dot + 1),
    sources: values['when'],
    ...(values[LINKED_TRIGGER_ON_FOR_INPUT] === undefined
      ? {}
      : { onForSeconds: values[LINKED_TRIGGER_ON_FOR_INPUT] }),
    ...(values[LINKED_TRIGGER_CONDITION_INPUT] === undefined
      ? {}
      : { condition: values[LINKED_TRIGGER_CONDITION_INPUT] }),
  })
  return parsed.success ? parsed.data : null
}

/** The units a number arg may be picked in: its own, those of its dimension, those of its quantity. */
function unitsOfArg(arg: LooseVocabOpenArg): readonly string[] {
  if (arg.offer.kind !== 'number') return []
  const own = arg.offer.unit
  const dimension = own === undefined ? undefined : unitDimension(own)
  return [
    ...(own === undefined ? [] : [own]),
    ...(dimension === undefined ? [] : unitsForDimension(dimension)),
    ...(arg.offer.quantity === undefined ? [] : unitsForQuantity(arg.offer.quantity)),
  ]
}

/** Why `argUnits` name an arg or a unit the action does not declare, or null when they fit. */
function argUnitsProblem(
  action: LooseVocabAction,
  argUnits: Readonly<Record<string, string>> | undefined,
): string | null {
  for (const [key, unit] of Object.entries(argUnits ?? {})) {
    const arg = (action.openArgs ?? []).find((o) => o.key === key)
    if (arg === undefined) return `"${action.id}" takes no "${key}"`
    if (!unitsOfArg(arg).includes(unit)) return `"${key}" is not picked in "${unit}"`
  }
  return null
}

/** Why `args` do not fit what the action's vocabulary entry opens, or null when they fit. */
function actionArgsProblem(
  action: LooseVocabAction,
  args: Readonly<Record<string, unknown>> | undefined,
): string | null {
  const open = action.openArgs ?? []
  const given = args ?? {}
  const unknown = Object.keys(given).find((key) => !open.some((o) => o.key === key))
  if (unknown !== undefined) return `"${action.id}" takes no "${unknown}"`
  for (const arg of open) {
    const value = given[arg.key]
    if (value === undefined) {
      if (arg.optional !== true) return `"${arg.key}" is required`
      continue
    }
    const offer = arg.offer
    const fits =
      offer.kind === 'enum'
        ? offer.values.some((v) => v.value === value)
        : offer.kind === 'number'
          ? typeof value === 'number' &&
            Number.isFinite(value) &&
            (offer.min === undefined || value >= offer.min) &&
            (offer.max === undefined || value <= offer.max)
          : offer.kind === 'boolean'
            ? typeof value === 'boolean'
            : offer.kind === 'text'
              ? typeof value === 'string'
              : typeof value === 'string' || typeof value === 'number'
    if (!fits) return `"${arg.key}" does not fit what ${action.id} offers`
  }
  return null
}

/**
 * The generic form (planning#1084): the action is any vocabulary action the
 * target offers, with its typed args. `LinkedTriggerParamsSchema` stays the
 * plain on / off / toggle form earlier releases wrote.
 */
export const LinkedTriggerActionParamsSchema = z
  .object({
    targetDeviceId: deviceId,
    /** Any vocabulary action the target offers, with its open args (`switch.toggle`, `fan.oscillateOn`). */
    action: TemplateActionValueSchema,
    /** With `switch.on`: on only if it is off, and off again after this long. */
    onForSeconds: z.number().int().min(1).max(ON_FOR_MAX_SECONDS).optional(),
    /** With a time and a source limited to areas: the time counts from when the area is empty. */
    onForAreaEmpty: z.literal(true).optional(),
    /** With a time and two-state sources only: the time counts from when they are back at rest. */
    onForSourceEnds: z.literal(true).optional(),
    /** Only while this condition tree holds; absent is always active. */
    condition: TemplateConditionValueSchema.optional(),
    sources: z.array(LinkedTriggerSourceSchema).min(1).max(LINKED_TRIGGER_SOURCES_MAX),
  })
  .superRefine((params, ctx) => {
    const found = findVocabAction(params.action.actionId)
    if (found === undefined) {
      ctx.addIssue({
        code: 'custom',
        message:
          retiredRunRefusal(params.action.actionId) ??
          `"${params.action.actionId}" is not a vocabulary action`,
        path: ['action', 'actionId'],
      })
      return
    }
    const problem = actionArgsProblem(found.action, params.action.args)
    if (problem !== null)
      ctx.addIssue({
        code: 'custom',
        message: problem,
        path: ['action', 'args'],
      })
    const unitProblem = argUnitsProblem(found.action, params.action.argUnits)
    if (unitProblem !== null)
      ctx.addIssue({
        code: 'custom',
        message: unitProblem,
        path: ['action', 'argUnits'],
      })
    if (params.onForSeconds !== undefined && onForActionOf(params.action.actionId) === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'only a turn-on action can be turned off after a time',
        path: ['onForSeconds'],
      })
    }
    if (params.action.onFor !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a link keeps its time beside the action, in onForSeconds',
        path: ['action', 'onFor'],
      })
    }
    if (params.onForAreaEmpty === true && params.onForSeconds === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'waiting for an empty area needs a time',
        path: ['onForAreaEmpty'],
      })
    }
    if (params.onForSourceEnds !== true) return
    if (params.onForSeconds === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'waiting for the source to end needs a time',
        path: ['onForSourceEnds'],
      })
    }
    if (params.onForAreaEmpty === true) {
      ctx.addIssue({
        code: 'custom',
        message: 'a link waits for an empty area or for its source to end, not both',
        path: ['onForSourceEnds'],
      })
    }
    if (!allTwoStateSources(params.sources)) {
      ctx.addIssue({
        code: 'custom',
        message: SOURCE_ENDS_NEEDS_TWO_STATE,
        path: ['onForSourceEnds'],
      })
    }
  })
/**
 * The recursive condition schema takes `unknown` in, so `z.input` would type
 * `condition` as unknown: it is named as the tree it is.
 */
export type LinkedTriggerActionParams = Omit<
  z.input<typeof LinkedTriggerActionParamsSchema>,
  'condition'
> & {
  readonly condition?: AutomationWhen
}

/** The template input values for the parameters; the template judges them again. */
export function linkedTriggerActionValues(params: LinkedTriggerActionParams): TemplateInputValues {
  const parsed = LinkedTriggerActionParamsSchema.parse(params)
  return {
    [LINKED_TRIGGER_TARGET_INPUT]: parsed.targetDeviceId,
    action: parsed.action,
    when: parsed.sources.map((source) => ({ ...source })),
    ...(parsed.onForSeconds === undefined
      ? {}
      : { [LINKED_TRIGGER_ON_FOR_INPUT]: parsed.onForSeconds }),
    ...(parsed.onForAreaEmpty === undefined ? {} : { [LINKED_TRIGGER_AREA_EMPTY_INPUT]: true }),
    ...(parsed.onForSourceEnds === undefined ? {} : { [LINKED_TRIGGER_SOURCE_ENDS_INPUT]: true }),
    ...(parsed.condition === undefined
      ? {}
      : { [LINKED_TRIGGER_CONDITION_INPUT]: parsed.condition }),
  }
}

/**
 * The parameters stored values describe, or null when they are not a linked
 * trigger this release can read (an action this release's vocabulary does not
 * have, args that do not fit it, a source kind it does not know). The
 * Customize tab shows such an instance as unreadable; it never rewrites what
 * it could not read.
 */
export function linkedTriggerActionParamsOf(
  values: TemplateInputValues,
): z.output<typeof LinkedTriggerActionParamsSchema> | null {
  const parsed = LinkedTriggerActionParamsSchema.safeParse({
    targetDeviceId: values[LINKED_TRIGGER_TARGET_INPUT],
    action: values['action'],
    sources: values['when'],
    ...(values[LINKED_TRIGGER_ON_FOR_INPUT] === undefined
      ? {}
      : { onForSeconds: values[LINKED_TRIGGER_ON_FOR_INPUT] }),
    // off is the same as absent
    ...(values[LINKED_TRIGGER_AREA_EMPTY_INPUT] === true ? { onForAreaEmpty: true } : {}),
    ...(values[LINKED_TRIGGER_SOURCE_ENDS_INPUT] === true ? { onForSourceEnds: true } : {}),
    ...(values[LINKED_TRIGGER_CONDITION_INPUT] === undefined
      ? {}
      : { condition: values[LINKED_TRIGGER_CONDITION_INPUT] }),
  })
  return parsed.success ? parsed.data : null
}

export interface LinkedTriggerValuesMigration {
  /** `unchanged`: already the one shape. `unreadable`: a legacy value did not parse; `values` is the input, untouched. */
  readonly status: 'unchanged' | 'migrated' | 'unreadable'
  readonly values: TemplateInputValues
}

/**
 * The stored values of a linked trigger made before D1144 (`active` time window,
 * `activeWhen` device state) in the one shape: a `condition` tree. Pure and
 * idempotent: a second pass over its own output is `unchanged`. A legacy value
 * that does not parse is `unreadable` and the values come back as they were.
 */
export function migrateLinkedTriggerValues(
  values: TemplateInputValues,
): LinkedTriggerValuesMigration {
  const window = values[LEGACY_WINDOW_INPUT]
  const state = values[LEGACY_STATE_INPUT]
  if (window === undefined && state === undefined) return { status: 'unchanged', values }
  const children: AutomationWhen[] = []
  const existing = values[LINKED_TRIGGER_CONDITION_INPUT]
  if (existing !== undefined) {
    const parsed = TemplateConditionValueSchema.safeParse(existing)
    if (!parsed.success) return { status: 'unreadable', values }
    children.push(parsed.data)
  }
  if (window !== undefined) {
    const parsed = TemplateTimeWindowValueSchema.safeParse(window)
    if (!parsed.success) return { status: 'unreadable', values }
    children.push({ kind: 'time-is', ...parsed.data })
  }
  if (state !== undefined) {
    const parsed = TemplateDeviceStateValueSchema.safeParse(state)
    if (!parsed.success) return { status: 'unreadable', values }
    children.push({ kind: 'device-is', ...parsed.data })
  }
  const tree: AutomationWhen =
    children.length === 1 && children[0] !== undefined ? children[0] : { kind: 'all', children }
  const checked = TemplateConditionValueSchema.safeParse(tree)
  if (!checked.success) return { status: 'unreadable', values }
  const { [LEGACY_WINDOW_INPUT]: _w, [LEGACY_STATE_INPUT]: _s, ...rest } = values
  return {
    status: 'migrated',
    values: { ...rest, [LINKED_TRIGGER_CONDITION_INPUT]: checked.data },
  }
}
