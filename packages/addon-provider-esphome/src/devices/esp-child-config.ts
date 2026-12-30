import { z } from 'zod'

/** Entity kinds a child can be built for (see `esphome-entity-spec.ts`). */
export const ESP_CHILD_KINDS = [
  'switch',
  'light',
  'cover',
  'button',
  'number-control',
  'select-control',
  'event',
  'numeric-sensor',
  'enum-sensor',
  'contact',
  'flood',
  'smoke',
  'motion',
  'binary',
  'power-meter',
] as const

/**
 * Persisted config of every ESPHome accessory child. The container stamps it at
 * spawn from the plan (`planBoard`), so a child restores without the board being
 * reachable: everything needed to register its caps is here, not in the link.
 */
export const espChildSchema = z.object({
  brokerId: z.string().min(1).describe('Board this child belongs to'),
  kind: z.enum(ESP_CHILD_KINDS),
  /** The board entity behind a one-to-one child. */
  entityId: z.string().optional(),
  /** Power meter only: field -> entity id. */
  slots: z.record(z.string(), z.string()).optional(),
  /** Per-field source unit of a power meter, keyed like `slots`. */
  slotUnits: z.record(z.string(), z.string()).optional(),
  unit: z.string().optional(),
  deviceClass: z.string().optional(),
  options: z.array(z.string()).optional(),
  min: z.number().nullable().optional(),
  max: z.number().nullable().optional(),
  step: z.number().nullable().optional(),
  eventTypes: z.array(z.string()).optional(),
  supportsBrightness: z.boolean().optional(),
  supportsPosition: z.boolean().optional(),
  supportsStop: z.boolean().optional(),
})

export type EspChildConfig = z.infer<typeof espChildSchema>
