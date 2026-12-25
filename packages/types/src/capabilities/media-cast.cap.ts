import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { MediaPlayerStateSchema } from './media-player.cap.js'

/**
 * `media-cast` — the hub plays one library item on a media-player device (a Chromecast) and keeps
 * the starting user's watch progress while it plays. A hub-placed singleton owned by
 * `addon-media-library`.
 *
 * A session lives in memory only: it follows the receiver's `media-player` slice, writes the
 * STARTING user's progress (never the caller of a later read) and ends when the receiver stops
 * showing this item. A hub that restarts loses its sessions and writes nothing for them.
 *
 * Every method is the `media` viewer feature, gated like `getPlaybackLinks`: the caller comes
 * from the session, and a user lists and controls only their own sessions (an admin all).
 */

/** Why the receiver cannot play the file as it is, from the probe against what it accepts. */
export const CAST_REFUSALS = [
  'unknown-probe',
  'container',
  'video-codec',
  'audio-codec',
  'resolution',
  'audio-track',
] as const
export const CastRefusalSchema = z.enum(CAST_REFUSALS)
export type CastRefusal = z.infer<typeof CastRefusalSchema>

/**
 * How a session ended. `taken-over`: the receiver now plays something else (another item or
 * another app). `load-failed`: the receiver never showed this item after the load.
 */
export const CAST_END_REASONS = [
  'stopped',
  'finished',
  'taken-over',
  'receiver-gone',
  'link-expired',
  'load-failed',
] as const
export const CastEndReasonSchema = z.enum(CAST_END_REASONS)
export type CastEndReason = z.infer<typeof CastEndReasonSchema>

export const CastSessionStateSchema = z.enum(['loading', 'playing', 'paused', 'buffering', 'ended'])
export type CastSessionState = z.infer<typeof CastSessionStateSchema>

/** A media-player device that declares what it accepts, so a file can be matched to it. */
export const CastTargetSchema = z.object({
  deviceId: z.number().int().nonnegative(),
  name: z.string(),
  /** The receiver's own state; `unknown` when its slice could not be read, or it was not read yet. */
  state: MediaPlayerStateSchema.or(z.literal('unknown')),
  /**
   * True until the hub knows for the first time how the receiver is: it was just added, or the hub
   * just started. It ends with a reading, or with `off` when the receiver does not answer.
   */
  awaitingFirstReading: z.boolean(),
  /** True while a session of this hub holds the receiver. */
  busy: z.boolean(),
  sessionId: z.string().nullable(),
})
export type CastTarget = z.infer<typeof CastTargetSchema>

export const CastSessionSchema = z.object({
  sessionId: z.string(),
  itemId: z.string(),
  deviceId: z.number().int().nonnegative(),
  /** The user who started it: the one whose progress is written. */
  userId: z.string(),
  state: CastSessionStateSchema,
  /** The last position the receiver reported. `null` until it has reported one. */
  positionMs: z.number().int().nonnegative().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  startedAt: z.number().int().nonnegative(),
  endedReason: CastEndReasonSchema.nullable(),
})
export type CastSession = z.infer<typeof CastSessionSchema>

export const CastStartRefusalSchema = z.union([
  CastRefusalSchema,
  z.enum(['no-lan-origin', 'busy', 'not-found', 'receiver-unavailable']),
])
export type CastStartRefusal = z.infer<typeof CastStartRefusalSchema>

export const CastStartResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), session: CastSessionSchema }),
  z.object({ ok: z.literal(false), reason: CastStartRefusalSchema }),
])
export type CastStartResult = z.infer<typeof CastStartResultSchema>

export const mediaCastCapability = {
  name: 'media-cast',
  scope: 'system',
  mode: 'singleton',
  // The same gate as `media-library.getPlaybackLinks`: the `media.library` viewer feature (D921).
  role: { feature: 'media.library' },
  methods: {
    /** Media-player devices that declare the formats they accept, with whether a session holds them. */
    listTargets: method(z.object({}), z.array(CastTargetSchema).readonly(), {
      caller: 'required',
    }),
    /**
     * Play one item on a receiver, from `positionMs`. The receiver plays the file's default audio
     * stream (else the first): track selection does not exist yet, so an `audioTrackIndex` (the
     * ordinal among the audio streams) that names any other stream is refused `audio-track`.
     * `subtitleId` is a sidecar id of the item.
     * Refused, with nothing sent to the receiver: `container` / `video-codec` / `audio-codec` /
     * `resolution` / `unknown-probe` / `audio-track` (the receiver cannot play the file as it is),
     * `receiver-unavailable` (the receiver is not connected),
     * `no-lan-origin` (the hub has no http address on the LAN), `busy` (a session or foreign
     * playback holds the receiver and `takeOver` is not true), `not-found` (unknown item, not
     * visible to the caller, no file, or not a cast target).
     */
    start: method(
      z.object({
        itemId: z.string().min(1),
        deviceId: z.number().int().nonnegative(),
        positionMs: z.number().int().nonnegative(),
        audioTrackIndex: z.number().int().nonnegative().optional(),
        subtitleId: z.string().min(1).optional(),
        takeOver: z.boolean().optional(),
      }),
      CastStartResultSchema,
      { kind: 'mutation', caller: 'required' },
    ),
    /** One session: a live one, or one that ended a moment ago (its `endedReason` says why). */
    get: method(z.object({ sessionId: z.string().min(1) }), CastSessionSchema.nullable(), {
      caller: 'required',
    }),
    /** The live sessions of the caller (an admin: of everyone). */
    list: method(z.object({}), z.array(CastSessionSchema).readonly(), { caller: 'required' }),
    /** Play, pause or seek the receiver of a live session; `seek` needs `positionMs`. */
    control: method(
      z.object({
        sessionId: z.string().min(1),
        action: z.enum(['play', 'pause', 'seek']),
        positionMs: z.number().int().nonnegative().optional(),
      }),
      z.object({ ok: z.boolean() }),
      { kind: 'mutation', caller: 'required' },
    ),
    /** Stop the receiver and end the session; the answer is the last position, written as progress. */
    stop: method(
      z.object({ sessionId: z.string().min(1) }),
      z.discriminatedUnion('ok', [
        z.object({ ok: z.literal(true), positionMs: z.number().int().nonnegative().nullable() }),
        z.object({ ok: z.literal(false), reason: z.literal('not-found') }),
      ]),
      { kind: 'mutation', caller: 'required' },
    ),
  },
  vocabulary: {
    notOperatorFacing: 'casting is a viewer app surface, not a device action',
  },
} as const satisfies CapabilityDefinition

export type IMediaCastProvider = InferProvider<typeof mediaCastCapability>
