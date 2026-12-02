/**
 * The `trigger` stage: ONE event or state leaf, restricted to what the picked
 * trigger device serves (its fields, its event categories, its zones).
 */
import {
  DETECTION_MACROS,
  enumOf,
  int,
  obj,
  OPERATORS,
  SUN_EVENTS,
  WEEKDAYS,
  arr,
  str,
} from '../draft-schemas.js'
import type { JsonSchema } from '../draft-types.js'
import type { StageAccept, StageDef, StagePrompt } from './stage-runner.js'
import { deviceOfState, type AutomationState, type JsonObject } from './automation-state.js'
import {
  capsOfDevices,
  describeField,
  type FieldOption,
  fieldOf,
  fieldOptionsOf,
  intIn,
  stageSystem,
  stringIn,
} from './slot-kit.js'

const SUBJECT = 'a home-automation draft'
const SCALAR: JsonSchema = { type: ['string', 'number', 'boolean'] }
const COMPARATORS = OPERATORS.filter((o) => o !== 'contains' && o !== 'in')
const SCHEDULE_AT = ['clock', ...SUN_EVENTS] as const

/** The value a field can take, read from a model's scalar; `undefined` when it does not fit. */
export function valueOfField(
  field: FieldOption,
  raw: unknown,
): string | number | boolean | undefined {
  switch (field.kind) {
    case 'boolean':
      if (typeof raw === 'boolean') return raw
      return raw === 'true' ? true : raw === 'false' ? false : undefined
    case 'enum':
      return stringIn(raw, field.values)
    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
    case 'value':
      return typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
        ? raw
        : undefined
  }
}

export function fieldSlotIssue(field: FieldOption): string {
  const what = field.kind === 'enum' ? field.values.join(' | ') : field.kind
  return `"value" does not fit ${field.key}: it takes ${what}`
}

function triggerFields(state: AutomationState): readonly FieldOption[] {
  const device = deviceOfState(state, state.triggerDeviceId)
  return device === undefined ? [] : fieldOptionsOf(capsOfDevices([device]))
}

function withTrigger(state: AutomationState, trigger: JsonObject): StageAccept<AutomationState> {
  return { ok: true, state: { ...state, trigger } }
}

function fieldPrompt(state: AutomationState, family: string): StagePrompt {
  const fields = triggerFields(state)
  const device = deviceOfState(state, state.triggerDeviceId)
  const comparator = family === 'device-is'
  return {
    system: stageSystem(
      SUBJECT,
      comparator
        ? 'Pick the device field to test, how to compare it, and the value.'
        : 'Pick the device field whose change starts the automation and the value it takes.',
    ),
    user: [
      `Request: ${state.description}`,
      `Trigger device: ${device?.name ?? '?'}`,
      'Fields (field: what it takes):',
      ...fields.map((f) => `- ${describeField(f)}`),
    ].join('\n'),
    schema: obj(
      {
        field: enumOf(fields.map((f) => f.key)),
        ...(comparator ? { operator: enumOf(COMPARATORS) } : {}),
        value: SCALAR,
      },
      comparator ? ['field', 'operator', 'value'] : ['field', 'value'],
    ),
    offered: fields.map((f) => f.key).join(' '),
  }
}

function fieldAccept(
  state: AutomationState,
  answer: unknown,
  family: string,
): StageAccept<AutomationState> {
  const fields = triggerFields(state)
  const field = fields.find((f) => f.key === fieldOf(answer, 'field'))
  const deviceId = state.triggerDeviceId
  if (field === undefined || deviceId === undefined) {
    return { ok: false, issues: [`"field" must be one of: ${fields.map((f) => f.key).join(', ')}`] }
  }
  const value = valueOfField(field, fieldOf(answer, 'value'))
  if (value === undefined) return { ok: false, issues: [fieldSlotIssue(field)] }
  if (family === 'device-becomes') {
    return withTrigger(state, {
      kind: 'device-becomes',
      deviceId,
      cap: field.cap,
      fieldPath: field.path,
      becomes: value,
    })
  }
  const operator = stringIn(fieldOf(answer, 'operator'), COMPARATORS)
  if (operator === undefined) {
    return { ok: false, issues: [`"operator" must be one of: ${COMPARATORS.join(', ')}`] }
  }
  return withTrigger(state, {
    kind: 'device-is',
    deviceId,
    cap: field.cap,
    fieldPath: field.path,
    operator,
    value,
  })
}

function eventCategories(state: AutomationState): readonly string[] {
  const device = deviceOfState(state, state.triggerDeviceId)
  return device === undefined
    ? []
    : [...new Set(capsOfDevices([device]).flatMap((c) => c.categories))].toSorted()
}

function detectionZones(state: AutomationState): readonly string[] {
  return deviceOfState(state, state.triggerDeviceId)?.zones ?? []
}

function eventPrompt(state: AutomationState): StagePrompt {
  const categories = eventCategories(state)
  return {
    system: stageSystem(SUBJECT, 'Pick the event that starts the automation.'),
    user: [`Request: ${state.description}`, `Events: ${categories.join(', ')}`].join('\n'),
    schema: obj({ category: enumOf(categories) }, ['category']),
    offered: categories.join(' '),
  }
}

function detectionPrompt(state: AutomationState): StagePrompt {
  const zones = detectionZones(state)
  return {
    system: stageSystem(
      SUBJECT,
      'Pick what the camera must detect, and the zones when the request names any.',
    ),
    user: [
      `Request: ${state.description}`,
      `Subjects: ${DETECTION_MACROS.join(', ')}`,
      `Zones: ${zones.length === 0 ? 'none' : zones.join(', ')}`,
    ].join('\n'),
    schema: obj(
      {
        macros: arr(enumOf(DETECTION_MACROS)),
        zones: { type: 'array', items: zones.length === 0 ? str() : enumOf(zones) },
      },
      ['macros'],
    ),
    offered: `${DETECTION_MACROS.join(' ')} | zones ${zones.join(' ')}`,
  }
}

function detectionAccept(state: AutomationState, answer: unknown): StageAccept<AutomationState> {
  const rawMacros = fieldOf(answer, 'macros')
  const macros = Array.isArray(rawMacros)
    ? rawMacros.flatMap((m) => stringIn(m, DETECTION_MACROS) ?? [])
    : []
  if (macros.length === 0 || macros.length !== (Array.isArray(rawMacros) ? rawMacros.length : -1)) {
    return { ok: false, issues: [`"macros" must be a list of: ${DETECTION_MACROS.join(', ')}`] }
  }
  const allowedZones = detectionZones(state)
  const rawZones = fieldOf(answer, 'zones')
  const zones = Array.isArray(rawZones)
    ? rawZones.flatMap((z) => stringIn(z, allowedZones) ?? [])
    : []
  if (Array.isArray(rawZones) && zones.length !== rawZones.length) {
    return { ok: false, issues: [`"zones" must be chosen from: ${allowedZones.join(', ')}`] }
  }
  const deviceId = state.triggerDeviceId
  if (deviceId === undefined) return { ok: false, issues: ['no camera was picked'] }
  return withTrigger(state, {
    kind: 'detection',
    subjects: macros.map((macro) => ({ macro })),
    deviceIds: [deviceId],
    ...(zones.length === 0 ? {} : { zones }),
  })
}

function schedulePrompt(state: AutomationState): StagePrompt {
  return {
    system: stageSystem(
      SUBJECT,
      'Pick when it runs: a clock time, or a sun event with an offset in minutes (negative = before).',
    ),
    user: `Request: ${state.description}`,
    schema: obj(
      {
        at: enumOf(SCHEDULE_AT),
        hh: int(0, 23),
        mm: int(0, 59),
        offsetMin: int(-720, 720),
        days: { type: 'array', items: enumOf(WEEKDAYS) },
      },
      ['at'],
    ),
    offered: `at ${SCHEDULE_AT.join('|')} hh 0-23 mm 0-59 offsetMin days`,
  }
}

function scheduleAccept(state: AutomationState, answer: unknown): StageAccept<AutomationState> {
  const at = stringIn(fieldOf(answer, 'at'), SCHEDULE_AT)
  if (at === undefined)
    return { ok: false, issues: [`"at" must be one of: ${SCHEDULE_AT.join(', ')}`] }
  const rawDays = fieldOf(answer, 'days')
  const days = Array.isArray(rawDays) ? rawDays.flatMap((d) => stringIn(d, WEEKDAYS) ?? []) : []
  const dayPart = days.length === 0 || days.length === WEEKDAYS.length ? {} : { days }
  if (at === 'clock') {
    const hh = intIn(fieldOf(answer, 'hh'), 0, 23)
    const mm = intIn(fieldOf(answer, 'mm'), 0, 59) ?? 0
    if (hh === undefined) return { ok: false, issues: ['"hh" must be a whole hour 0-23'] }
    return withTrigger(state, { kind: 'schedule', at: { kind: 'clock', hh, mm }, ...dayPart })
  }
  const offsetMin = intIn(fieldOf(answer, 'offsetMin'), -720, 720) ?? 0
  return withTrigger(state, {
    kind: 'schedule',
    at: { kind: 'sun', event: at, offsetMin },
    ...dayPart,
  })
}

function intervalPrompt(state: AutomationState): StagePrompt {
  return {
    system: stageSystem(SUBJECT, 'Pick how often it runs, in minutes.'),
    user: `Request: ${state.description}`,
    schema: obj({ minutes: int(1, 1440) }, ['minutes']),
    offered: 'minutes 1-1440',
  }
}

function promptOf(state: AutomationState): StagePrompt {
  switch (state.family) {
    case 'device-becomes':
    case 'device-is':
      return fieldPrompt(state, state.family)
    case 'device-event':
      return eventPrompt(state)
    case 'detection':
      return detectionPrompt(state)
    case 'schedule':
      return schedulePrompt(state)
    default:
      return intervalPrompt(state)
  }
}

function acceptOf(answer: unknown, state: AutomationState): StageAccept<AutomationState> {
  switch (state.family) {
    case 'device-becomes':
    case 'device-is':
      return fieldAccept(state, answer, state.family)
    case 'device-event': {
      const category = stringIn(fieldOf(answer, 'category'), eventCategories(state))
      const deviceId = state.triggerDeviceId
      if (category === undefined || deviceId === undefined) {
        return {
          ok: false,
          issues: [`"category" must be one of: ${eventCategories(state).join(', ')}`],
        }
      }
      return withTrigger(state, { kind: 'device-event', category, deviceId })
    }
    case 'detection':
      return detectionAccept(state, answer)
    case 'schedule':
      return scheduleAccept(state, answer)
    default: {
      const minutes = intIn(fieldOf(answer, 'minutes'), 1, 1440)
      return minutes === undefined
        ? { ok: false, issues: ['"minutes" must be a whole number 1-1440'] }
        : withTrigger(state, { kind: 'interval', minutes })
    }
  }
}

/** The ids the grounding stage may pick for the trigger, given the family. */
export function triggerCandidates(state: AutomationState): readonly number[] {
  const candidates = state.shortlist.filter((d) => {
    switch (state.family) {
      case 'detection':
        return d.type === 'camera'
      case 'device-event':
        return capsOfDevices([d]).some((c) => c.categories.length > 0)
      case 'device-becomes':
      case 'device-is':
        return capsOfDevices([d]).some((c) => c.fields.length > 0)
      default:
        return false
    }
  })
  return candidates.map((d) => d.id)
}

export function triggerStage(): StageDef<AutomationState> {
  return {
    id: 'trigger',
    applies: (state) => state.family !== 'manual',
    prompt: promptOf,
    accept: acceptOf,
  }
}
