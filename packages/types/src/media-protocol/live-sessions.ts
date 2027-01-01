/**
 * What a hub says of its connections of the live protocol (planning#1792): the open ones as they are
 * at the moment of the question, and the last that ended. It holds no ticket, no credential and no
 * address. A number that was not measured is `null`, never zero.
 */
import { z } from 'zod'
import { LiveTestReportSchema } from './live-test-report.js'

const Ms = z.number().nonnegative()
const Count = z.number().int().nonnegative()

export const LiveSessionStreamSchema = z.object({
  stream: z.number().int().positive(),
  deviceId: z.number().int().positive(),
  /** `live`, `recordings` or `clips`; `null` once it ended. */
  shows: z.string().nullable(),
  /** The quality on the wire, as the page was told last. `null`: none was said, or a file. */
  served: z.string().nullable(),
  codecPath: z.string().nullable(),
  reduced: z.string().nullable(),
  /** Of the pictures sent last. `null`: no picture was sent, or it has none. */
  codec: z.string().nullable(),
  width: Count.nullable(),
  height: Count.nullable(),
  /** Sound is sent now. `null`: nothing was said of it. */
  sound: z.boolean().nullable(),
  /** Runs begun: one, and one more for each time the source was dialled again. */
  runs: Count,
  openMs: Ms.nullable(),
  firstPictureMs: Ms.nullable(),
  pictures: Count.nullable(),
  leftOut: Count.nullable(),
  stoodStill: Count.nullable(),
  stoodStillLongestMs: Ms.nullable(),
  stoodStillReason: z.string().nullable(),
  /** Picture time handed to the carrier and not confirmed: now, and the most it was. */
  unconfirmedMs: Ms.nullable(),
  unconfirmedMaxMs: Ms.nullable(),
  /** What the page said it holds to be shown. */
  pageBufferMs: Ms.nullable(),
  soundFrames: Count.nullable(),
  soundShed: Count.nullable(),
  /** `null`: it is open. */
  ended: z.object({ reason: z.string(), detail: z.string().nullable() }).nullable(),
})
export type LiveSessionStream = z.infer<typeof LiveSessionStreamSchema>

/** Streams of one connection that are listed: the open ones, then the newest that ended. */
export const LIVE_SESSION_STREAMS_MAX = 24

export const LiveSessionConnectionSchema = z.object({
  connectionId: z.string(),
  /** A web socket is an address with TLS; a data channel a plain address at home or on the mesh. */
  carrier: z.enum(['web-socket', 'data-channel']),
  place: z.enum(['app', 'live-view']),
  /** Made for sound alone, beside one with the pictures. */
  soundAlone: z.boolean(),
  /** The connection of a test of the hub, not of a person. */
  test: z.boolean(),
  userId: z.string(),
  username: z.string().nullable(),
  /** Epoch ms. */
  openedAt: z.number(),
  endedAt: z.number().nullable(),
  /** The word of its end. `null`: it is open. */
  endReason: z.string().nullable(),
  /** Of the link, while it is open and was measured. */
  roundTripMs: Ms.nullable(),
  waitingBytes: Count.nullable(),
  unconfirmedBytes: Count.nullable(),
  streams: z.array(LiveSessionStreamSchema).max(LIVE_SESSION_STREAMS_MAX),
})
export type LiveSessionConnection = z.infer<typeof LiveSessionConnectionSchema>

/** Connections that ended and are still listed. */
export const LIVE_SESSIONS_ENDED_MAX = 32

export const LiveSessionsAnswerSchema = z.object({
  /** `false`: this node serves no media plane, and both lists are empty for that reason. */
  served: z.boolean(),
  /** Epoch ms. */
  observedAt: z.number(),
  open: z.array(LiveSessionConnectionSchema).max(2_048),
  /** The newest first. */
  ended: z.array(LiveSessionConnectionSchema).max(LIVE_SESSIONS_ENDED_MAX),
})
export type LiveSessionsAnswer = z.infer<typeof LiveSessionsAnswerSchema>

/** The lines a test of the hub can be asked for, by name. */
export const LIVE_TEST_LINES = ['good', 'loss-1', 'loss-3', 'loss-5'] as const
export const LiveTestLineNameSchema = z.enum(LIVE_TEST_LINES)
export type LiveTestLineName = z.infer<typeof LiveTestLineNameSchema>

export const LIVE_TEST_DEFAULT_S = 10
export const LIVE_TEST_MAX_S = 30

export const LiveTestRequestSchema = z.object({
  deviceId: z.number().int().positive(),
  /** Absent: `low`. */
  profile: z.enum(['low', 'mid', 'high', 'auto']).optional(),
  /** Absent: `good`. */
  line: LiveTestLineNameSchema.optional(),
  /** With the sound of the camera. Absent: without. */
  audio: z.boolean().optional(),
  /** Absent: {@link LIVE_TEST_DEFAULT_S}. */
  durationS: z.number().int().positive().max(LIVE_TEST_MAX_S).optional(),
})
export type LiveTestRequest = z.infer<typeof LiveTestRequestSchema>

export const LiveTestResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), report: LiveTestReportSchema }),
  z.object({
    ok: z.literal(false),
    /** `busy`: a test runs already, one at a time. `not-served`: this node serves no media plane. */
    reason: z.enum(['busy', 'not-served']),
  }),
])
export type LiveTestResult = z.infer<typeof LiveTestResultSchema>
