/**
 * The notification-rule stages (#375, #747): delivery, devices, subjects
 * (classes and zones, or system-event kinds), targets, schedule. Same pipeline
 * as the automation draft; the rule is assembled in code and judged by the
 * real `NcRuleInputSchema` plus the site checks (a device, a target, a zone
 * must exist).
 */
import {
  NC_LEGACY_SYSTEM_EVENT_KINDS,
  NcRuleInputSchema,
  NcSystemEventKindSchema,
} from '../../../capabilities/notification-rules.cap.js'
import { NC_TAXONOMY } from '../../../catalogs/nc-taxonomy.js'
import { arr, enumOf, int, obj } from '../draft-schemas.js'
import type { DraftSite, DraftValidation, SliceDevice } from '../draft-types.js'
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
  deviceLine,
  fieldOf,
  idsIn,
  intIn,
  listOrNone,
  shortlistDevices,
  stageSystem,
  stringIn,
} from './slot-kit.js'
import type { JsonObject } from './automation-state.js'

const SUBJECT = 'a notification rule'
const NAME_MAX = 80
/** The delivery modes the drafter offers; the rest need an editor. */
export const NC_DRAFT_DELIVERIES = ['immediate', 'track-end', 'system-event'] as const
type NcDraftDelivery = (typeof NC_DRAFT_DELIVERIES)[number]
/** The kinds the intake still produces: a legacy kind matches nothing, so a rule on it can never fire. */
const SYSTEM_EVENT_KINDS: readonly string[] = NcSystemEventKindSchema.options.filter(
  (kind) => !NC_LEGACY_SYSTEM_EVENT_KINDS.includes(kind),
)
const CLASS_KINDS: readonly string[] = NC_TAXONOMY.videoClasses.map((c) => c.kind)

export interface NcTargetChoice {
  readonly id: string
  readonly name: string
}

/** What a rule draft is written against: the devices (cameras carry zones) and the delivery targets. */
export interface NcRuleSite {
  readonly site: DraftSite
  readonly targets: readonly NcTargetChoice[]
  /** Zone NAME -> the id the rule condition stores; a name with no entry is stored as is. */
  readonly zoneIds?: Readonly<Record<string, string>>
}

interface NcRuleState {
  readonly input: NcRuleSite
  readonly description: string
  readonly shortlist: readonly SliceDevice[]
  readonly delivery?: NcDraftDelivery
  readonly name?: string
  readonly priority?: number
  readonly deviceIds?: readonly number[]
  readonly classes?: readonly string[]
  readonly zones?: readonly string[]
  readonly kinds?: readonly string[]
  readonly targetIds?: readonly string[]
  readonly schedule?: JsonObject
}

function usesVideo(state: NcRuleState): boolean {
  return state.delivery === 'immediate' || state.delivery === 'track-end'
}

/** Devices a rule may name: cameras for a video rule, every device for a system event. */
function deviceChoices(state: NcRuleState): readonly SliceDevice[] {
  return usesVideo(state) ? state.shortlist.filter((d) => d.type === 'camera') : state.shortlist
}

function pickedDevices(state: NcRuleState): readonly SliceDevice[] {
  const ids = state.deviceIds ?? []
  return state.shortlist.filter((d) => ids.includes(d.id))
}

/** Zones of the cameras the rule names; with no camera named, every shortlisted camera's. */
function zoneChoices(state: NcRuleState): readonly string[] {
  const pool = pickedDevices(state).length > 0 ? pickedDevices(state) : deviceChoices(state)
  return [...new Set(pool.flatMap((d) => d.zones))].toSorted()
}

const deliveryStage: StageDef<NcRuleState> = {
  id: 'delivery',
  prompt: (state): StagePrompt => ({
    system: stageSystem(SUBJECT, 'Say WHEN the rule notifies, name it, and give its priority.'),
    user: [
      `Request: ${state.description}`,
      'delivery:',
      '- immediate: as soon as a camera detects something',
      '- track-end: once, when a detected subject has left',
      '- system-event: a device or system fact (offline, battery low, update available)',
      'priority: 1 (lowest) to 5 (highest), 3 when not said',
    ].join('\n'),
    schema: obj(
      {
        delivery: enumOf(NC_DRAFT_DELIVERIES),
        name: { type: 'string', minLength: 1, maxLength: NAME_MAX },
        priority: int(1, 5),
      },
      ['delivery', 'name'],
    ),
    offered: NC_DRAFT_DELIVERIES.join(' '),
  }),
  accept: (answer, state): StageAccept<NcRuleState> => {
    const delivery = stringIn(fieldOf(answer, 'delivery'), NC_DRAFT_DELIVERIES)
    const rawName = fieldOf(answer, 'name')
    const name = typeof rawName === 'string' ? rawName.trim().slice(0, NAME_MAX) : ''
    if (delivery === undefined) {
      return { ok: false, issues: [`"delivery" must be one of: ${NC_DRAFT_DELIVERIES.join(', ')}`] }
    }
    if (name === '') return { ok: false, issues: ['"name" must be a short non-empty title'] }
    const priority = intIn(fieldOf(answer, 'priority'), 1, 5) ?? 3
    return { ok: true, state: { ...state, delivery, name, priority } }
  },
}

const devicesStage: StageDef<NcRuleState> = {
  id: 'devices',
  prompt: (state): StagePrompt => {
    const choices = deviceChoices(state)
    return {
      system: stageSystem(
        SUBJECT,
        'Put in deviceIds the id of every device the request names (by its name, kind or room, e.g. "veranda camera" is the camera in the Veranda room). Leave it empty only when the request names no device and no place.',
      ),
      user: [
        `Request: ${state.description}`,
        'Devices:',
        ...choices.map(deviceLine),
        `deviceIds: ids from ${choices.map((d) => d.id).join(', ')}, as a list`,
      ].join('\n'),
      schema: obj({ deviceIds: { type: 'array', items: enumOf(choices.map((d) => d.id)) } }, [
        'deviceIds',
      ]),
      offered: choices.map((d) => d.id).join(' '),
    }
  },
  accept: (answer, state) => {
    const allowed = deviceChoices(state).map((d) => d.id)
    const ids = idsIn(fieldOf(answer, 'deviceIds') ?? [], allowed)
    return ids === undefined
      ? { ok: false, issues: [`"deviceIds" must be a list of ids from: ${allowed.join(', ')}`] }
      : { ok: true, state: { ...state, deviceIds: ids } }
  },
}

const subjectsStage: StageDef<NcRuleState> = {
  id: 'subjects',
  prompt: (state): StagePrompt => {
    if (!usesVideo(state)) {
      return {
        system: stageSystem(SUBJECT, 'Pick the system events that trigger the rule.'),
        user: [`Request: ${state.description}`, `kinds: ${SYSTEM_EVENT_KINDS.join(', ')}`].join(
          '\n',
        ),
        schema: obj({ kinds: arr(enumOf(SYSTEM_EVENT_KINDS)) }, ['kinds']),
        offered: `${SYSTEM_EVENT_KINDS.length} system-event kinds`,
        maxTokens: 400,
      }
    }
    const zones = zoneChoices(state)
    return {
      system: stageSystem(
        SUBJECT,
        'Pick what the camera must detect, and the zones only when the request names any. Empty classes means anything.',
      ),
      user: [
        `Request: ${state.description}`,
        `classes: ${CLASS_KINDS.join(', ')}`,
        `zones: ${listOrNone(zones)}`,
      ].join('\n'),
      schema: obj(
        {
          classes: { type: 'array', items: enumOf(CLASS_KINDS) },
          zones: { type: 'array', items: enumOf(zones) },
        },
        ['classes'],
      ),
      offered: `${CLASS_KINDS.length} classes | zones ${zones.join(' ')}`,
      maxTokens: 400,
    }
  },
  accept: (answer, state) => {
    if (!usesVideo(state)) {
      const raw = fieldOf(answer, 'kinds')
      const kinds = Array.isArray(raw)
        ? raw.flatMap((k) => stringIn(k, SYSTEM_EVENT_KINDS) ?? [])
        : []
      return kinds.length === 0 || kinds.length !== (Array.isArray(raw) ? raw.length : -1)
        ? {
            ok: false,
            issues: ['"kinds" must be a non-empty list of the system-event kinds offered'],
          }
        : { ok: true, state: { ...state, kinds } }
    }
    const rawClasses = fieldOf(answer, 'classes') ?? []
    const classes = Array.isArray(rawClasses)
      ? rawClasses.flatMap((c) => stringIn(c, CLASS_KINDS) ?? [])
      : undefined
    if (
      classes === undefined ||
      classes.length !== (Array.isArray(rawClasses) ? rawClasses.length : -1)
    ) {
      return { ok: false, issues: ['"classes" must be a list of the classes offered'] }
    }
    const allowed = zoneChoices(state)
    const rawZones = fieldOf(answer, 'zones') ?? []
    const zones = Array.isArray(rawZones)
      ? rawZones.flatMap((z) => stringIn(z, allowed) ?? [])
      : undefined
    if (zones === undefined || zones.length !== (Array.isArray(rawZones) ? rawZones.length : -1)) {
      return { ok: false, issues: [`"zones" must be chosen from: ${listOrNone(allowed)}`] }
    }
    return { ok: true, state: { ...state, classes, zones } }
  },
}

const targetsStage: StageDef<NcRuleState> = {
  id: 'targets',
  prompt: (state): StagePrompt => ({
    system: stageSystem(SUBJECT, 'Pick where the notification is delivered.'),
    user: [
      `Request: ${state.description}`,
      'Targets:',
      ...state.input.targets.map((t) => `- ${t.id}: ${t.name}`),
    ].join('\n'),
    schema: obj({ targetIds: arr(enumOf(state.input.targets.map((t) => t.id))) }, ['targetIds']),
    offered: state.input.targets.map((t) => t.id).join(' '),
  }),
  accept: (answer, state) => {
    const allowed = state.input.targets.map((t) => t.id)
    const raw = fieldOf(answer, 'targetIds')
    const ids = Array.isArray(raw) ? raw.flatMap((t) => stringIn(t, allowed) ?? []) : []
    return ids.length === 0 || ids.length !== (Array.isArray(raw) ? raw.length : -1)
      ? { ok: false, issues: [`"targetIds" must be a non-empty list from: ${allowed.join(', ')}`] }
      : { ok: true, state: { ...state, targetIds: ids } }
  },
}

const scheduleStage: StageDef<NcRuleState> = {
  id: 'schedule',
  prompt: (state): StagePrompt => ({
    system: stageSystem(
      SUBJECT,
      'Say whether the rule is only active in a weekly window. Days: 0 = Sunday ... 6 = Saturday. A window may cross midnight (start after end).',
    ),
    user: `Request: ${state.description}`,
    schema: obj(
      {
        windowed: { type: 'boolean' },
        days: { type: 'array', items: enumOf([0, 1, 2, 3, 4, 5, 6]) },
        startHh: int(0, 23),
        startMm: int(0, 59),
        endHh: int(0, 23),
        endMm: int(0, 59),
      },
      ['windowed'],
    ),
    offered: 'windowed days startHh endHh',
  }),
  accept: (answer, state) => {
    if (fieldOf(answer, 'windowed') !== true) return { ok: true, state }
    const rawDays = fieldOf(answer, 'days')
    const days = Array.isArray(rawDays) ? rawDays.flatMap((d) => intIn(d, 0, 6) ?? []) : []
    const startHh = intIn(fieldOf(answer, 'startHh'), 0, 23)
    const endHh = intIn(fieldOf(answer, 'endHh'), 0, 23)
    if (days.length === 0 || startHh === undefined || endHh === undefined) {
      return { ok: false, issues: ['a window needs "days" (0-6), "startHh" and "endHh"'] }
    }
    const startMinute = startHh * 60 + (intIn(fieldOf(answer, 'startMm'), 0, 59) ?? 0)
    const endMinute = endHh * 60 + (intIn(fieldOf(answer, 'endMm'), 0, 59) ?? 0)
    return {
      ok: true,
      state: {
        ...state,
        schedule: { windows: [{ days: [...new Set(days)], startMinute, endMinute }] },
      },
    }
  },
}

export function assembleNcRule(state: NcRuleState): JsonObject {
  const deviceIds = state.deviceIds ?? []
  const scope = deviceIds.length === 0 ? {} : { devices: deviceIds }
  // A system-event rule keeps its device scope inside `systemEvent`, never in `devices`.
  const conditions: JsonObject =
    state.kinds === undefined
      ? {
          ...scope,
          ...((state.classes ?? []).length === 0 ? {} : { classes: state.classes }),
          ...((state.zones ?? []).length === 0
            ? {}
            : { zones: { ids: state.zones?.map((z) => state.input.zoneIds?.[z] ?? z) } }),
        }
      : { systemEvent: { kinds: state.kinds, ...(deviceIds.length === 0 ? {} : { deviceIds }) } }
  return {
    name: state.name ?? '',
    enabled: true,
    delivery: state.delivery ?? 'immediate',
    conditions,
    ...(state.schedule === undefined ? {} : { schedule: state.schedule }),
    targets: (state.targetIds ?? []).map((targetId) => ({ targetId })),
    priority: state.priority ?? 3,
  }
}

function siteIssues(input: NcRuleSite, rule: NcRuleInputLike): readonly string[] {
  const known = new Set(input.site.devices.map((d) => d.id))
  const targets = new Set(input.targets.map((t) => t.id))
  const ids = [
    ...(rule.conditions.devices ?? []),
    ...(rule.conditions.systemEvent?.deviceIds ?? []),
  ]
  return [
    ...ids.filter((id) => !known.has(id)).map((id) => `conditions.devices: no device has id ${id}`),
    ...rule.targets
      .filter((t) => !targets.has(t.targetId))
      .map((t) => `targets: no target "${t.targetId}"`),
  ]
}

interface NcRuleInputLike {
  readonly conditions: {
    readonly devices?: readonly number[] | undefined
    readonly systemEvent?: { readonly deviceIds?: readonly number[] | undefined } | undefined
  }
  readonly targets: readonly { readonly targetId: string }[]
}

export function validateNcRuleDraft(input: NcRuleSite, json: unknown): DraftValidation {
  const parsed = NcRuleInputSchema.safeParse(json)
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    }
  }
  const issues = siteIssues(input, parsed.data)
  return issues.length > 0 ? { ok: false, issues } : { ok: true, draft: parsed.data }
}

/** Which stage an issue of the assembled rule belongs to. */
export function blameNcRule(issue: string): string | undefined {
  if (issue.startsWith('targets')) return 'targets'
  if (issue.startsWith('schedule')) return 'schedule'
  if (issue.startsWith('name') || issue.startsWith('priority') || issue.startsWith('delivery')) {
    return 'delivery'
  }
  if (issue.startsWith('conditions.devices')) return 'devices'
  if (issue.startsWith('conditions')) return 'subjects'
  return undefined
}

export function ncRulePlan(input: NcRuleSite, description: string): StagedPlan<NcRuleState> {
  return {
    initial: {
      input,
      description,
      shortlist: shortlistDevices(input.site, description, ['camera']),
    },
    stages: [deliveryStage, devicesStage, subjectsStage, targetsStage, scheduleStage],
    assemble: assembleNcRule,
    validate: (entity) => validateNcRuleDraft(input, entity),
    blame: (issue) => blameNcRule(issue),
  }
}

export interface RunNcRuleDraftInput {
  readonly input: NcRuleSite
  readonly description: string
  readonly generate: StageGenerate
}

export function runNcRuleDraft(args: RunNcRuleDraftInput): Promise<StagedResult> {
  return runStagedDraft(ncRulePlan(args.input, args.description), args.generate)
}
