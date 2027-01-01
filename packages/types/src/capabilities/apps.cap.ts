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

const KeyFingerprint = z.string().regex(/^[0-9a-f]{64}$/)

/**
 * The key the hub accepted for the author of a package that is not signed by this project. Written
 * by the hub only. A shell holds the signature of a build against `acceptedKey`.
 */
export const AppAuthorSchema = z.object({
  /** The 32 bytes of the accepted Ed25519 public key, base64. */
  acceptedKey: z.base64().length(44),
  /** sha256 of those 32 bytes, lowercase hex. */
  fingerprint: KeyFingerprint,
  /** The installed version is signed with this other key, which nobody accepted yet. */
  pendingFingerprint: KeyFingerprint.optional(),
})
export type AppAuthor = z.infer<typeof AppAuthorSchema>

/** How the hub came to accept an author's key. */
export const AppAuthorKeyHowSchema = z.enum(['first-install', 'handover', 'administrator'])
export type AppAuthorKeyHow = z.infer<typeof AppAuthorKeyHowSchema>

/** What the hub remembers of one package's author. It outlives the package: removing it forgets nothing. */
export const AppAuthorKeyRecordSchema = z.object({
  packageName: z.string().min(1),
  /** The accepted Ed25519 public key, base64 of 32 bytes. */
  publicKey: z.base64().length(44),
  fingerprint: KeyFingerprint,
  /** Epoch ms the key was accepted. */
  since: z.number(),
  how: AppAuthorKeyHowSchema,
  /** A key that signed an installed build, proven by that signature, and that nobody accepted yet. */
  pending: z
    .object({
      publicKey: z.base64().length(44),
      fingerprint: KeyFingerprint,
      seenAt: z.number(),
      /** Why no handover led to it. */
      reason: z.string(),
    })
    .optional(),
})
export type AppAuthorKeyRecord = z.infer<typeof AppAuthorKeyRecordSchema>

/** The answer to an administrator's accept or forget. */
export const AppAuthorKeyChangeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(['no-key-remembered', 'nothing-pending', 'another-key-pending', 'not-stored']),
  }),
])
export type AppAuthorKeyChange = z.infer<typeof AppAuthorKeyChangeSchema>

/** One app as the shell receives it: the declaration, stamped with its provider. */
export const AppInfoSchema = z.object({
  addonId: z.string(),
  /** Version of the package that owns `addonId`. Absent when the hub cannot say. */
  addonVersion: z.string().optional(),
  /** The npm name of the package that owns `addonId`: a line of the signed text. Absent when the hub cannot say. */
  packageName: z.string().optional(),
  /** Absent: the hub accepted no key for the package. */
  author: AppAuthorSchema.optional(),
  /** The hub could not read its memory of author keys: a missing `author` says nothing. */
  authorUnavailable: z.boolean().optional(),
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
    /** The key the hub remembers for the author of each package, with the one that waits, if any. */
    listAuthorKeys: method(z.object({}), z.array(AppAuthorKeyRecordSchema).readonly(), {
      auth: 'admin',
    }),
    /**
     * An administrator accepts the key that waits for a package. `fingerprint` must be the waiting
     * key's, as the administrator saw it: a key that arrived in between is not accepted by this call.
     */
    acceptAuthorKey: method(
      z.object({ packageName: z.string().min(1), fingerprint: KeyFingerprint }),
      AppAuthorKeyChangeSchema,
      { kind: 'mutation', auth: 'admin', caller: 'required' },
    ),
    /** An administrator makes the hub forget a package's key; the next signed build is a first install. */
    forgetAuthorKey: method(
      z.object({ packageName: z.string().min(1) }),
      AppAuthorKeyChangeSchema,
      {
        kind: 'mutation',
        auth: 'admin',
        caller: 'required',
      },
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
