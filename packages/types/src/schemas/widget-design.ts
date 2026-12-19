/**
 * `WidgetDesign` v1 (planning#1353): a widget is DATA — a closed template, the values it
 * binds, a palette role, a unit override, a gauge range and a tap — drawn by one native host.
 * The hub sends no code. A user's list is stored as the `viewer.widgets` account preference
 * namespace (D894); the hub keeps the value opaque, this schema is the contract the viewer
 * validates against.
 */
import { z } from 'zod'
import { DeviceValueOptionSchema } from '../capabilities/device-search.js'
import { PALETTE_ENTRY_IDS } from '../catalogs/palette-entries.js'
import { HERO_TONES } from '../device/hero/hero-state.js'
import { IconKeySchema } from '../device/icon-catalog.js'
import { TileKindSchema } from '../device/tile/tile-vocabulary.js'

/** The account preference namespace holding a user's `WidgetDesignList`. */
export const WIDGETS_PREFERENCE_NAMESPACE = 'viewer.widgets'

/** One `deviceTiles.readValues` call reads at most this many items; a design never binds more. */
export const WIDGET_VALUE_BATCH_MAX = 32

export const WIDGET_FAMILIES = [
  'small',
  'medium',
  'accessoryCircular',
  'accessoryRectangular',
  'accessoryInline',
  'accessoryCorner',
] as const
export const WidgetFamilySchema = z.enum(WIDGET_FAMILIES)
export type WidgetFamily = z.infer<typeof WidgetFamilySchema>

export const WIDGET_TEMPLATES = [
  'device-state',
  'value',
  'gauge',
  'camera-snapshot',
  'multi',
] as const
export const WidgetTemplateSchema = z.enum(WIDGET_TEMPLATES)
export type WidgetTemplate = z.infer<typeof WidgetTemplateSchema>

export const WIDGET_TAPS = [
  'open-device',
  'open-camera-live',
  'open-app',
  'primary-action',
] as const
export const WidgetTapSchema = z.enum(WIDGET_TAPS)
export type WidgetTap = z.infer<typeof WidgetTapSchema>

/** The picked value the source selector produces: a device, optionally one cap field of it. */
export const WidgetBindingSchema = z.object({
  key: z.string().min(1).max(64),
  deviceId: z.number().int().nonnegative(),
  cap: DeviceValueOptionSchema.shape.cap.optional(),
  path: DeviceValueOptionSchema.shape.path.optional(),
  /** The caption of this value: one row of a multi widget. */
  label: z.string().min(1).max(64).optional(),
})
export type WidgetBinding = z.infer<typeof WidgetBindingSchema>

/** One end of a gauge: a number, or the live value of a device. */
export const WidgetRangeEndSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fixed'), value: z.number() }),
  z.object({ kind: z.literal('device'), binding: WidgetBindingSchema }),
])
export type WidgetRangeEnd = z.infer<typeof WidgetRangeEndSchema>

export const WidgetDesignSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  families: z.array(WidgetFamilySchema).min(1).max(WIDGET_FAMILIES.length),
  template: WidgetTemplateSchema,
  bindings: z.array(WidgetBindingSchema).max(WIDGET_VALUE_BATCH_MAX),
  style: z
    .object({
      colorRole: z.enum(PALETTE_ENTRY_IDS).optional(),
      /** A state tone (danger, muted…), the hero vocabulary; separate from the palette entry above. */
      tone: z.enum(HERO_TONES).optional(),
      category: TileKindSchema.optional(),
      icon: IconKeySchema.optional(),
    })
    .optional(),
  /** Overrides; absent = the device display setting, else the role defaults. */
  format: z
    .object({
      unit: z.string().min(1).optional(),
      precision: z.number().int().min(0).max(10).optional(),
    })
    .optional(),
  range: z
    .object({ min: WidgetRangeEndSchema.optional(), max: WidgetRangeEndSchema.optional() })
    .optional(),
  tap: WidgetTapSchema.optional(),
})
export type WidgetDesign = z.infer<typeof WidgetDesignSchema>

/** The value of the `viewer.widgets` namespace. */
export const WidgetDesignListSchema = z.object({ designs: z.array(WidgetDesignSchema).max(64) })
export type WidgetDesignList = z.infer<typeof WidgetDesignListSchema>

/** How many designs the hub-wide library holds. A publish over it is refused `limit`. */
export const WIDGET_LIBRARY_MAX = 200

/**
 * A design a user shared with the system. Importing one makes a COPY in the importer's own
 * `viewer.widgets`: the entry is data only, never a live reference, and its bindings are read
 * with the importer's credential like any other design.
 */
export const SharedWidgetDesignSchema = z.object({
  /** The library's own id (server minted); NOT the design's `id`, which is the author's local one. */
  id: z.string().min(1).max(64),
  design: WidgetDesignSchema,
  authorId: z.string().min(1),
  authorName: z.string(),
  /** Epoch ms of the publish (or of the last replace). */
  publishedAt: z.number().int().nonnegative(),
})
export type SharedWidgetDesign = z.infer<typeof SharedWidgetDesignSchema>
