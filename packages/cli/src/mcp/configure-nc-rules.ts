/**
 * `configure_notification_rule_questionnaire` and `configure_notification_rule_save`.
 *
 * Same stateless interview as the automation one, for a detection notification
 * rule: which cameras, which classes, which zones, quiet hours, who is told.
 * Choices (cameras, zones, targets) are read from the hub, so a question always
 * offers what exists. The save goes through `notificationRules.createRule` /
 * `updateRule`. An update sends the FULL `conditions` object: the store merges
 * `{ ...existing, ...patch }` one level deep, so a partial `conditions` would
 * silently drop every key the interview did not author (labels, exclusions,
 * scene gates…).
 */
import {
  MACRO_LABELS,
  NC_SYSTEM_EVENT_FAMILIES,
  NcRuleInputSchema,
  NcScheduleSchema,
  NcTargetOverridesSchema,
  StoredOpensOnSchema,
  SunEventSchema,
  describeSystemEventFamilyProblem,
  systemEventFamilyProblems,
  systemEventKindsOfFamily,
  systemEventClassOf,
  ncPackageDeliveryProblem,
  NC_MEDIA_IMAGE_DEFAULT,
  normalizeNcMediaPolicy,
  withStoredSystemEventForm,
  type NcSystemEventDelivery,
  type NcRuleInput,
  type NcSchedule,
  type NcSystemEventKind,
  type NcTargetOverrides,
  type NotificationOpensOn,
  type SunEvent,
  type TimeSpec,
} from '@dominevo/types'
import type { DryRunOutcome, GatedToolSpec, HubClient } from '@dominevo/develop'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { text } from './tool-result.js'
import {
  ConfirmTokenSchema,
  adminGated,
  readCameras,
  type AdminGatedResult,
} from './configure-common.js'
import { readTargets, readZones, type TargetRef, type ZoneRef } from './configure-hub-reads.js'
import type { McpContext, ToolTextResult } from './context.js'
import { readQuery, withHub, type NoSessionResult } from './ops-hub.js'
import { RuleListSchema } from './setup-wizard-reads.js'
import type {
  Choice,
  NeedAnswers,
  Problem,
  Question,
  Unavailable,
} from './configure-automations.js'

const TIME = /^(?:\d{1,2}:\d{2}|(?:sunrise|sunset|dawn|dusk)(?:[+-]\d{1,3})?)$/
const SUN_TIME = /^(sunrise|sunset|dawn|dusk)([+-]\d{1,3})?$/
const ALL_DAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6]

export const QuietHoursAnswerSchema = z.object({
  /** Notifications are muted from this time … */
  from: z.string().regex(TIME),
  /** … until this one (HH:MM, hub time zone). A window may cross midnight. */
  to: z.string().regex(TIME),
  /** Days the quiet window STARTS on (0 = Sunday); absent = every day. */
  days: z.array(z.number().int().min(0).max(6)).min(1).optional(),
})
export type QuietHoursAnswer = z.infer<typeof QuietHoursAnswerSchema>

export const NcRuleAnswersSchema = z.object({
  /** What the rule is about: a camera detection, or a system alert (a node offline, a disk full). */
  type: z.enum(['detection', 'system']).optional(),
  /** System rule only: the system event kinds to be told about. */
  systemEvents: z.array(z.string().min(1)).optional(),
  name: z.string().min(1).max(200).optional(),
  delivery: z.enum(['immediate', 'track-end', 'package-event']).optional(),
  /** Package rule only (delivery `package-event`): told when it is delivered, picked up, or both. */
  packagePhase: z.enum(['delivered', 'picked-up', 'both']).optional(),
  /** System rule only: also tell when the device or node is back ("yes"), or only when it fails ("no"). */
  recovery: z.enum(['yes', 'no']).optional(),
  /** Camera ids; `[]` means every camera. */
  cameras: z.array(z.number().int().nonnegative()).optional(),
  classes: z.array(z.string().min(1)).optional(),
  /** Zone ids or names; `[]` means anywhere in view. */
  zones: z.array(z.string().min(1)).optional(),
  minConfidence: z.number().min(0).max(1).optional(),
  /** `null` states "no quiet hours"; absent means not asked yet. */
  quietHours: QuietHoursAnswerSchema.nullable().optional(),
  /** Notify ONLY in this window (the opposite of quietHours; send one of the two). `null` = not used. */
  activeHours: QuietHoursAnswerSchema.nullable().optional(),
  /** Target ids or names. */
  targets: z.array(z.string().min(1)).optional(),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
})
export type NcRuleAnswers = z.infer<typeof NcRuleAnswersSchema>

export interface NcRuleReady {
  readonly status: 'ready'
  readonly summary: readonly string[]
  readonly rule: NcRuleInput
  readonly next: string
}

export type NcRuleInterview = NeedAnswers | Unavailable | NcRuleReady

export const SAVE_RULE_TOOL = 'configure_notification_rule_save'

const TYPE_CHOICES: readonly Choice[] = [
  {
    value: 'detection',
    label: 'a detection: a person, vehicle or animal seen by a camera',
  },
  {
    value: 'system',
    label:
      'a system alert: tells the administrator when something breaks (a node offline, a disk full)',
  },
]

/** The alerts an administrator wants first; every one is in the `system` family. */
const RECOMMENDED_SYSTEM_EVENTS: readonly NcSystemEventKind[] = [
  'node-offline',
  'storage-location-low',
  'storage-location-critical',
  'alert-critical',
]

const DETECTION_ONLY_ANSWERS = ['delivery', 'cameras', 'classes', 'zones', 'minConfidence'] as const

const DELIVERY_CHOICES: readonly Choice[] = [
  { value: 'immediate', label: 'as soon as it is seen (the first good frame)' },
  {
    value: 'track-end',
    label: 'once, when the subject has gone (one notification per visit)',
  },
  {
    value: 'package-event',
    label: 'a parcel: when a package is delivered or picked up (not for people or vehicles)',
  },
]

const PACKAGE_PHASE_CHOICES: readonly Choice[] = [
  { value: 'delivered', label: 'when a package is delivered' },
  { value: 'picked-up', label: 'when a package is picked up' },
  { value: 'both', label: 'both' },
]

function minuteOf(hhmm: string): number | null {
  const [h = '', m = ''] = hhmm.split(':')
  const hour = Number(h)
  const minute = Number(m)
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 ? hour * 60 + minute : null
}

/** Where a sun event sits on the clock when the site location is unknown (minute of day). */
const SUN_FALLBACK_MINUTE: Readonly<Record<SunEvent, number>> = {
  sunrise: 6 * 60,
  dawn: 5 * 60 + 30,
  sunset: 20 * 60,
  dusk: 20 * 60 + 30,
}
const MINUTES_PER_DAY = 1440

/** "HH:MM", "sunset", "sunrise+30", "dusk-15" as a TimeSpec; null when it is none of them. */
export function timeSpecOf(text: string): TimeSpec | null {
  const sun = SUN_TIME.exec(text)
  if (sun !== null) {
    const parsed = SunEventSchema.safeParse(sun[1])
    if (!parsed.success) return null
    const offsetMin = sun[2] === undefined ? 0 : Number(sun[2])
    return { kind: 'sun', event: parsed.data, offsetMin }
  }
  const minute = minuteOf(text)
  return minute === null ? null : { kind: 'clock', hh: Math.floor(minute / 60), mm: minute % 60 }
}

/** The clock minute a spec reads as when the site is unknown. */
function fallbackMinuteOf(spec: TimeSpec): number | null {
  if (spec.kind === 'clock') return spec.hh * 60 + spec.mm
  if (spec.kind !== 'sun') return null
  return (
    (((SUN_FALLBACK_MINUTE[spec.event] + spec.offsetMin) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
    MINUTES_PER_DAY
  )
}

function sameSpec(a: TimeSpec, b: TimeSpec): boolean {
  if (a.kind === 'clock' && b.kind === 'clock') return a.hh === b.hh && a.mm === b.mm
  if (a.kind === 'sun' && b.kind === 'sun') {
    return a.event === b.event && a.offsetMin === b.offsetMin
  }
  return false
}

export function scheduleOf(q: QuietHoursAnswer, invert = true): NcSchedule | null {
  const from = timeSpecOf(q.from)
  const to = timeSpecOf(q.to)
  if (from === null || to === null) return null
  const start = fallbackMinuteOf(from)
  const end = fallbackMinuteOf(to)
  // Only two identical specs are refused: a sun end and a clock end that share a fallback minute
  // (sunset and 20:00) are two different times and a valid window.
  if (start === null || end === null || sameSpec(from, to)) return null
  const sunRelative = from.kind === 'sun' || to.kind === 'sun'
  return {
    windows: [
      {
        days: [...(q.days ?? ALL_DAYS)],
        startMinute: start,
        endMinute: end,
        ...(sunRelative ? { between: { from, to } } : {}),
      },
    ],
    ...(invert ? { invert: true } : {}),
  }
}

function matchByIdOrName<T extends { readonly id: string; readonly name: string }>(
  wanted: readonly string[],
  known: readonly T[],
): { readonly hits: readonly T[]; readonly unknown: readonly string[] } {
  const hits: T[] = []
  const unknown: string[] = []
  for (const w of wanted) {
    const hit =
      known.find((k) => k.id === w) ?? known.find((k) => k.name.toLowerCase() === w.toLowerCase())
    if (hit === undefined) unknown.push(w)
    else if (!hits.includes(hit)) hits.push(hit)
  }
  return { hits, unknown }
}

/** What the interview is about: the stated type, else detection when a detection-only answer came in, else not yet asked. */
function ruleTypeOf(answers: NcRuleAnswers): 'detection' | 'system' | null {
  if (answers.type !== undefined) return answers.type
  return DETECTION_ONLY_ANSWERS.some((key) => answers[key] !== undefined) ? 'detection' : null
}

export async function interviewNcRule(
  client: HubClient,
  answers: NcRuleAnswers = {},
): Promise<NcRuleInterview> {
  const type = ruleTypeOf(answers)
  if (type === null) {
    return {
      status: 'need-answers',
      questions: [
        {
          field: 'type',
          ask: 'What should the rule tell about? Send "detection" or "system".',
          choices: TYPE_CHOICES,
        },
      ],
      problems: [],
    }
  }
  return type === 'system'
    ? interviewSystemRule(client, answers)
    : interviewDetectionRule(client, answers)
}

/** The targets a rule may name: the question when none was given, the problems when one is unknown. */
async function resolveTargets(
  client: HubClient,
  answers: NcRuleAnswers,
  questions: Question[],
  problems: Problem[],
): Promise<{ readonly refs: readonly TargetRef[] } | Unavailable> {
  const targets = await readTargets(client)
  if (!targets.ok) return { status: 'unavailable', reason: targets.reason }
  if ((answers.targets ?? []).length === 0) {
    questions.push({
      field: 'targets',
      ask:
        targets.value.length > 0
          ? 'Who is told? One or more targets.'
          : 'No notification target exists yet — add one in the admin UI first (configure_notification_targets or Notifications), then answer here.',
      choices: targets.value
        .filter((t) => t.enabled)
        .map((t) => ({ value: t.id, label: `${t.name} (${t.kind})` })),
    })
    return { refs: [] }
  }
  const matched = matchByIdOrName(answers.targets ?? [], targets.value)
  for (const u of matched.unknown)
    problems.push({
      field: 'targets',
      problem: `no notification target "${u}"`,
    })
  return { refs: matched.hits }
}

async function interviewSystemRule(
  client: HubClient,
  answers: NcRuleAnswers,
): Promise<NcRuleInterview> {
  const questions: Question[] = []
  const problems: Problem[] = []
  // `addon-event` needs a declared kind id (`addonEventKinds`) this builder cannot
  // ask for, so a rule it built would be refused: it is not offered (planning#855).
  // Every family the save accepts (device-events, system, alarm): the same source
  // of kinds as `systemEventFamilyProblems`, never a hand list (planning#1033).
  const offered = NC_SYSTEM_EVENT_FAMILIES.flatMap((family) =>
    systemEventKindsOfFamily(family),
  ).filter((kind) => kind !== 'addon-event')
  if ((answers.systemEvents ?? []).length === 0) {
    questions.push({
      field: 'systemEvents',
      ask: `Which system events? One or more. Recommended for an administrator: ${RECOMMENDED_SYSTEM_EVENTS.join(', ')}.`,
      choices: offered.map((kind) => ({ value: kind, label: kind })),
    })
  } else {
    for (const kind of answers.systemEvents ?? []) {
      if (!offered.some((o) => o === kind))
        problems.push({
          field: 'systemEvents',
          problem: `"${kind}" is not a system event kind; valid kinds: ${offered.join(', ')}`,
        })
    }
  }
  const hasRecovery = (answers.systemEvents ?? []).some(
    (kind) => (systemEventClassOf(kind)?.recovery.length ?? 0) > 0,
  )
  if (hasRecovery && answers.recovery === undefined) {
    questions.push({
      field: 'recovery',
      ask: 'Also notify when it comes back (the recovery)? Send "yes" or "no".',
      choices: [
        { value: 'yes', label: 'yes: tell me when it fails and when it is back' },
        { value: 'no', label: 'no: only when it fails' },
      ],
    })
  }
  const resolved = await resolveTargets(client, answers, questions, problems)
  if ('status' in resolved) return resolved
  if (answers.name === undefined)
    questions.push({ field: 'name', ask: 'What should the rule be called?' })
  if (questions.length > 0 || problems.length > 0) {
    return { status: 'need-answers', questions, problems }
  }
  const kinds = offered.filter((o) => (answers.systemEvents ?? []).includes(o))
  const mixed = systemEventFamilyProblems({ kinds: [...kinds] }).filter(
    (p) => p.code === 'mixed-families',
  )
  if (mixed.length > 0) {
    return {
      status: 'need-answers',
      questions: [],
      problems: mixed.map((p) => ({
        field: 'systemEvents',
        problem: describeSystemEventFamilyProblem(p),
      })),
    }
  }
  const draft = {
    name: answers.name ?? '',
    enabled: true,
    delivery: 'system-event' as const,
    conditions: { systemEvent: { kinds: [...kinds] } },
    systemEventDelivery: {
      mode: 'modes' as const,
      onActivation: true,
      onDeactivation: answers.recovery === 'yes',
    } satisfies NcSystemEventDelivery,
    media: { image: 'none' as const },
    targets: resolved.refs.map((t) => ({ targetId: t.id })),
    throttle: {
      cooldownSec: answers.cooldownSeconds ?? 300,
      scope: 'rule' as const,
    },
    priority: 3,
  }
  const parsed = NcRuleInputSchema.safeParse(draft)
  const family = systemEventFamilyProblems(
    parsed.success ? parsed.data.conditions.systemEvent : undefined,
  )
  if (!parsed.success || family.length > 0) {
    const issue = parsed.success ? undefined : parsed.error.issues[0]
    return {
      status: 'need-answers',
      questions: [],
      problems: [
        {
          field: issue ? issue.path.join('.') : 'systemEvents',
          problem:
            issue?.message ?? family.map((p) => describeSystemEventFamilyProblem(p)).join('; '),
        },
      ],
    }
  }
  return {
    status: 'ready',
    summary: [
      `Tell the administrator about ${kinds.join(', ')}`,
      `  to ${resolved.refs.map((t) => t.name).join(', ')}`,
      answers.recovery === 'yes' ? '  and when it is back' : '  not when it is back',
      `  at most once every ${parsed.data.throttle.cooldownSec}s`,
    ],
    rule: parsed.data,
    next: `Call ${SAVE_RULE_TOOL} with { rule } for a preview, then again with the confirm_token to create it. Add ruleId to change an existing rule instead: what it has and this one leaves out (schedule, opensOn) stays unless named in clear.`,
  }
}

async function interviewDetectionRule(
  client: HubClient,
  answers: NcRuleAnswers,
): Promise<NcRuleInterview> {
  const questions: Question[] = []
  const problems: Problem[] = []

  const cameras = await readCameras(client)
  if (!cameras.ok) return { status: 'unavailable', reason: cameras.reason }
  const cameraIds = new Set(cameras.value.map((c) => c.id))

  const isPackage = answers.delivery === 'package-event'
  if (answers.delivery === undefined) {
    questions.push({
      field: 'delivery',
      ask: 'When should it notify?',
      choices: DELIVERY_CHOICES,
    })
  }
  if (isPackage && answers.packagePhase === undefined) {
    questions.push({
      field: 'packagePhase',
      ask: 'Which parcel moment?',
      choices: PACKAGE_PHASE_CHOICES,
    })
  }
  if (!isPackage && answers.packagePhase !== undefined) {
    problems.push({
      field: 'packagePhase',
      problem: 'packagePhase applies only to delivery "package-event"',
    })
  }
  const packageProblem = ncPackageDeliveryProblem({
    delivery: answers.delivery ?? '',
    conditions: { classes: answers.classes ?? [] },
  })
  if (packageProblem !== null) problems.push({ field: 'classes', problem: packageProblem })
  if (answers.cameras === undefined) {
    questions.push({
      field: 'cameras',
      ask: 'Which cameras? Send [] for every camera.',
      choices: cameras.value.map((c) => ({ value: c.id, label: c.name })),
    })
  } else {
    for (const id of answers.cameras) {
      if (!cameraIds.has(id))
        problems.push({
          field: 'cameras',
          problem: `device ${id} is not a camera on this hub`,
        })
    }
  }
  if (!isPackage && (answers.classes ?? []).length === 0) {
    questions.push({
      field: 'classes',
      ask: 'What should it notify about? One or more classes.',
      choices: MACRO_LABELS.map((l) => ({ value: l.id, label: l.id })),
    })
  }

  // Zones can only be offered once the cameras are known.
  let zones: ZoneRef[] = []
  let zoneIds: readonly string[] = []
  if (answers.cameras !== undefined && problems.length === 0) {
    const scope = answers.cameras.length > 0 ? answers.cameras : [...cameraIds]
    for (const id of scope) {
      const read = await readZones(client, id)
      if (!read.ok) return { status: 'unavailable', reason: read.reason }
      zones = [...zones, ...read.value]
    }
    if (isPackage) {
      // A parcel rule is scoped by camera and phase only.
    } else if (answers.zones === undefined) {
      if (zones.length > 0) {
        questions.push({
          field: 'zones',
          ask: 'Only when the subject was in certain zones? Send zone ids or names, or [] for anywhere in view.',
          choices: zones.map((zn) => ({ value: zn.id, label: zn.name })),
        })
      }
    } else if (answers.zones.length > 0) {
      const matched = matchByIdOrName(answers.zones, zones)
      for (const u of matched.unknown)
        problems.push({
          field: 'zones',
          problem: `no zone "${u}" on the chosen cameras`,
        })
      zoneIds = matched.hits.map((zn) => zn.id)
    }
  }

  if (answers.quietHours && answers.activeHours) {
    problems.push({
      field: 'activeHours',
      problem:
        'quietHours and activeHours exclude each other: send one window, and null for the other',
    })
  } else if (answers.quietHours === undefined && answers.activeHours === undefined) {
    questions.push({
      field: 'quietHours',
      ask: 'Quiet hours? Send null for none, or { from: "HH:MM", to: "HH:MM", days? }. It stays silent in that window; a window may cross midnight. To notify ONLY in a window instead, answer activeHours with the same shape (and quietHours null).',
    })
  } else {
    if (answers.quietHours && scheduleOf(answers.quietHours) === null)
      problems.push({
        field: 'quietHours',
        problem:
          'from and to must be two different times of day (HH:MM, or sunrise / sunset / dawn / dusk with an optional +/-minutes)',
      })
    if (answers.activeHours && scheduleOf(answers.activeHours, false) === null)
      problems.push({
        field: 'activeHours',
        problem:
          'from and to must be two different times of day (HH:MM, or sunrise / sunset / dawn / dusk with an optional +/-minutes)',
      })
  }

  const resolved = await resolveTargets(client, answers, questions, problems)
  if ('status' in resolved) return resolved
  const targetRefs = resolved.refs
  if (answers.name === undefined)
    questions.push({ field: 'name', ask: 'What should the rule be called?' })

  if (questions.length > 0 || problems.length > 0) {
    return { status: 'need-answers', questions, problems }
  }

  const cameraScope = answers.cameras ?? []
  const classes = answers.classes ?? []
  const schedule = answers.activeHours
    ? scheduleOf(answers.activeHours, false)
    : answers.quietHours
      ? scheduleOf(answers.quietHours)
      : null
  const draft = {
    name: answers.name ?? '',
    enabled: true,
    delivery: answers.delivery ?? 'immediate',
    conditions: {
      ...(cameraScope.length > 0 ? { devices: [...cameraScope] } : {}),
      ...(isPackage ? { packagePhase: answers.packagePhase } : { classes: [...classes] }),
      ...(zoneIds.length > 0 ? { zones: { ids: [...zoneIds] } } : {}),
      ...(answers.minConfidence !== undefined ? { minConfidence: answers.minConfidence } : {}),
      source: 'pipeline' as const,
    },
    ...(schedule !== null ? { schedule } : {}),
    targets: targetRefs.map((t) => ({ targetId: t.id })),
    media: { image: NC_MEDIA_IMAGE_DEFAULT },
    throttle: {
      cooldownSec: answers.cooldownSeconds ?? 60,
      scope: 'rule-device' as const,
    },
    priority: 3,
  }
  const parsed = NcRuleInputSchema.safeParse(draft)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return {
      status: 'need-answers',
      questions: [],
      problems: [
        {
          field: issue ? issue.path.join('.') : 'rule',
          problem: issue?.message ?? 'the rule is incomplete',
        },
      ],
    }
  }
  const where =
    cameraScope.length === 0
      ? 'every camera'
      : cameraScope
          .map((id) => cameras.value.find((c) => c.id === id)?.name ?? String(id))
          .join(', ')
  const inZones =
    zoneIds.length > 0
      ? ` in ${zoneIds.map((id) => zones.find((zn) => zn.id === id)?.name ?? id).join(', ')}`
      : ''
  const summary = [
    isPackage
      ? `Notify when a package is ${answers.packagePhase === 'both' ? 'delivered or picked up' : answers.packagePhase === 'picked-up' ? 'picked up' : 'delivered'} on ${where}`
      : `Notify ${answers.delivery === 'track-end' ? 'once when the subject has gone' : 'as soon as it is seen'}: ${classes.join(' or ')} on ${where}${inZones}`,
    `  to ${targetRefs.map((t) => t.name).join(', ')}`,
    answers.activeHours
      ? `  only from ${answers.activeHours.from} to ${answers.activeHours.to}`
      : answers.quietHours
        ? `  silent from ${answers.quietHours.from} to ${answers.quietHours.to}`
        : '  no quiet hours',
    `  at most once every ${parsed.data.throttle.cooldownSec}s per camera`,
  ]
  return {
    status: 'ready',
    summary,
    rule: parsed.data,
    next: `Call ${SAVE_RULE_TOOL} with { rule } for a preview, then again with the confirm_token to create it. Add ruleId to change an existing rule instead: what it has and this one leaves out (schedule, opensOn) stays unless named in clear.`,
  }
}

export async function ncRuleQuestionnaire(
  ctx: McpContext,
  answers: NcRuleAnswers = {},
): Promise<NcRuleInterview | NoSessionResult> {
  return withHub(ctx, ({ client }) => interviewNcRule(client, answers))
}

// ---------------------------------------------------------------------------
// save

export interface SaveRuleArgs {
  readonly rule: NcRuleInput
  readonly ruleId?: string
  /** Save a rule that names no target: it is stored but tells nobody. */
  readonly allowNoTargets?: boolean
  /** Update only: what to take off the stored rule. A field that is only left out is kept. */
  readonly clear?: readonly ClearableRuleField[]
}

/** The optional fields an update may take off a rule. */
const CLEARABLE_RULE_FIELDS = ['schedule', 'opensOn'] as const
type ClearableRuleField = (typeof CLEARABLE_RULE_FIELDS)[number]

/** The schedule in operator words, as the admin UI reads it: silent in, or notifying only in, a window. */
export function describeSchedule(schedule: NcSchedule | undefined): string {
  if (schedule === undefined) return 'always active'
  const hhmm = (m: number): string =>
    `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
  const daysOf = (days: readonly number[]): string =>
    days.length === 7 ? 'every day' : days.map((d) => dayNames[d] ?? String(d)).join(' ')
  const specText = (spec: TimeSpec): string => {
    if (spec.kind === 'clock') return hhmm(spec.hh * 60 + spec.mm)
    if (spec.kind !== 'sun') return spec.kind
    const offset = spec.offsetMin === 0 ? '' : `${spec.offsetMin > 0 ? '+' : ''}${spec.offsetMin}`
    return `${spec.event}${offset}`
  }
  const windows = schedule.windows
    .map((w) =>
      w.between === undefined
        ? `${hhmm(w.startMinute)} to ${hhmm(w.endMinute)} (${daysOf(w.days)})`
        : `${specText(w.between.from)} → ${specText(w.between.to)} (${daysOf(w.days)})`,
    )
    .join(', ')
  return schedule.invert === true ? `silent from ${windows}` : `notifies only from ${windows}`
}

const StoredRuleSchema = z.looseObject({
  id: z.string().optional(),
  name: z.string().optional(),
  conditions: z.record(z.string(), z.unknown()).optional(),
  schedule: z.unknown().optional(),
  opensOn: StoredOpensOnSchema,
  targetOverrides: z.record(z.string(), z.looseObject({})).optional(),
})

/** What `notificationRules.getRule` answers: an envelope, `null` when the hub has no such rule. */
const GetRuleAnswerSchema = z.object({ rule: StoredRuleSchema.nullable() })

/** The condition keys the interview authors; everything else on a stored rule is kept. */
const AUTHORED_CONDITION_KEYS: readonly string[] = [
  'devices',
  'classes',
  'zones',
  'minConfidence',
  'source',
  'systemEvent',
]

export interface UpdatePlan {
  readonly patch: Partial<NcRuleInput>
  readonly clear: readonly ClearableRuleField[]
}

/**
 * The per-target settings an update sends. The patch replaces the stored map WHOLE, so an entry
 * the caller names is laid over the stored one and every other destination is sent back as it was.
 */
function mergedOverrides(
  stored: z.infer<typeof StoredRuleSchema>,
  asked: NcTargetOverrides,
): NcTargetOverrides {
  const before = stored.targetOverrides ?? {}
  return NcTargetOverridesSchema.parse({
    ...before,
    ...Object.fromEntries(
      Object.entries(asked).map(([targetId, own]) => [targetId, { ...before[targetId], ...own }]),
    ),
  })
}

/**
 * The patch an update sends: the FULL conditions (stored keys kept, authored keys replaced), and
 * the schedule, `opensOn` and `targetOverrides` only when the caller named them: absent keeps the
 * stored value, and only `clear` takes one off.
 */
export function planUpdate(
  stored: z.infer<typeof StoredRuleSchema>,
  rule: NcRuleInput,
  clear: readonly ClearableRuleField[] = [],
): UpdatePlan {
  const kept = Object.fromEntries(
    Object.entries(stored.conditions ?? {}).filter(
      ([key]) => !AUTHORED_CONDITION_KEYS.includes(key),
    ),
  )
  const conditions = { ...kept, ...rule.conditions }
  const patch = {
    name: rule.name,
    delivery: rule.delivery,
    conditions,
    targets: rule.targets,
    throttle: rule.throttle,
    ...(rule.schedule !== undefined ? { schedule: rule.schedule } : {}),
    ...(rule.opensOn !== undefined ? { opensOn: rule.opensOn } : {}),
    ...(rule.targetOverrides !== undefined
      ? { targetOverrides: mergedOverrides(stored, rule.targetOverrides) }
      : {}),
  }
  return { patch, clear }
}

/** Why a `clear` makes no sense beside this rule; `undefined` = it does. */
function clearProblem(args: SaveRuleArgs): string | undefined {
  const clear = args.clear ?? []
  if (clear.length === 0) return undefined
  if (args.ruleId === undefined) return 'a new rule has nothing to clear: leave the field out'
  const both = clear.filter((field) => args.rule[field] !== undefined)
  return both.length > 0 ? `both set and cleared: ${both.join(', ')}` : undefined
}

/** What the notification opens on, in the words of the preview. */
function describeOpensOn(opensOn: NotificationOpensOn | undefined): string {
  return opensOn ?? 'first attachment'
}

/** A stored schedule this version cannot read is said so: it is there, and it is kept. */
function describeStoredSchedule(schedule: unknown): string {
  if (schedule === undefined || schedule === null) return describeSchedule(undefined)
  const read = NcScheduleSchema.safeParse(schedule)
  return read.success ? describeSchedule(read.data) : 'a schedule this version cannot read'
}

/** The rule before and after the update, for the preview. */
function describeUpdate(before: z.infer<typeof StoredRuleSchema>, plan: UpdatePlan) {
  const { patch, clear } = plan
  const keptSchedule = clear.includes('schedule') ? undefined : before.schedule
  const keptOpensOn = clear.includes('opensOn') ? undefined : before.opensOn
  const overrides = patch.targetOverrides ?? before.targetOverrides
  return {
    before: {
      name: before.name,
      conditions: before.conditions,
      schedule: describeStoredSchedule(before.schedule),
      opensOn: describeOpensOn(before.opensOn),
      ...(before.targetOverrides !== undefined ? { targetOverrides: before.targetOverrides } : {}),
    },
    after: {
      name: patch.name,
      conditions: patch.conditions,
      schedule: describeStoredSchedule(patch.schedule ?? keptSchedule),
      opensOn: describeOpensOn(patch.opensOn ?? keptOpensOn),
      ...(overrides !== undefined ? { targetOverrides: overrides } : {}),
    },
    clears: clear,
  }
}

export function saveRuleSpec(client: HubClient): GatedToolSpec<SaveRuleArgs> {
  return {
    tool: SAVE_RULE_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const parsed = NcRuleInputSchema.safeParse(args.rule)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        return {
          confirmable: false,
          describe: {
            problem: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid rule',
          },
        }
      }
      const unclear = clearProblem(args)
      if (unclear !== undefined) return { confirmable: false, describe: { problem: unclear } }
      const targets = await readTargets(client)
      if (!targets.ok)
        return {
          confirmable: false,
          describe: {
            problem: `could not check the targets: ${targets.reason}`,
          },
        }
      const missing = parsed.data.targets.filter(
        (t) => !targets.value.some((k) => k.id === t.targetId),
      )
      if (missing.length > 0) {
        return {
          confirmable: false,
          describe: {
            problem: `unknown notification target(s): ${missing.map((m) => m.targetId).join(', ')}`,
          },
        }
      }
      if (parsed.data.targets.length === 0 && args.allowNoTargets !== true) {
        return {
          confirmable: false,
          describe: {
            problem:
              targets.value.length === 0
                ? 'the rule has no recipients and no notification target exists: create a notification target first (configure_notification_targets or the admin UI Notifications page), then save the rule with it. To save it anyway, pass allowNoTargets: true.'
                : 'the rule has no recipients: nobody would be told. Name at least one target, or pass allowNoTargets: true to save it anyway.',
          },
        }
      }
      if (args.ruleId === undefined) {
        // The STORED form: what the rule store keeps, not what was sent.
        // Same order as the rule store: media first, then the system-event form.
        const stored = withStoredSystemEventForm({
          ...parsed.data,
          media: normalizeNcMediaPolicy(parsed.data.media, parsed.data),
        })
        return {
          confirmable: true,
          describe: {
            action: 'create notification rule',
            name: stored.name,
            enabled: stored.enabled,
            delivery: stored.delivery,
            conditions: stored.conditions,
            media: stored.media,
            ...(stored.systemEventDelivery !== undefined
              ? { systemEventDelivery: stored.systemEventDelivery }
              : {}),
            schedule: describeSchedule(parsed.data.schedule),
            opensOn: describeOpensOn(stored.opensOn),
            ...(stored.targetOverrides !== undefined
              ? { targetOverrides: stored.targetOverrides }
              : {}),
            targets: parsed.data.targets.length,
            effect:
              parsed.data.targets.length === 0
                ? 'WARNING: no recipients, so nobody is told; add a target before expecting notifications'
                : 'it starts notifying as soon as it is saved',
          },
        }
      }
      const stored = await readQuery(
        client,
        'notificationRules.getRule',
        { ruleId: args.ruleId },
        GetRuleAnswerSchema,
      )
      if (!stored.ok)
        return {
          confirmable: false,
          describe: {
            problem: `could not read rule ${args.ruleId}: ${stored.reason}`,
          },
        }
      const before = stored.value.rule
      if (before === null)
        return {
          confirmable: false,
          describe: { problem: `the hub has no rule ${args.ruleId}` },
        }
      const plan = planUpdate(before, parsed.data, args.clear)
      return {
        confirmable: true,
        describe: {
          action: 'update notification rule',
          ruleId: args.ruleId,
          ...describeUpdate(before, plan),
          note: 'the full conditions are sent; keys this interview does not author are kept, and so are the schedule and opensOn unless they are sent or cleared',
        },
      }
    },
    async execute(args) {
      const parsed = NcRuleInputSchema.parse(args.rule)
      if (args.ruleId === undefined) {
        const created = await client.call('POST', 'notificationRules.createRule', { rule: parsed })
        return { created: true, rule: created }
      }
      const stored = await client.call('GET', 'notificationRules.getRule', {
        ruleId: args.ruleId,
      })
      const before = GetRuleAnswerSchema.parse(stored).rule
      if (before === null) throw new Error(`the hub has no rule ${args.ruleId}`)
      const plan = planUpdate(before, parsed, args.clear)
      const updated = await client.call('POST', 'notificationRules.updateRule', {
        ruleId: args.ruleId,
        patch: plan.patch,
        ...(plan.clear.length > 0 ? { clear: [...plan.clear] } : {}),
      })
      return { updated: true, rule: updated }
    },
  }
}

export async function saveRule(
  ctx: McpContext,
  args: SaveRuleArgs,
  confirmToken: string | undefined,
): Promise<AdminGatedResult> {
  return adminGated(ctx, saveRuleSpec, args, confirmToken)
}

export const LIST_RULES_TOOL = 'configure_notification_rules_list'

/**
 * Where a notification rule lives: detection/system rules, the scheduled producers, and `app`, a rule
 * an add-on offers (the calendar digests, the energy summaries). `calendar-events` is a digest that did not move there.
 */
export type RuleKind = 'event' | 'summary' | 'timelapse' | 'calendar-events' | 'app'

export interface RuleSummary {
  readonly id: string | null
  readonly name: string | null
  readonly kind: RuleKind
  readonly enabled: boolean
  readonly delivery: string
  readonly conditions: { readonly [key: string]: unknown }
  readonly schedule: string
  /** How many, 0 = no destination, nothing is sent; `own-devices`: every device of the rule's owner; `not-shown`: not told to this account. */
  readonly targets: number | 'own-devices' | 'not-shown'
}

export type RuleListResult =
  | {
      readonly status: 'ok'
      readonly rules: readonly RuleSummary[]
      /** Kinds whose list could not be read: their rules are absent from `rules`, not zero. */
      readonly unreadKinds: readonly RuleKind[]
    }
  | Unavailable

const NC_ADDON_ID = 'pipeline-analytics'

type ProducerKind = Exclude<RuleKind, 'event' | 'app'>

/** The notification-center action that lists each scheduled producer's rules (their own stores). */
const PRODUCER_LIST_ACTIONS: readonly {
  readonly kind: ProducerKind
  readonly action: string
}[] = [
  { kind: 'calendar-events', action: 'nc.listCalendarEventsRules' },
  { kind: 'summary', action: 'nc.listSummaryRules' },
  { kind: 'timelapse', action: 'nc.listTimelapseRules' },
]

const ProducerRuleListSchema = z.looseObject({
  rules: z.array(
    z.looseObject({
      id: z.string().optional(),
      name: z.string().optional(),
      enabled: z.boolean().optional(),
      targets: z.array(z.unknown()).optional(),
    }),
  ),
})

/** One producer's rules, or `null` when the hub did not answer (never an empty list in its place). */
async function readProducerRules(
  client: HubClient,
  kind: ProducerKind,
  action: string,
): Promise<readonly RuleSummary[] | null> {
  try {
    const raw = await client.call('POST', 'addons.custom', {
      addonId: NC_ADDON_ID,
      action,
      input: {},
    })
    const parsed = ProducerRuleListSchema.safeParse(raw)
    if (!parsed.success) return null
    return parsed.data.rules.map((r) => ({
      id: r.id ?? null,
      name: r.name ?? null,
      kind,
      enabled: r.enabled !== false,
      delivery: kind,
      conditions: {},
      schedule: 'scheduled digest',
      targets: r.targets?.length ?? 0,
    }))
  } catch {
    return null
  }
}

const AppRuleViewSchema = z.looseObject({
  id: z.string(),
  addonId: z.string(),
  kindId: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  targets: z.discriminatedUnion('kind', [
    z.looseObject({ kind: z.literal('own-devices') }),
    z.looseObject({ kind: z.literal('not-shown') }),
    z.looseObject({ kind: z.literal('ids'), ids: z.array(z.string()) }),
  ]),
  summary: z.string().optional(),
})

/** The rules are read one by one: one from a newer hub does not take the others with it. */
const AppRuleViewListSchema = z.looseObject({
  rules: z.array(z.unknown()),
  sources: z.array(z.looseObject({ addonId: z.string(), status: z.string() })),
})

interface AppRulesRead {
  readonly rules: readonly RuleSummary[]
  /** Every add-on answered and every rule could be read. */
  readonly complete: boolean
}

async function readAppRules(client: HubClient): Promise<AppRulesRead> {
  const read = await readQuery(client, 'appRules.list', {}, AppRuleViewListSchema)
  if (!read.ok) return { rules: [], complete: false }
  const rules = read.value.rules.flatMap((raw) => AppRuleViewSchema.safeParse(raw).data ?? [])
  return {
    rules: rules.map((r) => ({
      id: r.id,
      name: r.name,
      kind: 'app',
      enabled: r.enabled,
      delivery: `${r.addonId}/${r.kindId}`,
      conditions: {},
      schedule: r.summary ?? '',
      targets: r.targets.kind === 'ids' ? r.targets.ids.length : r.targets.kind,
    })),
    complete:
      rules.length === read.value.rules.length &&
      read.value.sources.every((source) => source.status === 'ok'),
  }
}

/** Read-only: the rules that exist, of every kind, in operator words. */
export async function listRules(client: HubClient): Promise<RuleListResult> {
  const read = await readQuery(client, 'notificationRules.listRules', {}, RuleListSchema)
  if (!read.ok) return { status: 'unavailable', reason: read.reason }
  const rules: RuleSummary[] = read.value.rules.map((r) => {
    const schedule = NcScheduleSchema.safeParse(r.schedule)
    return {
      id: r.id ?? null,
      name: r.name ?? null,
      kind: 'event',
      enabled: r.enabled !== false,
      delivery: r.delivery,
      conditions: r.conditions ?? {},
      schedule: describeSchedule(schedule.success ? schedule.data : undefined),
      targets: r.targets?.length ?? 0,
    }
  })
  const unreadKinds: RuleKind[] = []
  const apps = await readAppRules(client)
  if (!apps.complete) unreadKinds.push('app')
  rules.push(...apps.rules)
  const moved = new Set(apps.rules.map((rule) => rule.id))
  for (const { kind, action } of PRODUCER_LIST_ACTIONS) {
    const producer = await readProducerRules(client, kind, action)
    if (producer === null) unreadKinds.push(kind)
    else {
      rules.push(...producer.filter((rule) => kind !== 'calendar-events' || !moved.has(rule.id)))
    }
  }
  return { status: 'ok', rules, unreadKinds }
}

const GATE_HOW =
  'Two steps: call without confirm_token for a preview and a one-shot token, then call again with the SAME arguments and that token. Needs an admin `dominevo login` session.'

export function registerNcRuleTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    'configure_notification_rule_questionnaire',
    'Interview for a notification rule: a detection rule (cameras, classes, zones, quiet hours or active hours, targets), a parcel rule (delivery package-event + packagePhase: delivered, picked-up, both) or a system rule (a node or device offline, a disk full: the events, whether to also tell the recovery, the targets). Start with no `answers`: the first question is which of the two. Stateless: send every answer so far in `answers`; it returns the questions still open, with choices read from the hub, or `ready` with a summary and the rule. Writes nothing.',
    { answers: NcRuleAnswersSchema.optional() },
    async ({ answers }): Promise<ToolTextResult> =>
      text(await ncRuleQuestionnaire(ctx, answers ?? {})),
  )
  server.tool(
    LIST_RULES_TOOL,
    'List the notification rules that exist, of every kind (event, summary, timelapse, app = offered by an add-on such as the calendar digest or the energy summary), and any calendar digest that has not moved to the calendars yet: name, id, kind, enabled, delivery, conditions, schedule in words, number of targets (0 = no destination, nothing is sent); `unreadKinds` names a kind the hub did not fully answer for. Read-only.',
    {},
    async (): Promise<ToolTextResult> =>
      text(await withHub(ctx, ({ client }) => listRules(client))),
  )
  server.tool(
    SAVE_RULE_TOOL,
    `Create a notification rule (the \`rule\` of a ready questionnaire), or update the one named by ruleId (the full conditions are sent, so keys the interview does not author are kept; a schedule or opensOn left out is kept too, and \`clear\` takes it off). ${GATE_HOW}`,
    {
      // Advertised loosely on purpose: the full rule schema holds a `[low, high]` tuple, which JSON
      // Schema draft-07 writes as an `items` array and a strictly validating host refuses, dropping
      // the whole tool from its list. The rule is checked against NcRuleInputSchema below.
      rule: z
        .record(z.string(), z.unknown())
        .describe(
          'The `rule` of a ready configure_notification_rule_questionnaire, sent as returned (name, delivery, conditions, schedule, targets, media, throttle, priority). Optional: opensOn, what the opened notification shows first (live = the camera live, clip = its clip or GIF, debug = the debug tools; absent = the first attachment), and targetOverrides[targetId].opensOn for one target (null = the first attachment although the rule says something). Checked against the hub rule schema before the preview.',
        ),
      ruleId: z.string().optional(),
      allowNoTargets: z
        .boolean()
        .optional()
        .describe('Save a rule that names no target; it stores but tells nobody.'),
      clear: z
        .array(z.enum(CLEARABLE_RULE_FIELDS))
        .optional()
        .describe(
          'Update only: take these off the stored rule. schedule = always active, opensOn = opens on the first attachment.',
        ),
      confirm_token: ConfirmTokenSchema,
    },
    async ({ rule, ruleId, allowNoTargets, clear, confirm_token }): Promise<ToolTextResult> => {
      const parsed = NcRuleInputSchema.safeParse(rule)
      if (!parsed.success) {
        return text({
          status: 'refused',
          reason: 'the rule does not match the notification rule schema',
          problems: parsed.error.issues.map((i) => ({
            field: i.path.join('.'),
            problem: i.message,
          })),
        })
      }
      return text(
        await saveRule(
          ctx,
          {
            rule: parsed.data,
            ...(ruleId !== undefined ? { ruleId } : {}),
            ...(allowNoTargets !== undefined ? { allowNoTargets } : {}),
            ...(clear !== undefined ? { clear } : {}),
          },
          confirm_token,
        ),
      )
    },
  )
}
