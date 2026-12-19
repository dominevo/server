/**
 * Record kinds owned by `device-tiles` (hub-resident): the hub-wide widget library
 * (planning#1388). One row per shared design; the design is stored as data, never a reference.
 */
import { SharedWidgetDesignSchema, defineRecordKinds } from '@dominevo/types'

export const WIDGET_LIBRARY_OWNER = 'device-tiles'

export const deviceTilesRecordKinds = defineRecordKinds({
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
