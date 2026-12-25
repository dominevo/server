/**
 * A rule that picks devices by what they are and how they are now (planning#765): "the lights that
 * are on", "the batteries under 20 %". It names no device, so it can give access to none: whoever
 * shows the answer filters it by what the person who looks sees (`membersSeenBy`).
 *
 * A device that did not answer is `unread`, never a miss (D393): "no light is on" and "two lights
 * do not say" are different answers.
 */
import { z } from 'zod'
import { compareValues } from '../automation/hold.js'
import { type GroupTemplate, groupTemplate } from '../composition/helpers/catalog.js'
import { type GroupTemplateId, GroupTemplateIdSchema } from '../composition/helpers/spec.js'

export const DEVICE_RULE_BOUNDS = { rooms: 100, roomIdLength: 128 } as const

export const DeviceRuleOperatorSchema = z.enum(['lt', 'lte', 'gt', 'gte', 'between', 'outside'])
export type DeviceRuleOperator = z.infer<typeof DeviceRuleOperatorSchema>

const isRange = (operator: DeviceRuleOperator): boolean =>
  operator === 'between' || operator === 'outside'

export const DeviceRuleTestSchema = z.union([
  /** `any` asks nothing: every device of the kind that answers. */
  z.enum(['any', 'active', 'inactive']),
  z.object({
    operator: DeviceRuleOperatorSchema,
    /** In the base unit of the kind; `[low, high]` for a range. */
    value: z.union([z.number(), z.tuple([z.number(), z.number()])]),
  }),
])
export type DeviceRuleTest = z.infer<typeof DeviceRuleTestSchema>

export const DeviceRuleSchema = z.object({
  kind: GroupTemplateIdSchema,
  test: DeviceRuleTestSchema,
  /** Absent = the whole house. A room holds the rooms inside it. */
  rooms: z.object({ mode: z.enum(['only', 'except']), ids: z.array(z.string()) }).optional(),
})
export type DeviceRule = z.infer<typeof DeviceRuleSchema>

export type DeviceRuleRead =
  | { readonly ok: true; readonly rule: DeviceRule }
  | { readonly ok: false; readonly problem: string }

function testProblem({ kind, test }: DeviceRule): string | null {
  if (test === 'any') return null
  const numeric = groupTemplate(kind)?.family === 'numeric'
  if (typeof test === 'string') return numeric ? `"${kind}" is a number, not on or off` : null
  if (!numeric) return `"${kind}" is on or off, not a number`
  // A generic sensor has the quantity its device declares: one limit cannot fit them all.
  if (kind === 'numeric') return 'sensors of mixed quantities cannot be compared with one number'
  const { operator, value } = test
  if (isRange(operator) !== Array.isArray(value)) return `"${operator}" does not fit its value`
  return Array.isArray(value) && value[0] > value[1] ? 'the range is upside down' : null
}

function roomsProblem({ rooms }: DeviceRule): string | null {
  if (rooms === undefined) return null
  const { rooms: most, roomIdLength } = DEVICE_RULE_BOUNDS
  if (rooms.ids.length === 0) return 'the rule names no room'
  if (rooms.ids.length > most) return `the rule names over ${most} rooms`
  return rooms.ids.some((id) => id === '' || id.length > roomIdLength)
    ? 'the rule names something that is not a room'
    : null
}

/** The rule in a value nobody has looked at yet, or what is wrong with it. */
export function readDeviceRule(value: unknown): DeviceRuleRead {
  const parsed = DeviceRuleSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const at = issue?.path.map(String).join('.') ?? ''
    return {
      ok: false,
      problem: `the rule is not one this hub knows${at === '' ? '' : ` (${at})`}`,
    }
  }
  const problem = testProblem(parsed.data) ?? roomsProblem(parsed.data)
  return problem === null ? { ok: true, rule: parsed.data } : { ok: false, problem }
}

export function deviceRuleProblem(value: unknown): string | null {
  const read = readDeviceRule(value)
  return read.ok ? null : read.problem
}

// ── Judging ─────────────────────────────────────────────────────────────────

/** A device as the rule looks at it. */
export interface RuleDevice {
  readonly id: number
  readonly type: string
  readonly online: boolean
  /** The device this one is folded under. */
  readonly parentId?: number | null | undefined
  /** The capabilities bound to it. */
  readonly caps: ReadonlySet<string>
  /** Its state of one capability, or `null` when it has none now. */
  readonly slice: (cap: string) => Readonly<Record<string, unknown>> | null
}

export interface RuleMember {
  readonly id: number
  readonly outcome: 'match' | 'miss' | 'unread'
  /** The number it was judged by, in the base unit; `null` for on/off kinds and when not read. */
  readonly value: number | null
  /** When its state last changed, where the state says so. */
  readonly changedAt: number | null
  /** The parent that may show the very same reading. */
  readonly under?: number
}

/** Room → the room it is in. */
export type RoomParents = ReadonlyMap<string, string | null>

/** Readings a device of any type can carry: a lock has a battery, a plug measures power. */
const ANY_TYPE: ReadonlySet<GroupTemplateId> = new Set(['battery', 'power', 'energy'])
/** What a battery last said stays true while the device sleeps or is away. */
const OUTLIVES_OFFLINE: ReadonlySet<GroupTemplateId> = new Set(['battery'])
/** States that say nothing. */
const NO_STATE: ReadonlySet<string> = new Set(['unknown', 'unavailable'])

/** The device never offers this reading, as against not having answered. */
function neverOffered(
  cap: string,
  fieldPath: string,
  slice: Readonly<Record<string, unknown>> | null,
): boolean {
  if (slice === null) return false
  if (cap === 'climate-control' && fieldPath === 'currentHumidity') return slice[fieldPath] == null
  // A meter leaves out what it does not measure, and always has the other of the two.
  if (cap !== 'power-meter') return false
  return slice[fieldPath] === undefined && (fieldPath === 'power' ? 'energy' : 'power') in slice
}

function readingOf(raw: unknown, template: GroupTemplate): number | boolean | null {
  if (template.family === 'numeric') {
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
  }
  const { activeWhen } = template
  if (activeWhen === undefined) return typeof raw === 'boolean' ? raw : null
  return typeof raw === 'string' && !NO_STATE.has(raw) ? activeWhen.includes(raw) : null
}

function passes(test: Exclude<DeviceRuleTest, 'any'>, reading: number | boolean): boolean {
  if (typeof test === 'string') return reading === (test === 'active')
  return compareValues(reading, test.operator, test.value)
}

function outcomeOf(test: DeviceRuleTest, reading: number | boolean | null): RuleMember['outcome'] {
  if (reading === null) return 'unread'
  return test === 'any' || passes(test, reading) ? 'match' : 'miss'
}

function changedAtOf(slice: Readonly<Record<string, unknown>> | null): number | null {
  const at = slice?.['lastChangedAt'] ?? slice?.['lastDetectedAt']
  return typeof at === 'number' && at > 0 ? at : null
}

function memberOf(
  { kind, test }: DeviceRule,
  template: GroupTemplate,
  device: RuleDevice,
): RuleMember | null {
  const anyType = ANY_TYPE.has(kind)
  if (!anyType && !template.memberDeviceTypes.some((type) => type === device.type)) return null
  const accept = template.accept.find(
    ({ cap, fieldPath }) =>
      device.caps.has(cap) && !neverOffered(cap, fieldPath, device.slice(cap)),
  )
  if (accept === undefined) return null
  const slice = device.slice(accept.cap)
  const known = device.online || OUTLIVES_OFFLINE.has(kind)
  const reading = known ? readingOf(slice?.[accept.fieldPath], template) : null
  return {
    id: device.id,
    outcome: outcomeOf(test, reading),
    value: typeof reading === 'number' ? reading : null,
    changedAt: changedAtOf(slice),
    ...(anyType && device.parentId != null ? { under: device.parentId } : {}),
  }
}

function inRooms(rooms: DeviceRule['rooms'], parents: RoomParents): (at: string | null) => boolean {
  if (rooms === undefined) return () => true
  const named = new Set(rooms.ids)
  const holds = (at: string | null): boolean => {
    const walked = new Set<string>()
    for (let room = at; room !== null && !walked.has(room); room = parents.get(room) ?? null) {
      if (named.has(room)) return true
      walked.add(room)
    }
    return false
  }
  return (at) => holds(at) === (rooms.mode === 'only')
}

/**
 * Every device of the kind, judged, whatever its room: which room a device is in depends on who
 * looks. BEFORE anybody's rights: never hand this out as it is.
 */
export function judgeRule(rule: DeviceRule, devices: readonly RuleDevice[]): readonly RuleMember[] {
  const template = groupTemplate(rule.kind)
  if (template === null) return []
  return devices.flatMap((device) => memberOf(rule, template, device) ?? [])
}

/** The person a judged rule is answered to. */
export interface RuleLooker {
  readonly sees: (deviceId: number) => boolean
  /** The room a device is in, as far as this person may know. */
  readonly roomOf: (deviceId: number) => string | null
}

/**
 * What one person gets of a judged rule: only the devices they see, in the rooms of the rule, and a
 * reading once when a device repeats the one of the device it is folded under.
 */
export function membersSeenBy(
  { rooms }: DeviceRule,
  members: readonly RuleMember[],
  { sees, roomOf }: RuleLooker,
  parents: RoomParents,
): readonly RuleMember[] {
  const here = inRooms(rooms, parents)
  const seen = members.filter(({ id }) => sees(id) && here(roomOf(id)))
  const byId = new Map(seen.map((member) => [member.id, member]))
  return seen.filter(({ under, outcome, value }) => {
    const parent = under === undefined ? undefined : byId.get(under)
    return parent === undefined || parent.outcome !== outcome || parent.value !== value
  })
}
