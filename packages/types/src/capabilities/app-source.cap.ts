import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { NonEmptyString } from '../schema-parts.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * `app-source` — collection cap: every addon that offers an app in the viewer
 * shell registers a provider and lists its declarations. The hub singleton
 * `apps` (see `apps.cap.ts`) aggregates them. No app id is spelled in the
 * shell (D1096).
 */

/**
 * An i18n key with its English text. An addon declares it in English; in an answer of the hub that
 * is served per language (`apps.listApps`) `fallback` is the text in the caller's language.
 */
export const AppLabelSchema = z.object({ key: NonEmptyString, fallback: z.string() })
export type AppLabel = z.infer<typeof AppLabelSchema>

/** Names of the native modules a bundle asks its host for. */
const AppNativeModulesSchema = z.array(NonEmptyString)

/**
 * Who built a bundle: the id of the key and the Ed25519 signature over the text of
 * `appBuildSigningText` (package name, addonId, appId, version, hostApi and the sha256 of both
 * files). `keyId` is a name for a key of this project and the key's fingerprint for any other author.
 */
export const AppBuildSignatureSchema = z.object({ keyId: NonEmptyString, value: NonEmptyString })
export type AppBuildSignature = z.infer<typeof AppBuildSignatureSchema>

/**
 * One change of an author's key, signed by the key that is leaving over the text of
 * `appKeyHandoverText`. `from` is the fingerprint of that key, `publicKey` the key that takes over.
 */
export const AppKeyHandoverSchema = z.object({
  from: NonEmptyString,
  publicKey: NonEmptyString,
  signature: NonEmptyString,
})
export type AppKeyHandover = z.infer<typeof AppKeyHandoverSchema>

/** One build of an app a shell runs from a bundle the hub serves. */
const AppBuildSchema = z.object({
  /** Asset path of the bundle for iOS and Android, served at `/api/addon-assets/<addonId>/<path>`. */
  native: NonEmptyString,
  /** Asset path of the bundle for the web viewer (same source; `react-native` maps to react-native-web). */
  web: NonEmptyString,
  /** The host API the bundle was built against; the shell refuses a plugin newer than its own. */
  hostApi: z.number().int().min(1),
  /** What a person reads, and the cache key where the hub gives no digest: a new value fetches it again. */
  version: NonEmptyString,
  nativeModules: AppNativeModulesSchema.optional(),
  signature: AppBuildSignatureSchema.optional(),
  /** An author's own key, 32 bytes in base64. A build signed with a key of this project names none. */
  publicKey: NonEmptyString.optional(),
  /** Every change of the author's key, oldest first, so that a hub that skipped releases can follow. */
  handovers: z.array(AppKeyHandoverSchema).optional(),
})

/** A second build of the same app, for whoever turned beta on. Absent when it equals the stable one. */
export const AppBetaBuildSchema = AppBuildSchema
export type AppBetaBuild = z.infer<typeof AppBetaBuildSchema>

/**
 * An app that has no stable build yet. Exact on purpose: half a stable build beside the beta is a
 * mistake, not an app with only a beta. A shell that knows no beta drops this one app of the list.
 */
const BetaOnlyPluginEntrySchema = z.strictObject({
  kind: z.literal('rn-plugin'),
  beta: AppBetaBuildSchema,
})

/** How the shell opens the app. */
export const AppEntrySchema = z.union([
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('native'), route: z.string() }),
    z.object({
      kind: z.literal('web'),
      /** Hub-relative path; the shell prefixes the mount (D373). */
      path: z.string(),
      auth: z.enum(['session-cookie', 'handoff']),
    }),
    z.object({ kind: z.literal('addon-page'), pageId: z.string() }),
    AppBuildSchema.extend({
      /** The fields beside `beta` are the stable build. */
      kind: z.literal('rn-plugin'),
      beta: AppBetaBuildSchema.optional(),
    }),
  ]),
  BetaOnlyPluginEntrySchema,
])
export type AppEntry = z.infer<typeof AppEntrySchema>
/** An app a shell runs from a bundle, with a stable build, a beta, or both. */
export type AppPluginEntry = Extract<AppEntry, { readonly kind: 'rn-plugin' }>

/**
 * Where the app can be reached from. `lan-only` and `node` are interpreted by the
 * shell (phase 4); the aggregator passes them through untouched.
 */
export const AppReachSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hub') }),
  z.object({ kind: z.literal('lan-only') }),
  z.object({ kind: z.literal('node'), nodeId: z.string() }),
])
export type AppReach = z.infer<typeof AppReachSchema>

/** The role an app is offered to. */
export const AppRoleSchema = z.enum(['admin', 'user'])
export type AppRole = z.infer<typeof AppRoleSchema>

export const AppNavItemSchema = z.object({
  id: z.string(),
  label: AppLabelSchema,
  /** A lucide icon name. */
  icon: z.string(),
  path: z.string(),
  adminOnly: z.boolean().optional(),
  keywords: z.array(z.string()).optional(),
  badgeKey: z.string().optional(),
  /** Interpreted by the shell (phase 4): the item is hidden while the capability is absent. */
  requiresCapability: z.string().optional(),
})
export type AppNavItem = z.infer<typeof AppNavItemSchema>

export const AppNavSectionSchema = z.object({
  id: z.string(),
  label: AppLabelSchema.nullable(),
  items: z.array(AppNavItemSchema),
})
export type AppNavSection = z.infer<typeof AppNavSectionSchema>

/**
 * An app's icon (planning#816). `glyph` is a lucide icon name. `image` is a file
 * the PROVIDING addon ships in its package, path relative to the package root;
 * the hub serves it at `/api/addon-assets/<addonId>/<asset>` (`addonId` is the
 * provider stamped on `AppInfo`). Bytes never travel on the cap (D613).
 * `darkAsset` is an optional variant for a dark surface. A consumer falls back
 * to a glyph when the image fails to load.
 */
export const AppIconSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('glyph'), name: NonEmptyString }),
  z.object({
    kind: z.literal('image'),
    asset: NonEmptyString,
    darkAsset: NonEmptyString.optional(),
  }),
])
export type AppIcon = z.infer<typeof AppIconSchema>

export const AppDeclarationSchema = z.object({
  id: z.string(),
  label: AppLabelSchema,
  icon: AppIconSchema,
  order: z.number().optional(),
  entry: AppEntrySchema,
  reach: AppReachSchema,
  adminOnly: z.boolean(),
  /** Only these roles; `["user"]` excludes admins; absent = every role `adminOnly` allows. */
  roles: z.array(AppRoleSchema).optional(),
  /**
   * A feature (planning#921) a non-admin must hold for the app to be offered at all. Absent: the app
   * root decides. A caller whose features are unknown (a token, no person) is not offered such an app.
   */
  requiresFeature: z.string().optional(),
  /**
   * The landing-target kinds this app's landing handler accepts. A target travels as `<kind>:<value>`
   * (for example `day:2026-12-21`): the shell validates the kind against this list and the app parses
   * the value. Absent: the app accepts no landing target.
   */
  acceptsTargets: z
    .array(z.string().regex(/^[a-z][a-z0-9-]*$/))
    .readonly()
    .optional()
    .describe(
      'Landing-target kinds the app accepts; a target travels as "<kind>:<value>", the shell checks the kind and the app parses the value',
    ),
  nav: z.array(AppNavSectionSchema),
  takesSharedSearch: z.boolean(),
  settings: z.object({ label: AppLabelSchema.optional(), path: z.string() }).nullable(),
})
export type AppDeclaration = z.infer<typeof AppDeclarationSchema>

export const appSourceCapability = {
  name: 'app-source',
  scope: 'system',
  mode: 'collection',
  internal: true,
  mount: { kind: 'skip' },
  methods: {
    listApps: method(z.void(), z.array(AppDeclarationSchema).readonly(), { auth: 'admin' }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.UI_PLUMBING },
} as const satisfies CapabilityDefinition

export type IAppSourceProvider = InferProvider<typeof appSourceCapability>
