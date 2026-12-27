import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { AppDeclarationSchema } from './app-source.cap.js'
import { NotificationFaceSchema } from './notification-output.cap.js'
import { CatalogLangSchema } from '../i18n/translation.js'

/**
 * `apps` — hub singleton aggregator over `app-source`. The shell reads the apps
 * it may offer here (D1096). `listApps` is filtered by the caller's role.
 */

/** What the hub read of one file it serves (D1297). */
export const AppAssetDigestSchema = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().positive(),
})
export type AppAssetDigest = z.infer<typeof AppAssetDigestSchema>

/** One app as the shell receives it: the declaration, stamped with its provider. */
export const AppInfoSchema = z.object({
  addonId: z.string(),
  /** Version of the package that owns `addonId`. Absent when the hub cannot say. */
  addonVersion: z.string().optional(),
  app: AppDeclarationSchema,
  /**
   * The digest of every file the entry names, keyed by the asset path exactly as the entry spells
   * it. Written by the hub only. A missing key: the hub could not read that file. Absent: the entry
   * names no file the hub serves, or is malformed.
   */
  assets: z.record(z.string(), AppAssetDigestSchema).optional(),
})
export type AppInfo = z.infer<typeof AppInfoSchema>

/** A badge count that could not be measured is `null`, never `0` (D393). */
export const AppNavBadgeSchema = z.object({
  count: z.number().nullable(),
  tone: z.enum(['neutral', 'info', 'warning', 'danger']),
})
export type AppNavBadge = z.infer<typeof AppNavBadgeSchema>

export const appsCapability = {
  name: 'apps',
  scope: 'system',
  mode: 'singleton',
  methods: {
    listApps: method(z.object({}), z.array(AppInfoSchema).readonly(), {
      auth: 'protected',
      caller: 'required',
      role: 'baseline',
    }),
    /**
     * What a notification of that addon wears when it goes straight to a phone: the name and the
     * icon of the app the addon declares, the image kept as an artifact the phone can fetch.
     * `appId` picks one when the addon declares several. `null` = it declares none.
     */
    faceOf: method(
      z.object({
        addonId: z.string().min(1),
        appId: z.string().optional(),
        /** The language of the name; English when absent. */
        language: CatalogLangSchema.optional(),
      }),
      NotificationFaceSchema.nullable(),
      { auth: 'admin' },
    ),
    getNavBadges: method(z.object({ appId: z.string() }), z.record(z.string(), AppNavBadgeSchema), {
      auth: 'protected',
      caller: 'required',
      systemCaller: true,
      role: 'baseline',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.UI_PLUMBING },
} as const satisfies CapabilityDefinition

export type IAppsAggregatorProvider = InferProvider<typeof appsCapability>
