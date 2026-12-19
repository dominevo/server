/**
 * The walkie-talkie plane between household devices (planning#1305, contract v1).
 *
 * Half duplex, one floor per target, always through the hub. A sender opens
 * `WS <plane>/walkie/<sessionId>/send`; each receiver is woken by a push that carries a sealed
 * {@link WalkieWake} and opens `WS <plane>/walkie/<sessionId>/listen?lt=<listenToken>`.
 *
 * - A BINARY message is one 20 ms G.711 µ-law 8 kHz mono frame: {@link WALKIE_FRAME_BYTES} bytes,
 *   no header.
 * - A TEXT message is JSON control ({@link WalkieControlSchema}): the sender says `end`; the hub
 *   greets a listener with `hello`, replays up to {@link WALKIE_REPLAY_MAX_FRAMES} frames, streams
 *   live and closes with `ended`.
 * - The first frame may take up to {@link WALKIE_ATTACH_MS}; after it, no frame for {@link WALKIE_IDLE_MS} ends the session `idle`; it lasts at most
 *   {@link WALKIE_MAX_MS} (`max`).
 */
import { z } from 'zod'

export const WALKIE_PLANE_PREFIX = 'walkie'
export const WALKIE_CODEC = 'g711-ulaw-8k'
export const WALKIE_FRAME_MS = 20
/** 8 kHz * 20 ms, one byte per µ-law sample. */
export const WALKIE_FRAME_BYTES = 160
export const WALKIE_REPLAY_MAX_FRAMES = 150
/** How long a session waits for the sender's FIRST frame (the wake and the connect take time) before the idle rule applies. */
export const WALKIE_ATTACH_MS = 10_000
export const WALKIE_IDLE_MS = 3_000
export const WALKIE_MAX_MS = 60_000

/** Why a `walkieStart` was not granted. */
export const WALKIE_REFUSALS = ['busy', 'unavailable', 'no-target', 'no-transport'] as const
export const WalkieRefusalSchema = z.enum(WALKIE_REFUSALS)
export type WalkieRefusal = z.infer<typeof WalkieRefusalSchema>

/** Why one device cannot be woken: its own do-not-disturb, or no push path to it. */
export const WALKIE_UNAVAILABLE_REASONS = ['dnd', 'no-transport'] as const
export const WalkieUnavailableReasonSchema = z.enum(WALKIE_UNAVAILABLE_REASONS)
export type WalkieUnavailableReason = z.infer<typeof WalkieUnavailableReasonSchema>

/** Why one device was left out of a wake: unavailable (above), or the relay's walkie budget ran out. */
export const WALKIE_SKIP_REASONS = ['dnd', 'no-transport', 'rate-limited'] as const
export const WalkieSkipReasonSchema = z.enum(WALKIE_SKIP_REASONS)
export type WalkieSkipReason = z.infer<typeof WalkieSkipReasonSchema>

/** Why a session ended. */
export const WALKIE_END_REASONS = ['released', 'idle', 'max', 'revoked'] as const
export const WalkieEndReasonSchema = z.enum(WALKIE_END_REASONS)
export type WalkieEndReason = z.infer<typeof WalkieEndReasonSchema>

const WalkieCallerSchema = z.object({
  deviceId: z.number().int().positive(),
  installationId: z.string().min(1).max(128),
})

export const WalkieTargetsInputSchema = WalkieCallerSchema
export type WalkieTargetsInput = z.infer<typeof WalkieTargetsInputSchema>

/** What a household device is: a phone, or a watch paired to one. */
export const WALKIE_DEVICE_FORMS = ['phone', 'watch'] as const
export const WalkieDeviceFormSchema = z.enum(WALKIE_DEVICE_FORMS)
export type WalkieDeviceForm = z.infer<typeof WalkieDeviceFormSchema>

/**
 * Why a camera cannot be talked to right now. Only `offline` is listed today (a camera without an
 * `intercom` binding is left out, not shown as unavailable); `no-talk` is reserved for a client
 * that wants the whole list.
 */
export const WALKIE_TALK_UNAVAILABLE_REASONS = ['offline', 'no-talk'] as const
export const WalkieTalkUnavailableReasonSchema = z.enum(WALKIE_TALK_UNAVAILABLE_REASONS)
export type WalkieTalkUnavailableReason = z.infer<typeof WalkieTalkUnavailableReasonSchema>

/** A camera the caller may view and can talk to through its `intercom` capability. */
export const WalkieTalkTargetSchema = z.object({
  deviceId: z.number().int().positive(),
  name: z.string(),
  kind: z.literal('camera'),
  available: z.boolean(),
  reason: WalkieTalkUnavailableReasonSchema.optional(),
})
export type WalkieTalkTarget = z.infer<typeof WalkieTalkTargetSchema>

export const WalkieTargetDeviceSchema = z.object({
  deviceId: z.number().int().positive(),
  name: z.string(),
  form: WalkieDeviceFormSchema,
  ownerName: z.string(),
  available: z.boolean(),
  reason: WalkieUnavailableReasonSchema.optional(),
})
export type WalkieTargetDevice = z.infer<typeof WalkieTargetDeviceSchema>

export const WalkieTargetGroupSchema = z.object({
  groupId: z.string().min(1),
  name: z.string(),
  memberCount: z.number().int().nonnegative(),
})
export type WalkieTargetGroup = z.infer<typeof WalkieTargetGroupSchema>

export const WalkieTargetsResultSchema = z.object({
  devices: z.array(WalkieTargetDeviceSchema),
  groups: z.array(WalkieTargetGroupSchema),
  /** The cameras the caller may view that have an `intercom`. */
  talk: z.array(WalkieTalkTargetSchema),
  /** The caller's own do-not-disturb, read back. */
  dnd: z.boolean(),
})
export type WalkieTargetsResult = z.infer<typeof WalkieTargetsResultSchema>

export const WalkieTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('device'), deviceId: z.number().int().positive() }),
  z.object({ kind: z.literal('group'), groupId: z.string().min(1) }),
])
export type WalkieTarget = z.infer<typeof WalkieTargetSchema>

export const WalkieStartInputSchema = WalkieCallerSchema.extend({ target: WalkieTargetSchema })
export type WalkieStartInput = z.infer<typeof WalkieStartInputSchema>

export const WalkieSkipSchema = z.object({
  deviceId: z.number().int().positive(),
  reason: WalkieSkipReasonSchema,
})
export type WalkieSkip = z.infer<typeof WalkieSkipSchema>

export const WalkieStartResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    sessionId: z.string().min(1),
    sendUrl: z.string().min(1),
    codec: z.literal(WALKIE_CODEC),
    frameMs: z.literal(WALKIE_FRAME_MS),
    woken: z.number().int().nonnegative(),
    skipped: z.array(WalkieSkipSchema),
  }),
  z.object({ ok: z.literal(false), refused: WalkieRefusalSchema }),
])
export type WalkieStartResult = z.infer<typeof WalkieStartResultSchema>

export const WalkieReleaseInputSchema = WalkieCallerSchema.extend({
  sessionId: z.string().min(1),
})
export type WalkieReleaseInput = z.infer<typeof WalkieReleaseInputSchema>

export const WalkieSetDndInputSchema = WalkieCallerSchema.extend({ dnd: z.boolean() })
export type WalkieSetDndInput = z.infer<typeof WalkieSetDndInputSchema>

export const WalkieOkSchema = z.object({ ok: z.literal(true) })
export type WalkieOk = z.infer<typeof WalkieOkSchema>

const WalkieFromSchema = z.object({
  deviceId: z.number().int().positive(),
  name: z.string(),
})

/** The plaintext sealed in a wake push (`{ e, n, f }`, `n` = sessionId). */
export const WalkieWakeSchema = z.object({
  v: z.literal(1),
  kind: z.literal('walkie'),
  sessionId: z.string().min(1),
  from: WalkieFromSchema,
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('device') }),
    z.object({ kind: z.literal('group'), groupId: z.string().min(1), name: z.string() }),
  ]),
  listenUrl: z.string().min(1),
  listenToken: z.string().min(1),
  codec: z.literal(WALKIE_CODEC),
  frameMs: z.literal(WALKIE_FRAME_MS),
  /** Epoch ms. */
  startedAt: z.number().int(),
})
export type WalkieWake = z.infer<typeof WalkieWakeSchema>

/** The JSON control messages of both sockets. */
export const WalkieControlSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('end') }),
  z.object({
    t: z.literal('hello'),
    codec: z.literal(WALKIE_CODEC),
    frameMs: z.literal(WALKIE_FRAME_MS),
    replay: z.number().int().nonnegative(),
    from: WalkieFromSchema,
  }),
  z.object({ t: z.literal('ended'), reason: WalkieEndReasonSchema }),
])
export type WalkieControl = z.infer<typeof WalkieControlSchema>
