/**
 * What a callable mutation DOES, in plain words, for the preview an api_call
 * dry run shows before anyone agrees.
 *
 * Silencers (a mute, a snooze, a disabled rule or automation, do-not-disturb)
 * and scope-shifters (a tag a rule selects on, a device location, a place) look
 * harmless as `method + input`: "setDeviceMuted {deviceId: 5, muted: true}" says
 * nothing about a camera that will now never notify. The effect is computed from
 * the input AND the state read from the hub (names, current tags, rules that
 * reference a tag). When that state cannot be read the sentence says so; it never
 * falls back to a bland "will call X".
 */
import type { HubClient } from '@dominevo/develop'
import { redactSecretText } from '@dominevo/develop'
import { z } from 'zod'

export interface EffectContext {
  readonly client: HubClient
  readonly now: () => number
}

/** One sentence of consequence, and whether it is a silencer or scope-shift worth tracing. */
export interface Effect {
  readonly text: string
  readonly traced: boolean
}

type Read<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string }

async function read<S extends z.ZodType>(
  ec: EffectContext,
  path: string,
  input: unknown,
  schema: S,
): Promise<Read<z.infer<S>>> {
  try {
    const parsed = schema.safeParse(await ec.client.call('GET', path, input))
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, reason: `${path} answered something unexpected` }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, reason: `${path} failed: ${redactSecretText(message).slice(0, 120)}` }
  }
}

const DeviceSchema = z.looseObject({
  name: z.string(),
  location: z.string().nullable().optional(),
  alias: z.string().optional(),
  tags: z.array(z.string()).optional(),
})
const DeviceReadSchema = DeviceSchema.nullable()
const RuleReadSchema = z.looseObject({ rule: z.looseObject({ name: z.string() }).nullable() })
const RuleTagsSchema = z.looseObject({
  rules: z.array(
    z.looseObject({ kind: z.string(), ruleId: z.string(), tags: z.array(z.string()) }),
  ),
})
const TagListSchema = z.array(z.looseObject({ name: z.string() }))
const PlaceListSchema = z.array(
  z.looseObject({ id: z.string(), name: z.string(), latitude: z.number(), longitude: z.number() }),
)

const MuteInput = z.object({ deviceId: z.number(), muted: z.boolean() })
const SnoozeInput = z.object({
  snooze: z.looseObject({
    scope: z.enum(['rule', 'device', 'all']),
    ruleId: z.string().optional(),
    deviceId: z.number().optional(),
    durationMinutes: z.number(),
    global: z.boolean().optional(),
  }),
})
const RuleEnabledInput = z.object({ ruleId: z.string(), enabled: z.boolean() })
const DeviceFlagInput = z.object({ deviceId: z.number() })
const DndInput = z.object({ deviceId: z.number(), enabled: z.boolean() })
const SetTagsInput = z.looseObject({
  deviceId: z.number(),
  tags: z.array(z.string()).optional(),
  tagIds: z.array(z.string()).optional(),
})
const SetLocationInput = z.looseObject({
  deviceId: z.number(),
  location: z.string().nullable().optional(),
  locationId: z.string().nullable().optional(),
})
const ChildHiddenInput = z.object({
  deviceId: z.number(),
  childDeviceId: z.number(),
  hidden: z.boolean(),
})
const SetAliasInput = z.object({ deviceId: z.number(), alias: z.string() })
const RuleTagsInput = z.looseObject({
  kind: z.string(),
  ruleId: z.string(),
  tags: z.array(z.string()),
  tagIds: z.array(z.string()).optional(),
})
const RenameTagInput = z.object({ from: z.string(), to: z.string() })
const UpdateTagInput = z.looseObject({
  id: z.string(),
  patch: z.looseObject({ name: z.string().optional() }),
})
const PlaceInput = z.looseObject({
  name: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  radiusM: z.number().optional(),
  id: z.string().optional(),
})

function unreadable(subject: string, reason: string): string {
  return `${subject} (its current state could not be read: ${reason})`
}

async function deviceName(ec: EffectContext, deviceId: number): Promise<string> {
  const got = await read(ec, 'deviceManager.getDevice', { deviceId }, DeviceReadSchema)
  if (!got.ok) return unreadable(`device #${String(deviceId)}`, got.reason)
  return got.value === null ? `device #${String(deviceId)} (not found)` : `"${got.value.name}"`
}

async function ruleName(ec: EffectContext, ruleId: string): Promise<string> {
  const got = await read(ec, 'notificationRules.getRule', { ruleId }, RuleReadSchema)
  if (!got.ok) return unreadable(`rule ${ruleId}`, got.reason)
  return got.value.rule === null ? `rule ${ruleId} (not found)` : `"${got.value.rule.name}"`
}

function until(ec: EffectContext, minutes: number): string {
  return new Date(ec.now() + minutes * 60_000).toISOString()
}

function names(list: readonly string[]): string {
  return list.length === 0 ? 'none' : list.join(', ')
}

/** Rules whose definition mentions the tag, outside the rule's own `tags` label. */
async function rulesReferencing(ec: EffectContext, tag: string): Promise<string> {
  const got = await read(
    ec,
    'notificationRules.listRules',
    {},
    z.looseObject({ rules: z.array(z.unknown()) }),
  )
  if (!got.ok) return `rules that select on ${tag}: unknown (${got.reason})`
  const hits: string[] = []
  for (const raw of got.value.rules) {
    const rule = z.looseObject({ name: z.string() }).safeParse(raw)
    if (!rule.success) continue
    const definition = Object.entries(rule.data).filter(([k]) => k !== 'tags' && k !== 'tagIds')
    if (JSON.stringify(definition).includes(JSON.stringify(tag))) hits.push(rule.data.name)
  }
  return `rules that select on ${tag}: ${names(hits)}`
}

async function muteEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = MuteInput.safeParse(input)
  if (!a.success) return null
  const name = await deviceName(ec, a.data.deviceId)
  return a.data.muted
    ? { text: `camera ${name} will send NO notifications until unmuted`, traced: true }
    : { text: `camera ${name} notifications resume`, traced: false }
}

async function snoozeEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = SnoozeInput.safeParse(input)
  if (!a.success) return null
  const { scope, ruleId, deviceId, durationMinutes, global } = a.data.snooze
  const end = until(ec, durationMinutes)
  const who = global === true ? ' for EVERYONE' : ''
  if (scope === 'all') {
    return { text: `ALL notifications snoozed until ${end}${who}`, traced: true }
  }
  if (scope === 'device' && deviceId !== undefined) {
    const name = await deviceName(ec, deviceId)
    return { text: `camera ${name} notifications snoozed until ${end}${who}`, traced: true }
  }
  if (scope === 'rule' && ruleId !== undefined) {
    const name = await ruleName(ec, ruleId)
    return { text: `rule ${name} snoozed until ${end}${who}`, traced: true }
  }
  return { text: `a ${scope} snooze without its target: nothing will match`, traced: false }
}

async function ruleEnabledEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = RuleEnabledInput.safeParse(input)
  if (!a.success) return null
  const name = await ruleName(ec, a.data.ruleId)
  return a.data.enabled
    ? { text: `rule ${name} starts firing`, traced: false }
    : { text: `rule ${name} stops firing`, traced: true }
}

async function automationEffect(
  ec: EffectContext,
  input: unknown,
  enable: boolean,
): Promise<Effect | null> {
  const a = DeviceFlagInput.safeParse(input)
  if (!a.success) return null
  const name = await deviceName(ec, a.data.deviceId)
  return enable
    ? { text: `automation ${name} runs again`, traced: false }
    : { text: `automation ${name} stops running`, traced: true }
}

async function dndEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = DndInput.safeParse(input)
  if (!a.success) return null
  const name = await deviceName(ec, a.data.deviceId)
  return a.data.enabled
    ? { text: `do-not-disturb ON: no notifications (${name})`, traced: true }
    : { text: `do-not-disturb OFF: notifications resume (${name})`, traced: false }
}

interface NextTags {
  readonly names: readonly string[]
  /** Said when the ids could not be turned into names. */
  readonly caveat: string
}

/** The tag names a write will leave: the names given plus the ids resolved through `tags.listTags`. */
async function nextTags(
  ec: EffectContext,
  tags: readonly string[],
  tagIds: readonly string[],
): Promise<NextTags> {
  if (tagIds.length === 0) return { names: tags, caveat: '' }
  const got = await read(
    ec,
    'tags.listTags',
    {},
    z.array(z.looseObject({ id: z.string(), name: z.string() })),
  )
  if (!got.ok) {
    return {
      names: tags,
      caveat: `; tag ids [${tagIds.join(', ')}] are not resolved to names (${got.reason})`,
    }
  }
  const resolved = tagIds.map((id) => got.value.find((t) => t.id === id)?.name ?? `id ${id}`)
  return { names: [...new Set([...tags, ...resolved])], caveat: '' }
}

async function deviceTagsEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = SetTagsInput.safeParse(input)
  if (!a.success) return null
  if (a.data.tags === undefined && a.data.tagIds === undefined) {
    return {
      text: `device #${String(a.data.deviceId)} tags: neither tags nor tagIds given, the effect is unknown`,
      traced: true,
    }
  }
  const { names: next, caveat } = await nextTags(ec, a.data.tags ?? [], a.data.tagIds ?? [])
  const got = await read(
    ec,
    'deviceManager.getDevice',
    { deviceId: a.data.deviceId },
    DeviceReadSchema,
  )
  if (!got.ok || got.value === null) {
    const why = got.ok ? 'device not found' : got.reason
    return {
      text: `device #${String(a.data.deviceId)} tags become [${names(next)}]${caveat}; ${unreadable('its previous tags are unknown', why)}`,
      traced: true,
    }
  }
  const before = got.value.tags ?? []
  const lost = before.filter((t) => !next.includes(t))
  const gained = next.filter((t) => !before.includes(t))
  const parts: string[] = []
  for (const tag of lost) {
    parts.push(`camera "${got.value.name}" loses tag ${tag}; ${await rulesReferencing(ec, tag)}`)
  }
  if (gained.length > 0) parts.push(`camera "${got.value.name}" gains tag ${names(gained)}`)
  return {
    text: `${parts.length === 0 ? `camera "${got.value.name}" tags stay the same` : parts.join('; ')}${caveat}`,
    traced: true,
  }
}

function locationTarget(
  location: string | null | undefined,
  id: string | null | undefined,
): string {
  const named = typeof location === 'string' ? `location "${location}"` : null
  const byId = typeof id === 'string' ? `location id ${id} (its name is not resolved)` : null
  if (named !== null && byId !== null) return `${named} / ${byId}`
  if (named !== null) return named
  if (byId !== null) return byId
  if (location === null || id === null) return 'no location (cleared)'
  return 'an unchanged location (neither location nor locationId given, the effect is unknown)'
}

async function locationEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = SetLocationInput.safeParse(input)
  if (!a.success) return null
  const name = await deviceName(ec, a.data.deviceId)
  const got = await read(
    ec,
    'deviceManager.getDevice',
    { deviceId: a.data.deviceId },
    DeviceReadSchema,
  )
  const was =
    got.ok && got.value !== null
      ? (got.value.location ?? 'none')
      : `unknown (${got.ok ? 'device not found' : got.reason})`
  const target = locationTarget(a.data.location, a.data.locationId)
  return { text: `device ${name} moves from location ${was} to ${target}`, traced: true }
}

async function childHiddenEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = ChildHiddenInput.safeParse(input)
  if (!a.success) return null
  const parent = await deviceName(ec, a.data.deviceId)
  const child = await deviceName(ec, a.data.childDeviceId)
  return a.data.hidden
    ? {
        text: `child device ${child} of ${parent} is HIDDEN from the UI (it stays registered)`,
        traced: true,
      }
    : { text: `child device ${child} of ${parent} is shown in the UI again`, traced: true }
}

async function aliasEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = SetAliasInput.safeParse(input)
  if (!a.success) return null
  const name = await deviceName(ec, a.data.deviceId)
  return { text: `device ${name} alias becomes ${a.data.alias}`, traced: true }
}

async function ruleTagsEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = RuleTagsInput.safeParse(input)
  if (!a.success) return null
  const name = await ruleName(ec, a.data.ruleId)
  const { names: next, caveat } = await nextTags(ec, a.data.tags, a.data.tagIds ?? [])
  const got = await read(ec, 'notificationRules.listRuleTags', {}, RuleTagsSchema)
  if (!got.ok) {
    return {
      text: `rule ${name} tags become [${names(next)}]${caveat}; ${unreadable('its previous tags are unknown', got.reason)}`,
      traced: true,
    }
  }
  const entry = got.value.rules.find((r) => r.ruleId === a.data.ruleId && r.kind === a.data.kind)
  const before = entry?.tags ?? []
  const lost = before.filter((t) => !next.includes(t))
  const gained = next.filter((t) => !before.includes(t))
  return {
    text: `rule ${name} loses tag ${names(lost)} and gains tag ${names(gained)}${caveat}`,
    traced: true,
  }
}

async function renameTagEffect(ec: EffectContext, from: string, to: string): Promise<Effect> {
  const got = await read(ec, 'tags.listTags', {}, TagListSchema)
  const merge = got.ok
    ? got.value.some((t) => t.name.toLowerCase() === to.toLowerCase())
      ? `; ${to} already exists, so the two merge`
      : ''
    : `; ${unreadable('whether a tag of that name exists', got.reason)}`
  return {
    text: `tag ${from} is renamed to ${to} on EVERY owner (devices and rules)${merge}`,
    traced: true,
  }
}

async function updateTagEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = UpdateTagInput.safeParse(input)
  if (!a.success) return null
  if (a.data.patch.name === undefined) {
    return { text: `tag ${a.data.id} changes its style or description only`, traced: false }
  }
  const got = await read(
    ec,
    'tags.listTags',
    {},
    z.array(z.looseObject({ id: z.string(), name: z.string() })),
  )
  if (!got.ok) {
    return {
      text: `tag ${a.data.id} is renamed to ${a.data.patch.name} on EVERY owner; ${unreadable('its current name is unknown', got.reason)}`,
      traced: true,
    }
  }
  const was = got.value.find((t) => t.id === a.data.id)?.name ?? a.data.id
  return renameTagEffect(ec, was, a.data.patch.name)
}

async function placeEffect(ec: EffectContext, input: unknown): Promise<Effect | null> {
  const a = PlaceInput.safeParse(input)
  if (!a.success) return null
  const where = `${String(a.data.latitude)},${String(a.data.longitude)}`
  const label = /^home$/i.test(a.data.name) ? 'home location' : `place "${a.data.name}"`
  const got = await read(ec, 'places.list', {}, PlaceListSchema)
  if (!got.ok) {
    return {
      text: `${label} changes to ${where}; ${unreadable('where it is now is unknown', got.reason)}`,
      traced: true,
    }
  }
  const existing = got.value.find(
    (p) => p.id === a.data.id || p.name.toLowerCase() === a.data.name.toLowerCase(),
  )
  const from =
    existing === undefined
      ? ' (a new place)'
      : ` (was ${String(existing.latitude)},${String(existing.longitude)})`
  return { text: `${label} changes to ${where}${from}`, traced: true }
}

/**
 * The plain-words effect of one callable mutation, or `null` when it has no
 * consequence worth a sentence (its description stands in).
 */
async function effectFor(ec: EffectContext, path: string, input: unknown): Promise<Effect | null> {
  switch (path) {
    case 'notificationRules.setDeviceMuted':
      return muteEffect(ec, input)
    case 'notificationRules.createSnooze':
      return snoozeEffect(ec, input)
    case 'notificationRules.cancelSnooze':
      return { text: 'the snooze window ends now; notifications resume', traced: false }
    case 'notificationRules.setRuleEnabled':
      return ruleEnabledEffect(ec, input)
    case 'notificationRules.setRuleTags':
      return ruleTagsEffect(ec, input)
    case 'automationControl.enable':
      return automationEffect(ec, input, true)
    case 'automationControl.disable':
      return automationEffect(ec, input, false)
    case 'doNotDisturb.setEnabled':
      return dndEffect(ec, input)
    case 'deviceManager.setTags':
      return deviceTagsEffect(ec, input)
    case 'deviceManager.setLocation':
      return locationEffect(ec, input)
    case 'deviceManager.setAlias':
      return aliasEffect(ec, input)
    case 'tags.rename': {
      const a = RenameTagInput.safeParse(input)
      return a.success ? renameTagEffect(ec, a.data.from, a.data.to) : null
    }
    case 'tags.updateTag':
      return updateTagEffect(ec, input)
    case 'places.upsert':
      return placeEffect(ec, input)
    case 'accessories.setChildHidden':
      return childHiddenEffect(ec, input)
    default:
      return null
  }
}

/** The callable paths that silence a notification or shift what a rule selects: each ALWAYS gets an effect line. */
export const EFFECT_PATHS: readonly string[] = [
  'notificationRules.setDeviceMuted',
  'notificationRules.createSnooze',
  'notificationRules.cancelSnooze',
  'notificationRules.setRuleEnabled',
  'notificationRules.setRuleTags',
  'automationControl.enable',
  'automationControl.disable',
  'doNotDisturb.setEnabled',
  'deviceManager.setTags',
  'deviceManager.setLocation',
  'deviceManager.setAlias',
  'tags.rename',
  'tags.updateTag',
  'places.upsert',
  'accessories.setChildHidden',
]

/**
 * The plain-words effect of one callable mutation. A path in `EFFECT_PATHS` never
 * answers `null`: an input the reader does not understand is stated as such.
 */
export async function describeEffect(
  ec: EffectContext,
  path: string,
  input: unknown,
): Promise<Effect | null> {
  const effect = await effectFor(ec, path, input)
  if (effect !== null || !EFFECT_PATHS.includes(path)) return effect
  return { text: `${path}: its input was not understood, so its effect is unknown`, traced: true }
}
