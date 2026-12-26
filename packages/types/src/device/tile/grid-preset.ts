/**
 * A device grid preset (planning#1431): a per-user, hub-kept arrangement of devices on a widget
 * grid. The hub stores the cells (which device in which slot, how wide, with which label); the
 * renderer derives the level from them (span 2 draws M, span 1 the density's cell).
 */
import { z } from 'zod'

export const GRID_PRESET_FAMILIES = ['medium', 'large'] as const
export const GridPresetFamilySchema = z.enum(GRID_PRESET_FAMILIES)
export type GridPresetFamily = z.infer<typeof GridPresetFamilySchema>

export const GRID_PRESET_DENSITIES = ['extended', 'compact'] as const
export const GridPresetDensitySchema = z.enum(GRID_PRESET_DENSITIES)
export type GridPresetDensity = z.infer<typeof GridPresetDensitySchema>

/** The grid of a density x family: slots count row-major over `cols` x `rows`. */
export const GRID_PRESET_SLOTS = {
  extended: { medium: { cols: 2, rows: 1 }, large: { cols: 2, rows: 4 } },
  compact: { medium: { cols: 4, rows: 2 }, large: { cols: 4, rows: 4 } },
} as const satisfies Readonly<
  Record<GridPresetDensity, Readonly<Record<GridPresetFamily, { cols: number; rows: number }>>>
>

/** The most presets one user keeps. */
export const GRID_PRESETS_MAX = 32
export const GRID_PRESET_NAME_MAX = 64
export const GRID_PRESET_LABEL_MAX = 32

export const GridCellSchema = z.object({
  /** 0-based, row-major. */
  slot: z.number().int().min(0),
  /** Horizontal span. */
  span: z.union([z.literal(1), z.literal(2)]),
  deviceId: z.number().int().positive(),
  /** What the cell shows instead of the device name (planning#1427). */
  label: z.string().min(1).max(GRID_PRESET_LABEL_MAX).optional(),
})
export type GridCell = z.infer<typeof GridCellSchema>

const presetShape = {
  name: z.string().min(1).max(GRID_PRESET_NAME_MAX),
  /**
   * What is written above the devices; absent = nothing. In a save, `''` takes it away and an absent
   * one keeps what is stored, so an app that does not know titles does not lose one.
   */
  title: z.string().trim().max(GRID_PRESET_NAME_MAX).optional(),
  family: GridPresetFamilySchema,
  density: GridPresetDensitySchema,
  cells: z.array(GridCellSchema).max(32),
}

/** `grp_` + 22 base64url characters, minted by the hub. */
export const GridPresetIdSchema = z.string().regex(/^grp_[A-Za-z0-9_-]{22}$/)

export const GridPresetSchema = z.object({
  id: GridPresetIdSchema,
  ...presetShape,
  /** Increments on every save (and when a removed device is dropped from a cell). */
  version: z.number().int().min(1),
  /** Ms epoch of the last save. */
  updatedAt: z.number(),
})
export type GridPreset = z.infer<typeof GridPresetSchema>

/**
 * What a client saves: no `id` creates (the hub mints it), an `id` replaces the whole record and
 * `version` must equal the stored one.
 */
export const GridPresetInputSchema = z.object({
  id: GridPresetIdSchema.optional(),
  ...presetShape,
  version: z.number().int().min(1).optional(),
})
export type GridPresetInput = z.infer<typeof GridPresetInputSchema>

export const GRID_PRESET_REFUSALS = [
  'stale',
  'limit',
  'not-found',
  'slot-out-of-range',
  'span-misaligned',
  'overlap',
  'duplicate-device',
  'device-not-visible',
] as const
export const GridPresetRefusalSchema = z.enum(GRID_PRESET_REFUSALS)
export type GridPresetRefusal = z.infer<typeof GridPresetRefusalSchema>

/** The first rule a body of cells breaks, or `null`. */
export function gridPresetViolation(
  body: Pick<GridPresetInput, 'family' | 'density' | 'cells'>,
): GridPresetRefusal | null {
  const { cols, rows } = GRID_PRESET_SLOTS[body.density][body.family]
  const taken = new Set<number>()
  const devices = new Set<number>()
  for (const cell of body.cells) {
    if (cell.slot + cell.span - 1 >= cols * rows) return 'slot-out-of-range'
    if (cell.span === 2 && (cell.slot % cols) % 2 !== 0) return 'span-misaligned'
  }
  for (const cell of body.cells) {
    for (let s = cell.slot; s < cell.slot + cell.span; s += 1) {
      if (taken.has(s)) return 'overlap'
      taken.add(s)
    }
    if (devices.has(cell.deviceId)) return 'duplicate-device'
    devices.add(cell.deviceId)
  }
  return null
}

export const GridPresetListResultSchema = z.object({ presets: z.array(GridPresetSchema) })
export const GridPresetGetResultSchema = z.object({ preset: GridPresetSchema.nullable() })
export const GridPresetSaveResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), preset: GridPresetSchema }),
  z.object({
    status: z.literal('refused'),
    reason: GridPresetRefusalSchema,
    /** Set for `device-not-visible`: the slot of the first ADDED cell whose device the caller cannot view. */
    slot: z.number().int().min(0).optional(),
  }),
])
export type GridPresetSaveResult = z.infer<typeof GridPresetSaveResultSchema>
export const GridPresetDeleteResultSchema = z.object({ deleted: z.boolean() })
