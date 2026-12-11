import { z } from 'zod'
import { SeasonSchema, SiteModesSettingsSchema, SiteModesStatusSchema } from '../time/site-modes.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * site-modes - the ONE authority on the season (summer or winter) and the holiday
 * flag (planning#1137), beside `daylight-phase`.
 *
 * Each mode is `manual` (the operator's value) or `schedule` (two MM-DD dates for
 * the season, a list of inclusive date ranges for the holiday). A manual override
 * may be set over a schedule; it holds until the next schedule boundary. Time
 * windows name a mode in their `modes` clause; holiday gates nothing unless a
 * consumer names it.
 *
 * `getModes` is the truth. A change is also published as an event
 * (`site-modes.changed`), but events are telemetry (D8): a consumer that must be
 * right reads `getModes` (at boot, on that event where it subscribes, and on its own bounded
 * re-check or at `modes.nextChangeAtMs`), never a value it kept from an event. The notification
 * centre subscribes; the scheduler engine is told by the addon; the OSD gate, the generated
 * automation code and the step-condition door re-read (the OSD with a 60 s TTL).
 *
 * Provided by the core-blocks builtin on the hub. The settings are a
 * cluster-wide singleton row.
 */
export const SiteModesOverrideInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('season'), value: SeasonSchema.nullable() }),
  z.object({ mode: z.literal('holiday'), value: z.boolean().nullable() }),
])
export type SiteModesOverrideInput = z.infer<typeof SiteModesOverrideInputSchema>

export const siteModesCapability = {
  name: 'site-modes',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The season and holiday now, what decided each, and when the next date boundary falls. */
    getModes: method(z.object({}), SiteModesStatusSchema, { role: 'baseline', auth: 'protected' }),
    /** How each mode is configured (source, schedule, any override). */
    getSettings: method(z.object({}), SiteModesSettingsSchema, {
      role: 'baseline',
      auth: 'protected',
    }),
    /** Change how the modes are decided. */
    setSettings: method(SiteModesSettingsSchema, SiteModesStatusSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * Set (or clear with null) a manual value over a SCHEDULED mode. It holds until the next
     * schedule boundary. A mode whose source is `manual` refuses it: set its value instead.
     */
    setOverride: method(SiteModesOverrideInputSchema, SiteModesStatusSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: {
    notOperatorFacing:
      'the season and holiday authority — configured in System settings, not a device action',
  },
} as const satisfies CapabilityDefinition

export type ISiteModesProvider = InferProvider<typeof siteModesCapability>
