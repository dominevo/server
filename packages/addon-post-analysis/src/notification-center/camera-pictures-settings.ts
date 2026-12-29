/**
 * How the notification centre shows a device linked to several cameras, for the whole cluster
 * (D1321): what a rule that stored no choice gets, and how many cameras may be seen live.
 *
 * Stored with the owner addon's cluster settings (D986). A value that does not parse, or was never
 * written, is the default of that field alone.
 */
import { NcLinkedCameraModeSchema } from '@dominevo/types'
import { z } from 'zod'

/** The keys of the cluster store. */
export const LINKED_CAMERAS_DEFAULT_KEY = 'linkedCamerasDefault'
export const LIVE_CAMERAS_MAX_KEY = 'liveCamerasMax'

export const CameraPicturesSettingsSchema = z.object({
  linkedCamerasDefault: NcLinkedCameraModeSchema.catch('each'),
  /** A select stores its option's text; a caller of the API may store the number. */
  liveCamerasMax: z
    .preprocess(
      (v) => (typeof v === 'string' ? Number(v) : v),
      z.union([z.literal(1), z.literal(2)]),
    )
    .catch(2),
})
export type CameraPicturesSettings = z.infer<typeof CameraPicturesSettingsSchema>

export const CAMERA_PICTURES_DEFAULTS: CameraPicturesSettings = {
  linkedCamerasDefault: 'each',
  liveCamerasMax: 2,
}

/** The settings from the raw cluster store. */
export function cameraPicturesFromStore(
  store: Readonly<Record<string, unknown>>,
): CameraPicturesSettings {
  return CameraPicturesSettingsSchema.parse({
    linkedCamerasDefault: store[LINKED_CAMERAS_DEFAULT_KEY],
    liveCamerasMax: store[LIVE_CAMERAS_MAX_KEY],
  })
}
