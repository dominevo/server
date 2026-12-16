import { z } from 'zod'
import { PeerBytesTicketSchema } from '../interfaces/addon-peer-bytes.js'
import {
  ArtifactIdSchema,
  ArtifactOwnerSchema,
  ArtifactReadPolicySchema,
  ArtifactRowSchema,
  ArtifactStoreResultSchema,
  ArtifactTransformSchema,
} from '../artifacts/artifact.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * artifacts — the protected ARTIFACT store (planning#1259).
 *
 * The hub keeps immutable bodies (images) and one row per body: its owner record, mime, size,
 * sha256, read policy and a `staged | committed` state. Bytes are read through ONE route,
 * `GET /addon/artifacts/a/<id>`, by an administrator, by anyone the row's read policy admits
 * (`signed-in`: any authenticated principal holding the id, a phone's device credential
 * included; `users`: only those users), and answered 404 `unknown` for an id that does not exist,
 * is malformed or is not allowed alike. A body never changes: a new crop is a new id.
 *
 * ## Who may call, who may change
 *
 * The writing methods ({@link openUpload}, {@link importUrl}, {@link derive}, {@link setOwned})
 * are open to any signed-in person and an addon alike: the hub stamps the caller (`userId`,
 * `isAdmin`) from the verified session, never from a field the caller supplies, and an addon's own
 * call (it holds no session) is served as the system administrator. An artifact records its
 * creator (`createdBy`, the ticket's person or the caller), and changing or deleting it is
 * allowed only to that creator or an administrator: another person's `setOwned` neither commits
 * nor deletes it (it is `skipped`), and `derive` from it is refused `not-yours`. A device
 * credential only reads. {@link importTicket}, {@link describe} and {@link listOwned} stay
 * `admin`: they are for addons.
 *
 * ## The owner is claimed, not proven
 *
 * A cap provider learns who called as a {@link CapCaller} (`userId`, `isAdmin`, …) and never WHICH
 * ADDON: addon-to-addon calls carry no addon identity (`docs/architecture/transport.md`: tRPC auth
 * is not a boundary between addons). `owner.addonId` is therefore the caller's own statement,
 * trusted in the cluster like every other cross-addon argument. It scopes the lifecycle
 * ({@link setOwned} deletes only the named owner record's artifacts) and nothing else: reading is
 * decided by the row's read policy, never by the owner.
 *
 * ## Lifecycle
 *
 * A body enters `staged`. {@link setOwned} commits the ids it lists and deletes every OTHER
 * artifact of that owner record; a staged body nobody commits is swept after an hour. An owner
 * record holds at most eight artifacts.
 */
export const artifactsCapability = {
  name: 'artifacts',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * Hand out a one-shot upload ticket (60 s) for one person: `PUT /addon/artifacts/a/upload/<ticket>`
     * with the raw image as the body, by that person's session (never a device credential), stores
     * a staged artifact for `owner` and answers its row.
     */
    openUpload: method(
      z.object({
        owner: ArtifactOwnerSchema,
        read: ArtifactReadPolicySchema,
        /**
         * The person who will upload; the ticket is refused to anyone else. A non-admin caller is
         * always its own uploader whatever this says; an administrator or an addon names the
         * person (and is refused `user-required` when it names none).
         */
        userId: z.string().min(1).optional(),
      }),
      z.discriminatedUnion('ok', [
        z.object({
          ok: z.literal(true),
          ticket: z.string(),
          /** The path under the hub, relative to `/addon/artifacts/a/`. */
          path: z.string(),
          expiresAt: z.number(),
        }),
        z.object({
          ok: z.literal(false),
          reason: z.enum(['too-many-for-owner', 'user-required', 'not-yours']),
        }),
      ]),
      { kind: 'mutation', auth: 'protected', caller: 'required', systemCaller: true },
    ),
    /**
     * Fetch an image from an https URL and store it staged. Only https, to a public address:
     * loopback, private, link-local, shared (CGNAT) and metadata ranges are refused, at most three
     * redirects are followed and each hop is judged again, 10 s, 5 MB, `image/*` only. The URL is
     * never stored.
     */
    importUrl: method(
      z.object({
        owner: ArtifactOwnerSchema,
        read: ArtifactReadPolicySchema,
        url: z.string().min(1).max(2048),
      }),
      ArtifactStoreResultSchema,
      {
        kind: 'mutation',
        auth: 'protected',
        caller: 'required',
        systemCaller: true,
        timeoutMs: 30_000,
      },
    ),
    /**
     * Take the body another addon offered over `ctx.peerBytes` (D613) and store it staged. The
     * ticket is a one-shot bearer for a body on this host: a ticket minted on another node is
     * refused by name.
     */
    importTicket: method(
      z.object({
        owner: ArtifactOwnerSchema,
        read: ArtifactReadPolicySchema,
        createdBy: z.string().min(1),
        ticket: PeerBytesTicketSchema,
      }),
      ArtifactStoreResultSchema,
      { kind: 'mutation', auth: 'admin', timeoutMs: 30_000 },
    ),
    /**
     * Cut a NEW artifact from a stored one (a square PNG of a crop). The source is untouched; the
     * result is staged, under the source's owner and read policy unless `read` says otherwise.
     */
    derive: method(
      z.object({
        sourceId: ArtifactIdSchema,
        transform: ArtifactTransformSchema,
        read: ArtifactReadPolicySchema.optional(),
      }),
      ArtifactStoreResultSchema,
      {
        kind: 'mutation',
        auth: 'protected',
        caller: 'required',
        systemCaller: true,
        timeoutMs: 30_000,
      },
    ),
    /** The row of one artifact, or null for an unknown or malformed id. */
    describe: method(z.object({ id: z.string().min(1).max(64) }), ArtifactRowSchema.nullable(), {
      kind: 'query',
      auth: 'admin',
    }),
    /**
     * Make `ids` the artifacts of `owner`: commit those, delete every other artifact of that owner
     * record. Idempotent; an id owned by another record is skipped and never touched. A non-admin
     * caller commits and deletes only the artifacts it created: the others of that record are
     * left as they are, and a listed one of them is `skipped`.
     */
    setOwned: method(
      z.object({
        owner: ArtifactOwnerSchema,
        ids: z.array(ArtifactIdSchema).max(16),
      }),
      z.object({
        committed: z.array(ArtifactIdSchema),
        deleted: z.number().int().nonnegative(),
        /** Listed ids that do not exist or belong to another owner record. */
        skipped: z.array(z.string()),
      }),
      { kind: 'mutation', auth: 'protected', caller: 'required', systemCaller: true },
    ),
    /** Every artifact of one owner record, staged ones included. */
    listOwned: method(z.object({ owner: ArtifactOwnerSchema }), z.array(ArtifactRowSchema), {
      kind: 'query',
      auth: 'admin',
    }),
  },
  vocabulary: {
    notOperatorFacing: 'the protected byte store addons keep images in; no screen of its own',
  },
} as const satisfies CapabilityDefinition

export type IArtifactsProvider = InferProvider<typeof artifactsCapability>
