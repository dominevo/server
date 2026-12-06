import { z } from 'zod'
import { DEFAULT_BUILDER_VERSION, isBuilderVersion } from './builder-env.js'

/** The capability whose cluster settings hold the builder's: the addon's own provider cap. */
export const BUILDER_SETTINGS_CAP = 'device-provider'

export const DEFAULT_BUILDER_IDLE_MINUTES = 10

/**
 * The ESPHome Builder's settings (D1134). The version is installed beside the default and never
 * replaces it; `builderSecrets` is the content of `secrets.yaml`, kept in the keychain and written
 * to disk only while the builder runs.
 */
export const espBuilderSettingsSchema = z.object({
  builderVersion: z
    .string()
    .default(DEFAULT_BUILDER_VERSION)
    .transform((v) => (isBuilderVersion(v.trim()) ? v.trim() : DEFAULT_BUILDER_VERSION)),
  builderIdleMinutes: z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z.number().min(1).max(1440).default(DEFAULT_BUILDER_IDLE_MINUTES),
  ),
  builderSecrets: z.string().default('').meta({ secret: true }),
})

export type EspBuilderSettings = z.infer<typeof espBuilderSettingsSchema>
