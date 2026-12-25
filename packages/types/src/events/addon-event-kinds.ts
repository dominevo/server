/**
 * Addon event kinds (planning#855): an addon DECLARES, in code, the kinds of
 * event it emits; the declaration rides the addon's `registerNode` handshake
 * (D3) into the hub's node registry and nowhere else.
 *
 * An emitted event is the one category `addon.event`; its `data` names the kind,
 * carries the payload and a snapshot of the label and the noise flag, so a rule
 * or a history row stays readable after the addon is gone. The qualified id of a
 * kind is `<addonId>/<kind>`, and the addon id is stamped from the event source,
 * never read from the payload.
 *
 * The payload schema travels as JSON Schema (an object of scalars). The Zod
 * original stays in the emitting process, where it validates every emit.
 */
import { z } from 'zod'
import { EventCategory } from '../enums/event-category.js'
import { EVENT_CATEGORY_GROUPS, type EventCategoryGroup } from '../enums/event-category-catalog.js'
import type { Phrase } from '../i18n/phrase.js'
import {
  type NotificationCategory,
  NotificationCategorySchema,
} from '../notification/category-values.js'
import type { IEventBus } from '../interfaces/event-bus.js'
import { createEvent } from '../interfaces/event-bus.js'

/** A kind name: lowercase words joined by dashes. */
export const ADDON_EVENT_KIND_PATTERN = /^[a-z][a-z0-9-]{0,47}$/
/** At most this many kinds per addon. */
export const MAX_ADDON_EVENT_KINDS = 64
/** At most this many bytes of JSON Schema per kind. */
export const MAX_ADDON_EVENT_SCHEMA_BYTES = 8192
/**
 * A declared payload key naming a credential. An event reaches the event ring, a
 * notification text and the history, so a secret never belongs in one. The match
 * is on whole camelCase / snake_case SEGMENTS (`apiKey`, `auth_token`), never on a
 * fragment of a word (`keyframe`, `passenger`, `monkey`). `parseAddonEventKinds`
 * refuses such a kind on the hub and `scripts/check-addon-event-payload-secrets.ts`
 * refuses it at commit time.
 */
export const ADDON_EVENT_SECRET_SEGMENT_PATTERN =
  /^(pass|passwd|password|passphrase|secret|secrets|token|tokens|key|keys|cookie|cookies|apikey|privatekey)$/

/** The lowercase segments of a payload key. */
export function payloadKeySegments(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.toLowerCase())
}

/** True when a payload key has a segment that names a credential. */
export function isSecretPayloadKey(key: string): boolean {
  return payloadKeySegments(key).some((segment) => ADDON_EVENT_SECRET_SEGMENT_PATTERN.test(segment))
}

const PhraseSchema = z.object({
  key: z.string().min(1).max(200),
  en: z.string().min(1).max(300),
})

const ScalarTypeSchema = z.enum(['string', 'number', 'integer', 'boolean'])

const PropertySchema = z
  .object({
    type: ScalarTypeSchema,
    description: z.string().max(300).optional(),
  })
  .passthrough()

/** The payload JSON Schema: an object whose properties are all scalars. */
export const AddonEventPayloadSchemaSchema = z
  .object({
    type: z.literal('object'),
    properties: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/), PropertySchema),
    required: z.array(z.string()).optional(),
  })
  .passthrough()
  .refine((s) => JSON.stringify(s).length <= MAX_ADDON_EVENT_SCHEMA_BYTES, {
    message: `payload schema over ${MAX_ADDON_EVENT_SCHEMA_BYTES} bytes`,
  })
export type AddonEventPayloadJsonSchema = z.infer<typeof AddonEventPayloadSchemaSchema>

function isGroup(value: string): value is EventCategoryGroup {
  return EVENT_CATEGORY_GROUPS.some((g) => g === value)
}

/** One declared kind, as it travels on the handshake. */
export const AddonEventKindSchema = z.object({
  kind: z.string().regex(ADDON_EVENT_KIND_PATTERN),
  label: PhraseSchema,
  description: PhraseSchema.optional(),
  group: z.string().refine(isGroup, { message: 'unknown event group' }),
  noise: z.boolean(),
  payload: AddonEventPayloadSchemaSchema,
  /** The payload property that names the SUBJECT of an event (planning#907). */
  snoozeKey: z.string().optional(),
  /** The notification category an event of this kind is delivered under; absent means `system` (planning#1042). */
  category: NotificationCategorySchema.optional(),
})

export interface AddonEventKind {
  readonly kind: string
  readonly label: Phrase
  readonly description?: Phrase
  readonly group: EventCategoryGroup
  readonly noise: boolean
  readonly payload: AddonEventPayloadJsonSchema
  /**
   * The payload property that names the SUBJECT of an event (a series, a
   * person): a notification's snooze buttons then silence that one value, not
   * the whole rule. Must name a declared payload property.
   */
  readonly snoozeKey?: string
  /** The notification category an event of this kind is delivered under; absent means `system`. */
  readonly category?: NotificationCategory
}

/** Why a declaration's `snoozeKey` is refused, or null when it is fine (or absent). */
export function snoozeKeyProblem(kind: {
  readonly payload: AddonEventPayloadJsonSchema
  readonly snoozeKey?: string
}): string | null {
  if (kind.snoozeKey === undefined) return null
  return Object.hasOwn(kind.payload.properties, kind.snoozeKey)
    ? null
    : `snoozeKey "${kind.snoozeKey}" is not a declared payload property`
}

/** What the hub tells a reader: one row per declared kind, with its owner. */
export interface ListedAddonEventKind extends AddonEventKind {
  readonly addonId: string
  /** `<addonId>/<kind>` */
  readonly id: string
  readonly nodeId: string
}

/** At most this many subject ids on one event: an emitter with more emits more events. */
export const ADDON_EVENT_MAX_SUBJECT_IDS = 500

/**
 * What an event is ABOUT, by the emitting addon's own ids (planning#1589). Beside the payload and
 * never in it: a payload property is a template variable and a rule's filter, an id is neither.
 * A rule's notification asks the emitting addon who may see all of them
 * (`notification-audience.whoMaySee`).
 */
export const AddonEventSubjectSchema = z.object({
  ids: z.array(z.string().min(1).max(200)).min(1).max(ADDON_EVENT_MAX_SUBJECT_IDS),
})
export type AddonEventSubject = z.infer<typeof AddonEventSubjectSchema>

/**
 * The subject ids of an event's data: undefined when it states none, and an EMPTY list when it
 * states one that does not parse, which a reader must take as "nobody may see it".
 */
export function addonEventSubjectIds(
  data: Readonly<Record<string, unknown>>,
): readonly string[] | undefined {
  if (data['subject'] === undefined) return undefined
  const parsed = AddonEventSubjectSchema.safeParse(data['subject'])
  return parsed.success ? parsed.data.ids : []
}

/** The `data` of an `addon.event` event. */
export interface AddonEventData extends Record<string, unknown> {
  readonly kind: string
  readonly payload: Record<string, string | number | boolean>
  /** The label as declared when the event was emitted. */
  readonly label: Phrase
  readonly noise: boolean
  readonly subject?: AddonEventSubject
}

/** `<addonId>/<kind>` — the id a rule stores and the picker shows. */
export function qualifyAddonEventKind(addonId: string, kind: string): string {
  return `${addonId}/${kind}`
}

/** Split a qualified id; null when it is not one. */
export function splitAddonEventKindId(id: string): { addonId: string; kind: string } | null {
  const at = id.lastIndexOf('/')
  if (at <= 0 || at === id.length - 1) return null
  return { addonId: id.slice(0, at), kind: id.slice(at + 1) }
}

/** Declaration of one kind, in code. */
export interface AddonEventSpec<S extends z.ZodObject = z.ZodObject> {
  readonly label: Phrase
  readonly description?: Phrase
  readonly group: EventCategoryGroup
  readonly noise?: boolean
  readonly payload: S
  /** A payload key naming the event's SUBJECT; see {@link AddonEventKind.snoozeKey}. */
  readonly snoozeKey?: string
  /** The notification category an event of this kind is delivered under; absent means `system`. */
  readonly category?: NotificationCategory
}

/** A declared kind: its name, the Zod payload schema that guards every emit and the wire declaration. */
export interface DefinedAddonEvent<S extends z.ZodObject = z.ZodObject> {
  readonly kind: string
  readonly schema: S
  readonly declaration: AddonEventKind
}

/** Why a declaration is refused: thrown at definition time, so a bad one never ships. */
export class AddonEventDeclarationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AddonEventDeclarationError'
  }
}

/**
 * Declare the kinds of an addon. The keys are the kind names. Hand the result to
 * the addon (`eventKinds`) and to `emitAddonEvent`.
 */
export function defineAddonEvents<const T extends Readonly<Record<string, AddonEventSpec>>>(
  specs: T,
): { readonly [K in keyof T & string]: DefinedAddonEvent<T[K]['payload']> } {
  const entries = Object.entries(specs)
  if (entries.length > MAX_ADDON_EVENT_KINDS) {
    throw new AddonEventDeclarationError(`more than ${MAX_ADDON_EVENT_KINDS} event kinds`)
  }
  const out: Record<string, DefinedAddonEvent> = {}
  for (const [kind, spec] of entries) {
    const json = z.toJSONSchema(spec.payload, { unrepresentable: 'any', io: 'input' })
    const parsed = AddonEventKindSchema.safeParse({
      kind,
      label: spec.label,
      ...(spec.description === undefined ? {} : { description: spec.description }),
      group: spec.group,
      noise: spec.noise === true,
      payload: json,
      ...(spec.snoozeKey === undefined ? {} : { snoozeKey: spec.snoozeKey }),
      ...(spec.category === undefined ? {} : { category: spec.category }),
    })
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
      throw new AddonEventDeclarationError(`event kind "${kind}": ${why}`)
    }
    const keyProblem = snoozeKeyProblem(parsed.data)
    if (keyProblem !== null) {
      throw new AddonEventDeclarationError(`event kind "${kind}": ${keyProblem}`)
    }
    out[kind] = { kind, schema: spec.payload, declaration: { ...parsed.data, group: spec.group } }
  }
  // The keys are the caller's literal keys; the mapped type restates them.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- documented type boundary: `out` is built key-for-key from `specs`
  return out as { [K in keyof T & string]: DefinedAddonEvent<T[K]['payload']> }
}

/** The wire declarations of a defined set. */
export function addonEventDeclarations(
  defined: Readonly<Record<string, DefinedAddonEvent>>,
): readonly AddonEventKind[] {
  return Object.values(defined).map((d) => d.declaration)
}

/**
 * Parse the kinds off a handshake: an entry that is not a declaration is DROPPED
 * and named in `refused`; past the cap the rest is dropped too. Never throws —
 * one bad kind must not take the addon's capabilities with it.
 */
export function parseAddonEventKinds(raw: unknown): {
  readonly kinds: readonly AddonEventKind[]
  readonly refused: readonly string[]
} {
  if (raw === undefined) return { kinds: [], refused: [] }
  if (!Array.isArray(raw)) return { kinds: [], refused: ['not an array'] }
  const kinds: AddonEventKind[] = []
  const refused: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (kinds.length >= MAX_ADDON_EVENT_KINDS) {
      refused.push(`over ${MAX_ADDON_EVENT_KINDS} kinds`)
      break
    }
    const parsed = AddonEventKindSchema.safeParse(entry)
    if (!parsed.success) {
      const named: unknown =
        typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'kind') : undefined
      const name = typeof named === 'string' ? named : '(no kind)'
      refused.push(`${name}: ${parsed.error.issues[0]?.message ?? 'invalid'}`)
      continue
    }
    const keyProblem = snoozeKeyProblem(parsed.data)
    if (keyProblem !== null) {
      refused.push(`${parsed.data.kind}: ${keyProblem}`)
      continue
    }
    const secretKey = Object.keys(parsed.data.payload.properties).find(isSecretPayloadKey)
    if (secretKey !== undefined) {
      refused.push(`${parsed.data.kind}: payload key "${secretKey}" names a secret`)
      continue
    }
    if (seen.has(parsed.data.kind)) {
      refused.push(`${parsed.data.kind}: declared twice`)
      continue
    }
    seen.add(parsed.data.kind)
    kinds.push({ ...parsed.data, group: parsed.data.group })
  }
  return { kinds, refused }
}

function scalarPayload(payload: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  if (typeof payload !== 'object' || payload === null) return out
  for (const [key, value] of Object.entries(payload)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value
    }
  }
  return out
}

/**
 * Emit one declared kind through the addon's event bus. The bus the addon holds
 * (`ctx.eventBus`) validates the kind and the payload and stamps the source; the
 * event never leaves the process when either is refused.
 */
export function emitAddonEvent<S extends z.ZodObject>(
  bus: Pick<IEventBus, 'emit'>,
  event: DefinedAddonEvent<S>,
  payload: z.input<S>,
  subject?: AddonEventSubject,
): void {
  const data: AddonEventData = {
    kind: event.kind,
    payload: scalarPayload(payload),
    label: event.declaration.label,
    noise: event.declaration.noise,
    ...(subject === undefined ? {} : { subject }),
  }
  bus.emit(createEvent(EventCategory.AddonEvent, { type: 'addon', id: '' }, data))
}
