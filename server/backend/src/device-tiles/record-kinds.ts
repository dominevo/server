/**
 * Record kinds owned by `device-tiles` (hub-resident): the hub-wide widget library
 * (planning#1388). One row per shared design; the design is stored as data, never a reference.
 */
import { GridPresetSchema, SharedWidgetDesignSchema, defineRecordKinds } from '@dominevo/types'
import { z } from 'zod'

/** One stored grid preset: the preset and the user who owns it (planning#1431). */
export const GridPresetRecordSchema = GridPresetSchema.extend({ userId: z.string().min(1) })
export type GridPresetRecord = z.infer<typeof GridPresetRecordSchema>

export const WIDGET_LIBRARY_OWNER = 'device-tiles'

export const deviceTilesRecordKinds = defineRecordKinds({
  'grid-presets': {
    schema: GridPresetRecordSchema,
    class: 'config',
    writeTrigger:
      'a user saves or deletes a grid preset (device-tiles.saveGridPreset / deleteGridPreset), or a removed device is dropped from a cell',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'owner', fields: ['userId'] }],
    retention: {
      owner: 'device-tiles',
      reason: 'a preset stays until its user deletes it',
    },
  },
  'widget-library': {
    schema: SharedWidgetDesignSchema,
    class: 'config',
    writeTrigger:
      'a user publishes, replaces or unpublishes a widget design (device-tiles.publishDesign / unpublishDesign)',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'author', fields: ['authorId'] }],
    retention: {
      owner: 'device-tiles',
      reason: 'an entry stays until its author or an administrator unpublishes it',
    },
  },
})
