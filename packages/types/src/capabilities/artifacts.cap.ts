import { z } from 'zod'
import { PeerBytesTicketSchema } from '../interfaces/addon-peer-bytes.js'
import {
  ARTIFACT_LINK_MAX_TTL_MS,
  ARTIFACT_LINK_MAX_USES,
  ArtifactIdSchema,
  ArtifactMimeSchema,
  ArtifactOwnerSchema,
  ArtifactPlacementSchema,
  ArtifactReadPolicySchema,
  ArtifactRowSchema,
  ArtifactStoreResultSchema,
  ArtifactTransformSchema,
} from '../artifacts/artifact.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * artifacts — the protected ARTIFACT store (planning#1259).
 *
 * The hub keeps immutable bodies (stills; in `media` placement also GIFs, clips and audio) and one row per body: its owner record, mime, size,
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
 * record holds at most sixteen artifacts.
 *
 * ## Placement (planning#1404)
 *
 * A row is `config` (the addon's own data dir, an image kept with a configuration) or `media`: a
 * body of one device on the hub's `artifacts` storage class at `<root>/<deviceId>/store/<id>`,
 * removed with the device. A media body is streamed in (never held whole), its mime is decided
 * from its first bytes, and it is served with `Range`. Nothing outside the hub ever sees a path:
 * an addon reads by id ({@link openRead}), a person by `/addon/artifacts/a/<id>`, and a third
 * party through a minted {@link mintLink}, a short-lived unguessable ticket on the public endpoint.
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
     * Take the body another addon offered over `ctx.peerBytes` and store it staged. The ticket is a
     * one-shot bearer for a body on this host: a ticket minted on another node is refused by name.
     *
     * See D613.
     */
    importTicket: method(
      z.object({
        owner: ArtifactOwnerSchema,
        read: ArtifactReadPolicySchema,
        createdBy: z.string().min(1),
        ticket: PeerBytesTicketSchema,
        /** `config` when absent. */
        placement: ArtifactPlacementSchema.optional(),
        /** The device a `media` body belongs to (0 = no camera). Required with `media`. */
        deviceId: z.number().int().nonnegative().optional(),
        /**
         * What the producer says the body is. When present the body's first bytes must agree
         * (`mime-mismatch` otherwise); a clip and an audio track both open with `ftyp`, so for
         * those this decides which of the two the row is.
         */
        mime: ArtifactMimeSchema.optional(),
        /**
         * The id {@link reserve} handed out for this body (`media` only): it is stored under that
         * id, readable by whom the reservation named. The call must name the owner that reserved it.
         * Refused `reservation-closed` when it names another owner or device, or the id was never
         * reserved, is already filled, or was given up.
         */
        reservedId: ArtifactIdSchema.optional(),
      }),
      ArtifactStoreResultSchema,
      { kind: 'mutation', auth: 'admin', timeoutMs: 30_000 },
    ),
    /**
     * Hand out the id of a `media` body that is still being made, so a message can name it now.
     * Until the body arrives ({@link importTicket} with `reservedId`) a reader the policy admits is
     * answered 425 with `readyAtMs` and `giveUpAtMs`; after `giveUpAtMs`, or {@link giveUp}, 410.
     * Anybody else is answered 404 as for any id. At most ten minutes ahead.
     */
    reserve: method(
      z.object({
        owner: ArtifactOwnerSchema,
        read: ArtifactReadPolicySchema,
        createdBy: z.string().min(1),
        /** The device the body will belong to (0 = no camera). */
        deviceId: z.number().int().nonnegative(),
        /** What the body is expected to be. */
        mime: ArtifactMimeSchema,
        /** When the body is expected, epoch ms. */
        readyAtMs: z.number().int(),
        /** When it is no longer waited for, epoch ms. */
        giveUpAtMs: z.number().int(),
      }),
      z.discriminatedUnion('ok', [
        z.object({ ok: z.literal(true), id: ArtifactIdSchema }),
        z.object({ ok: z.literal(false), reason: z.enum(['bad-window', 'device-removed']) }),
      ]),
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * The body of a reserved id will not come: its readers are answered 410 from now on. The call
     * must name the owner that reserved it.
     */
    giveUp: method(
      z.object({ id: ArtifactIdSchema, owner: ArtifactOwnerSchema }),
      z.object({ gaveUp: z.boolean() }),
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Hand an ADDON one stored body as a peer-bytes ticket: the bytes never travel on a cap method
     * and no path is revealed. A ticket is same-host and one-shot. Unknown id: `unknown`.
     *
     * See D613.
     */
    openRead: method(
      z.object({ id: z.string().min(1).max(64) }),
      z.discriminatedUnion('ok', [
        z.object({
          ok: z.literal(true),
          ticket: PeerBytesTicketSchema,
          mime: ArtifactMimeSchema,
          sizeBytes: z.number().int().positive(),
        }),
        z.object({ ok: z.literal(false), reason: z.enum(['unknown', 'unavailable']) }),
      ]),
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Mint a link a third party can fetch with no session: `<publicEndpoint>/addon/artifacts/t/<ticket>`.
     * The ticket is 128 random bits shown once; only its SHA-256 is kept. It lives at most 24 h,
     * serves at most 20 reads (a read is EVERY GET that streams body bytes, a `Range` too; a HEAD is
     * free) and dies with its artifact. A player that seeks issues several GETs: mint with `maxUses`
     * above 1 for one (a still or a download needs 1-2; a clip a player scrubs, 5-10). `w` on the link is the same `?w=` width a reader
     * may append. Only the artifact's creator or an administrator mints; the answer for a stranger
     * and an unknown id is the same `unknown`.
     */
    mintLink: method(
      z.object({
        id: z.string().min(1).max(64),
        /** Defaults to one hour; at most 24 h. */
        ttlMs: z.number().int().positive().max(ARTIFACT_LINK_MAX_TTL_MS).optional(),
        /** Defaults to one; at most 20. */
        maxUses: z.number().int().positive().max(ARTIFACT_LINK_MAX_USES).optional(),
      }),
      z.discriminatedUnion('ok', [
        z.object({
          ok: z.literal(true),
          url: z.string(),
          expiresAt: z.number(),
          maxUses: z.number().int().positive(),
        }),
        z.object({ ok: z.literal(false), reason: z.enum(['unknown', 'no-public-endpoint']) }),
      ]),
      { kind: 'mutation', auth: 'protected', caller: 'required', systemCaller: true },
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
