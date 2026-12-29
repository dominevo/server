/**
 * The automation stages (#375, #747): intent, devices, trigger, condition,
 * actions. Each stage answers ONE question from a list the code built; the
 * `when` tree and the steps are assembled in code and judged by `validateDraft`.
 */
import { ON_FOR_MAX_SECONDS, onForActionOf } from '../../on-for.js'
import { isRecord } from '../draft-json.js'
import { arr, enumOf, int, lit, obj, OPERATORS, WEEKDAYS, anyOf } from '../draft-schemas.js'
import type { DraftSite, JsonSchema, SliceAction, SliceDevice } from '../draft-types.js'
import { validateDraft } from '../validate-draft.js'
import {
  CONDITION_FAMILIES,
  deviceOfState,
  TRIGGER_FAMILIES,
  type AutomationState,
  type ConditionFamily,
  type JsonObject,
  type TriggerFamily,
} from './automation-state.js'
import {
  fieldSlotIssue,
  triggerCandidates,
  triggerStage,
  valueOfField,
} from './automation-trigger-stage.js'
import {
  runStagedDraft,
  type StageAccept,
  type StageDef,
  type StageGenerate,
  type StagedPlan,
  type StagedResult,
  type StagePrompt,
} from './stage-runner.js'
import {
  capsOfDevices,
  describeField,
  deviceLine,
  enumOrNull,
  fieldOf,
  fieldOptionsOf,
  idsIn,
  intIn,
  listOrNone,
  numberIn,
  shortlistDevices,
  stageSystem,
  stringIn,
} from './slot-kit.js'

const SUBJECT = 'a home-automation draft'
const MAX_STEPS = 6
const COMPARATORS = OPERATORS.filter((o) => o !== 'contains' && o !== 'in')
const WINDOW_PRESETS = ['day', 'night'] as const
const NO_DEVICE_FAMILIES: readonly TriggerFamily[] = ['schedule', 'interval', 'manual']

function needsTriggerDevice(family: TriggerFamily | undefined): boolean {
  return family !== undefined && !NO_DEVICE_FAMILIES.includes(family)
}

// ── intent ──────────────────────────────────────────────────────────────────

const TRIGGER_HELP: Readonly<Record<TriggerFamily, string>> = {
  'device-becomes': 'a device state changes to a value (door opens, motion starts)',
  'device-event': 'a device raises an event (doorbell pressed, button clicked)',
  'device-is': 'a device value passes a threshold (humidity above 70)',
  detection: 'a camera detects a person, animal, vehicle or package',
  schedule: 'a clock time or a sun event (22:30, sunset)',
  interval: 'every N minutes',
  manual: 'the operator starts it by hand',
}

const CONDITION_HELP: Readonly<Record<ConditionFamily, string>> = {
  none: 'no extra condition',
  'time-window': 'only during a time of day (night, between 08:00 and 20:00, weekdays)',
  'device-state': 'only while another device is in a state (or is NOT)',
}

function intentPrompt(state: AutomationState): StagePrompt {
  return {
    system: stageSystem(
      SUBJECT,
      'Say what STARTS the automation and whether it has an extra condition.',
    ),
    user: [
      `Request: ${state.description}`,
      'triggerFamily:',
      ...TRIGGER_FAMILIES.map((f) => `- ${f}: ${TRIGGER_HELP[f]}`),
      'conditionFamily:',
      ...CONDITION_FAMILIES.map((f) => `- ${f}: ${CONDITION_HELP[f]}`),
    ].join('\n'),
    schema: obj(
      { triggerFamily: enumOf(TRIGGER_FAMILIES), conditionFamily: enumOf(CONDITION_FAMILIES) },
      ['triggerFamily', 'conditionFamily'],
    ),
    offered: `${TRIGGER_FAMILIES.join(' ')} | ${CONDITION_FAMILIES.join(' ')}`,
  }
}

function intentAccept(answer: unknown, state: AutomationState): StageAccept<AutomationState> {
  const family = stringIn(fieldOf(answer, 'triggerFamily'), TRIGGER_FAMILIES)
  const conditionFamily = stringIn(fieldOf(answer, 'conditionFamily'), CONDITION_FAMILIES)
  if (family === undefined) {
    return { ok: false, issues: [`"triggerFamily" must be one of: ${TRIGGER_FAMILIES.join(', ')}`] }
  }
  if (conditionFamily === undefined) {
    return {
      ok: false,
      issues: [`"conditionFamily" must be one of: ${CONDITION_FAMILIES.join(', ')}`],
    }
  }
  if (needsTriggerDevice(family) && triggerCandidates({ ...state, family }).length === 0) {
    return {
      ok: false,
      issues: [`no device on this site can start an automation of kind "${family}"`],
    }
  }
  return { ok: true, state: { ...state, family, conditionFamily } }
}

const intentStage: StageDef<AutomationState> = {
  id: 'intent',
  prompt: intentPrompt,
  accept: intentAccept,
}

// ── devices (grounding) ─────────────────────────────────────────────────────

function conditionCandidates(state: AutomationState): readonly number[] {
  return state.shortlist
    .filter((d) => capsOfDevices([d]).some((c) => c.fields.length > 0))
    .map((d) => d.id)
}

function targetDomains(state: AutomationState): readonly string[] {
  return [...new Set(state.shortlist.map((d) => d.type))].toSorted()
}

function devicesPrompt(state: AutomationState): StagePrompt {
  const triggerIds = needsTriggerDevice(state.family) ? triggerCandidates(state) : []
  const conditionIds = state.conditionFamily === 'device-state' ? conditionCandidates(state) : []
  const all = state.shortlist.map((d) => d.id)
  const properties: Record<string, JsonSchema> = {
    targetDeviceIds: { type: 'array', items: enumOf(all) },
    targetDomain: enumOrNull(targetDomains(state)),
  }
  const required = ['targetDeviceIds']
  if (triggerIds.length > 0) {
    properties['triggerDeviceId'] = enumOf(triggerIds)
    required.push('triggerDeviceId')
  }
  if (conditionIds.length > 0) {
    properties['conditionDeviceId'] = enumOf(conditionIds)
    required.push('conditionDeviceId')
  }
  return {
    system: stageSystem(
      SUBJECT,
      'Pick the devices by id. targetDeviceIds are the devices the automation COMMANDS; use targetDomain (a device type) instead when the request means every device of that type.',
    ),
    user: [
      `Request: ${state.description}`,
      'Devices:',
      ...state.shortlist.map(deviceLine),
      ...(triggerIds.length > 0 ? [`triggerDeviceId: one of ${triggerIds.join(', ')}`] : []),
      ...(conditionIds.length > 0 ? [`conditionDeviceId: one of ${conditionIds.join(', ')}`] : []),
      `targetDomain: one of ${listOrNone(targetDomains(state))} or null`,
    ].join('\n'),
    schema: obj(properties, required),
    offered: `devices ${all.join(' ')}`,
  }
}

function devicesAccept(answer: unknown, state: AutomationState): StageAccept<AutomationState> {
  const all = state.shortlist.map((d) => d.id)
  const issues: string[] = []
  const targets = idsIn(fieldOf(answer, 'targetDeviceIds') ?? [], all)
  if (targets === undefined)
    issues.push(`"targetDeviceIds" must be a list of ids from: ${all.join(', ')}`)
  const domain = stringIn(fieldOf(answer, 'targetDomain'), targetDomains(state))
  if (targets !== undefined && targets.length === 0 && domain === undefined) {
    issues.push('give at least one targetDeviceIds entry, or a targetDomain')
  }
  const triggerOptions = needsTriggerDevice(state.family) ? triggerCandidates(state) : []
  const triggerRaw = fieldOf(answer, 'triggerDeviceId')
  const triggerDeviceId = triggerOptions.find((id) => id === triggerRaw)
  if (triggerOptions.length > 0 && triggerDeviceId === undefined) {
    issues.push(`"triggerDeviceId" must be one of: ${triggerOptions.join(', ')}`)
  }
  const conditionOptions =
    state.conditionFamily === 'device-state' ? conditionCandidates(state) : []
  const conditionRaw = fieldOf(answer, 'conditionDeviceId')
  const conditionDeviceId = conditionOptions.find((id) => id === conditionRaw)
  if (conditionOptions.length > 0 && conditionDeviceId === undefined) {
    issues.push(`"conditionDeviceId" must be one of: ${conditionOptions.join(', ')}`)
  }
  if (issues.length > 0 || targets === undefined) return { ok: false, issues }
  return {
    ok: true,
    state: {
      ...state,
      targetDeviceIds: targets,
      ...(domain === undefined ? {} : { targetDomain: domain }),
      ...(triggerDeviceId === undefined ? {} : { triggerDeviceId }),
      ...(conditionDeviceId === undefined ? {} : { conditionDeviceId }),
    },
  }
}

const devicesStage: StageDef<AutomationState> = {
  id: 'devices',
  prompt: devicesPrompt,
  accept: devicesAccept,
}

// ── condition ───────────────────────────────────────────────────────────────

function conditionFields(state: AutomationState) {
  const device = deviceOfState(state, state.conditionDeviceId)
  return device === undefined ? [] : fieldOptionsOf(capsOfDevices([device]))
}

function conditionPrompt(state: AutomationState): StagePrompt {
  if (state.conditionFamily === 'time-window') {
    return {
      system: stageSystem(
        SUBJECT,
        'Pick the time of day the automation may run: a preset, OR a clock range (from/to), plus weekdays when named.',
      ),
      user: `Request: ${state.description}`,
      schema: obj(
        {
          preset: enumOrNull(WINDOW_PRESETS),
          fromHh: int(0, 23),
          fromMm: int(0, 59),
          toHh: int(0, 23),
          toMm: int(0, 59),
          days: { type: 'array', items: enumOf(WEEKDAYS) },
        },
        ['preset'],
      ),
      offered: `preset ${WINDOW_PRESETS.join('|')} or clock range`,
    }
  }
  const fields = conditionFields(state)
  return {
    system: stageSystem(
      SUBJECT,
      'Pick the device field to check, how to compare it, the value, and negate=true when the request says the state must NOT hold.',
    ),
    user: [
      `Request: ${state.description}`,
      'Fields:',
      ...fields.map((f) => `- ${describeField(f)}`),
    ].join('\n'),
    schema: obj(
      {
        field: enumOf(fields.map((f) => f.key)),
        operator: enumOf(COMPARATORS),
        value: { type: ['string', 'number', 'boolean'] },
        negate: { type: 'boolean' },
      },
      ['field', 'operator', 'value'],
    ),
    offered: fields.map((f) => f.key).join(' '),
  }
}

function windowAccept(answer: unknown, state: AutomationState): StageAccept<AutomationState> {
  const rawDays = fieldOf(answer, 'days')
  const days = Array.isArray(rawDays) ? rawDays.flatMap((d) => stringIn(d, WEEKDAYS) ?? []) : []
  const dayPart = days.length === 0 || days.length === WEEKDAYS.length ? {} : { days }
  const preset = stringIn(fieldOf(answer, 'preset'), WINDOW_PRESETS)
  if (preset !== undefined) {
    return { ok: true, state: { ...state, condition: { kind: 'time-is', preset, ...dayPart } } }
  }
  const fromHh = intIn(fieldOf(answer, 'fromHh'), 0, 23)
  const toHh = intIn(fieldOf(answer, 'toHh'), 0, 23)
  if (fromHh === undefined || toHh === undefined) {
    if (days.length > 0) {
      return { ok: true, state: { ...state, condition: { kind: 'time-is', ...dayPart } } }
    }
    return {
      ok: false,
      issues: ['give a "preset" (day|night) or a clock range with fromHh and toHh'],
    }
  }
  const from = { kind: 'clock', hh: fromHh, mm: intIn(fieldOf(answer, 'fromMm'), 0, 59) ?? 0 }
  const to = { kind: 'clock', hh: toHh, mm: intIn(fieldOf(answer, 'toMm'), 0, 59) ?? 0 }
  return {
    ok: true,
    state: { ...state, condition: { kind: 'time-is', between: { from, to }, ...dayPart } },
  }
}

function deviceStateAccept(answer: unknown, state: AutomationState): StageAccept<AutomationState> {
  const fields = conditionFields(state)
  const field = fields.find((f) => f.key === fieldOf(answer, 'field'))
  const deviceId = state.conditionDeviceId
  if (field === undefined || deviceId === undefined) {
    return { ok: false, issues: [`"field" must be one of: ${fields.map((f) => f.key).join(', ')}`] }
  }
  const operator = stringIn(fieldOf(answer, 'operator'), COMPARATORS)
  if (operator === undefined) {
    return { ok: false, issues: [`"operator" must be one of: ${COMPARATORS.join(', ')}`] }
  }
  const value = valueOfField(field, fieldOf(answer, 'value'))
  if (value === undefined) return { ok: false, issues: [fieldSlotIssue(field)] }
  const leaf: JsonObject = {
    kind: 'device-is',
    deviceId,
    cap: field.cap,
    fieldPath: field.path,
    operator,
    value,
  }
  const condition: JsonObject =
    fieldOf(answer, 'negate') === true ? { kind: 'not', child: leaf } : leaf
  return { ok: true, state: { ...state, condition } }
}

const conditionStage: StageDef<AutomationState> = {
  id: 'condition',
  applies: (state) => state.conditionFamily !== undefined && state.conditionFamily !== 'none',
  prompt: conditionPrompt,
  accept: (answer, state) =>
    state.conditionFamily === 'time-window'
      ? windowAccept(answer, state)
      : deviceStateAccept(answer, state),
}

// ── actions ─────────────────────────────────────────────────────────────────

function actionDevices(state: AutomationState): readonly SliceDevice[] {
  const ids = state.targetDeviceIds ?? []
  const named = state.shortlist.filter((d) => ids.includes(d.id))
  const domain =
    state.targetDomain === undefined
      ? []
      : state.shortlist.filter((d) => d.type === state.targetDomain)
  return [...named, ...domain.filter((d) => !ids.includes(d.id))]
}

function actionsOf(devices: readonly SliceDevice[]): readonly SliceAction[] {
  return capsOfDevices(devices).flatMap((c) => c.actions)
}

function describeAction(a: SliceAction): string {
  const open = a.openArgs.map((o) => {
    const range = o.min === undefined ? '' : ` ${o.min}-${o.max ?? ''}`
    const values = o.values === undefined ? '' : ` ${o.values.join('|')}`
    return `${o.key}${range}${values}${o.optional ? '?' : ''}`
  })
  return `${a.id} (${a.phrase})${open.length === 0 ? '' : ` args: ${open.join('; ')}`}`
}

function actionsPrompt(state: AutomationState): StagePrompt {
  const devices = actionDevices(state)
  const actions = actionsOf(devices)
  const ids = devices.map((d) => d.id)
  const step = anyOf([
    obj(
      {
        kind: lit('command'),
        actionId: enumOf(actions.map((a) => a.id)),
        deviceIds: { type: 'array', items: enumOf(ids) },
        args: { type: 'object' },
        offAfterSeconds: int(1, ON_FOR_MAX_SECONDS),
      },
      ['kind', 'actionId'],
    ),
    obj({ kind: lit('wait'), seconds: int(1, 300) }, ['kind', 'seconds']),
  ])
  return {
    system: stageSystem(
      SUBJECT,
      'List the steps in order. A command names an actionId, the deviceIds it applies to (omit for all the picked devices) and its args. To turn something on only for a while, put offAfterSeconds on its turn-on command: never a wait and a turn-off. Add a wait step only when the request asks for a delay; otherwise start with the command.',
    ),
    user: [
      `Request: ${state.description}`,
      'Devices:',
      ...devices.map(deviceLine),
      'Actions:',
      ...actions.map((a) => `- ${describeAction(a)}`),
    ].join('\n'),
    schema: obj({ steps: { ...arr(step), maxItems: MAX_STEPS } }, ['steps']),
    offered: actions.map((a) => a.id).join(' '),
    maxTokens: 480,
  }
}

function argsOf(
  action: SliceAction,
  raw: unknown,
  at: string,
): { args: JsonObject; issues: string[] } {
  const given = isRecord(raw) ? raw : {}
  const args: Record<string, unknown> = {}
  const issues: string[] = []
  for (const open of action.openArgs) {
    const value = given[open.key]
    if (value === undefined || value === null) {
      if (!open.optional) issues.push(`${at}: ${action.id} needs "${open.key}"`)
      continue
    }
    if (open.kind === 'number') {
      const n = numberIn(value, open.min ?? -Infinity, open.max ?? Infinity)
      if (n === undefined)
        issues.push(`${at}.args.${open.key}: must be a number ${open.min ?? ''}-${open.max ?? ''}`)
      else args[open.key] = n
    } else if (open.kind === 'enum') {
      const allowed = open.values ?? []
      const v = allowed.find((a) => a === value)
      if (v === undefined)
        issues.push(`${at}.args.${open.key}: must be one of ${allowed.join(', ')}`)
      else args[open.key] = v
    } else if (open.kind === 'boolean') {
      if (typeof value === 'boolean') args[open.key] = value
      else issues.push(`${at}.args.${open.key}: must be true or false`)
    } else {
      args[open.key] = value
    }
  }
  return { args, issues }
}

function stepOf(raw: unknown, index: number, state: AutomationState): StageAccept<JsonObject> {
  const at = `step ${index}`
  const devices = actionDevices(state)
  const kind = stringIn(fieldOf(raw, 'kind'), ['command', 'wait'] as const)
  if (kind === 'wait') {
    const seconds = intIn(fieldOf(raw, 'seconds'), 1, 300)
    return seconds === undefined
      ? { ok: false, issues: [`${at}: "seconds" must be a whole number 1-300`] }
      : { ok: true, state: { kind: 'wait', seconds } }
  }
  const action = actionsOf(devices).find((a) => a.id === fieldOf(raw, 'actionId'))
  if (kind === undefined || action === undefined) {
    return {
      ok: false,
      issues: [
        `${at}: "actionId" must be one of: ${actionsOf(devices)
          .map((a) => a.id)
          .join(', ')}`,
      ],
    }
  }
  const { args, issues: argIssues } = argsOf(action, fieldOf(raw, 'args'), at)
  const off = offAfterOf(action, fieldOf(raw, 'offAfterSeconds'), at)
  const issues = [...argIssues, ...off.issues]
  const picked = idsIn(
    fieldOf(raw, 'deviceIds') ?? [],
    devices.map((d) => d.id),
  )
  if (picked === undefined) {
    return {
      ok: false,
      issues: [`${at}: "deviceIds" must come from: ${devices.map((d) => d.id).join(', ')}`],
    }
  }
  const capable = (picked.length === 0 ? devices.map((d) => d.id) : picked).filter((id) =>
    deviceOfState(state, id)?.caps.includes(action.cap),
  )
  if (capable.length === 0)
    return { ok: false, issues: [...issues, `${at}: no picked device can do ${action.id}`] }
  if (issues.length > 0) return { ok: false, issues }
  const domainOnly = (state.targetDeviceIds ?? []).length === 0 && picked.length === 0
  const target: JsonObject =
    domainOnly && state.targetDomain !== undefined
      ? { kind: 'domain', deviceType: state.targetDomain }
      : { kind: 'devices', ids: capable }
  return {
    ok: true,
    state: {
      kind: 'command',
      actionId: action.id,
      target,
      ...(Object.keys(args).length === 0 ? {} : { args }),
      ...(off.seconds === null ? {} : { onFor: { seconds: off.seconds } }),
    },
  }
}

/** "Turn it on for N": the "turn off" option of a turn-on action, and of no other. */
function offAfterOf(
  action: SliceAction,
  raw: unknown,
  at: string,
): { readonly seconds: number | null; readonly issues: readonly string[] } {
  if (raw === undefined || raw === null) return { seconds: null, issues: [] }
  const seconds = intIn(raw, 1, ON_FOR_MAX_SECONDS)
  if (seconds === undefined) {
    return {
      seconds: null,
      issues: [`${at}: "offAfterSeconds" must be a whole number 1-${ON_FOR_MAX_SECONDS}`],
    }
  }
  return onForActionOf(action.id) === null
    ? { seconds: null, issues: [`${at}: ${action.id} is not a turn-on, drop "offAfterSeconds"`] }
    : { seconds, issues: [] }
}

function actionsAccept(answer: unknown, state: AutomationState): StageAccept<AutomationState> {
  const raw = fieldOf(answer, 'steps')
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, issues: ['"steps" must be a non-empty list'] }
  }
  const steps: JsonObject[] = []
  const issues: string[] = []
  raw.slice(0, MAX_STEPS).forEach((item: unknown, index) => {
    const built = stepOf(item, index, state)
    if (built.ok) steps.push(built.state)
    else issues.push(...built.issues)
  })
  return issues.length > 0
    ? { ok: false, issues }
    : { ok: true, state: { ...state, actions: steps } }
}

const actionsStage: StageDef<AutomationState> = {
  id: 'actions',
  prompt: actionsPrompt,
  accept: actionsAccept,
}

// ── plan ────────────────────────────────────────────────────────────────────

function manualTrigger(state: AutomationState): AutomationState {
  return state.family === 'manual' ? { ...state, trigger: { kind: 'manual' } } : state
}

export function assembleAutomation(state: AutomationState): JsonObject {
  const trigger = manualTrigger(state).trigger ?? { kind: 'manual' }
  const when: JsonObject =
    state.condition === undefined ? trigger : { kind: 'all', children: [trigger, state.condition] }
  return { when, actions: state.actions ?? [] }
}

/** Which stage a validator issue belongs to; `undefined` when it names none. */
export function blameAutomation(issue: string, state: AutomationState): string | undefined {
  if (issue.startsWith('actions')) return 'actions'
  if (/^when\.1(\.|:|$)/.test(issue) && state.condition !== undefined) return 'condition'
  if (state.family === 'manual') return undefined
  return issue.startsWith('when') ? 'trigger' : undefined
}

export function automationPlan(site: DraftSite, description: string): StagedPlan<AutomationState> {
  const initial: AutomationState = {
    site,
    description,
    shortlist: shortlistDevices(site, description),
  }
  return {
    initial,
    stages: [intentStage, devicesStage, triggerStage(), conditionStage, actionsStage],
    assemble: assembleAutomation,
    validate: (entity) => validateDraft('automation', entity, site),
    blame: blameAutomation,
  }
}

export interface RunAutomationDraftInput {
  readonly site: DraftSite
  readonly description: string
  readonly generate: StageGenerate
}

export function runAutomationDraft(input: RunAutomationDraftInput): Promise<StagedResult> {
  return runStagedDraft(automationPlan(input.site, input.description), input.generate)
}
