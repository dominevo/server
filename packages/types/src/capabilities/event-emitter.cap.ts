import { z } from 'zod'
import {
  optionalMethod,
  type CapabilityDefinition,
  type InferProvider,
} from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'
import { readingMeta } from '../units/quantity.js'
import { EventVocabularyEntrySchema } from './event-vocabulary.js'
import { EventCategory } from '../enums/event-category.js'
import { DevicePrincipalSchema } from '../audit/device-principal.js'

/**
 * Generic stateless event emitter. Installed on a `DeviceType.EventEmitter`
 * device. Carries the device's EXACT declared event vocabulary verbatim
 * (NO normalization). Two shapes:
 *  - structured source (HA `event.*` entity) → `vocabulary` is the fixed
 *    declared set (e.g. press_short, press_long, …).
 *  - generic/legacy source (HA bus events, e.g. zha_event) → `vocabulary`
 *    is [] (open) and `lastEvent.data` carries the complex payload.
 * `vocabulary` (D1044) names each event for a person and types it for a
 * rule; `eventTypes` is its list of native tokens, kept for older readers.
 * A fire names the part of the device it came from in `sourceId` when the
 * vocabulary declares sources (a remote's buttons).
 * `seq` is monotonic so two identical events still produce distinct slice writes.
 */
export const EventFireSchema = z.object({
  deviceId: z.number(),
  eventType: z.string(),
  sourceId: z.string().optional(),
  data: z.record(z.string(), z.unknown()).nullable(),
  timestamp: z.number().meta(readingMeta('none')),
  seq: z.number().meta(readingMeta('count')),
  /** Who the device says caused it (a lock's user), when it says. */
  principal: DevicePrincipalSchema.optional(),
})
export type EventFire = z.infer<typeof EventFireSchema>

export const EventEmitterStatusSchema = z.object({
  eventTypes: z.array(z.string()),
  /**
   * Required of a provider by the type. A status written before the field
   * existed still parses, as an empty vocabulary: read it through
   * `readEventVocabulary`, which then answers with the plain tokens.
   */
  vocabulary: z.array(EventVocabularyEntrySchema).default([]),
  lastEvent: EventFireSchema.nullable(),
  eventCountSinceStart: z.number().meta(readingMeta('count')),
})
export type EventEmitterStatus = z.infer<typeof EventEmitterStatusSchema>

/** The native token of the event the kernel derives from two presses (D1150). */
export const DOUBLE_PRESS_EVENT_ID = 'double-press'
/** Window a freshly enabled opt-in starts with. */
export const DOUBLE_PRESS_DEFAULT_WINDOW_MS = 400
export const DOUBLE_PRESS_MIN_WINDOW_MS = 150
export const DOUBLE_PRESS_MAX_WINDOW_MS = 1500

/** What the device's double-press opt-in is, and what it may be set to. */
export const DoublePressOptionsSchema = z.object({
  /** False when the device declares no press to pair (an open vocabulary). */
  supported: z.boolean(),
  enabled: z.boolean(),
  windowMs: z.number().int(),
  minWindowMs: z.number().int(),
  maxWindowMs: z.number().int(),
})
export type DoublePressOptions = z.infer<typeof DoublePressOptionsSchema>

export const DoublePressSettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  windowMs: z
    .number()
    .int()
    .min(DOUBLE_PRESS_MIN_WINDOW_MS)
    .max(DOUBLE_PRESS_MAX_WINDOW_MS)
    .optional(),
})
export type DoublePressSettingsPatch = z.infer<typeof DoublePressSettingsPatchSchema>

export const eventEmitterCapability = {
  name: 'event-emitter',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.EventEmitter],
  // The double-press opt-in (D1150) is a derived form: the kernel installs both
  // methods at native-cap registration, so no provider writes one.
  deviceConfig: {
    ui: { kind: 'derived-form', builderId: 'event-double-press', tab: 'general' },
  },
  methods: {
    /** The device's double-press opt-in and its bounds. */
    getOptions: optionalMethod(z.object({ deviceId: z.number() }), DoublePressOptionsSchema),
    /** Turn the double-press synthesis on or off, or change its window. */
    setSettings: optionalMethod(
      z.object({ deviceId: z.number(), settings: DoublePressSettingsPatchSchema }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  events: {
    onEvent: {
      data: EventFireSchema,
      trigger: {
        category: EventCategory.EventEmitted,
        label: 'Fired an event',
        phrase: 'When {device} fires an event',
        icon: 'zap',
      },
    },
  },
  status: {
    schema: EventEmitterStatusSchema,
    kind: 'push',
    fieldEnums: {
      'lastEvent.eventType': { from: 'status', listKey: 'vocabulary', valueKey: 'id' },
    },
  },
  runtimeState: EventEmitterStatusSchema,

  /**
   * Runtime-state durability: **session** — `eventCountSinceStart` names its own scope.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'session',
  /**
   * History (D850): none — `eventCountSinceStart` resets with the addon, and an enum series is
   * change-only (two `single` presses would be one point). Each fire is a row of the event-fire
   * ledger device-history keeps from `EventEmitted` (D1159), read through `device-transitions`.
   */
  history: 'none',
  vocabulary: { noun: 'Event source', order: 5280 },
} as const satisfies CapabilityDefinition

export type IEventEmitterProvider = InferProvider<typeof eventEmitterCapability>
