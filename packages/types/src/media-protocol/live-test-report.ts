/**
 * What one test of the live protocol found (planning#1792): a real session on a real ticket, followed
 * from both ends. The hub says what it sent and gave up; who receives says what arrived and when. It
 * holds no ticket, no credential and no address.
 */
import { z } from 'zod'

const Ms = z.number().nonnegative()
const Count = z.number().int().nonnegative()

/**
 * The line of the test's own session. Anything but `as-is` is made inside that session, on the hub's
 * side of its carrier: no other viewer is on it.
 */
export const LiveTestLineSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('as-is') }),
  /** So much a second and no more, so long there and back. */
  z.object({ kind: z.literal('slow'), kbps: z.number().positive(), roundTripMs: Ms }),
  /**
   * One packet in a hundred times `lossPercent` is lost. On an ordered carrier that is a wait: what
   * follows it stands until it was sent again.
   */
  z.object({
    kind: z.literal('lossy'),
    lossPercent: z.number().positive().max(50),
    roundTripMs: Ms,
    kbps: z.number().positive().optional(),
  }),
  /** Nothing passes for `holeMs`, beginning `afterMs` into the session. */
  z.object({
    kind: z.literal('hole'),
    afterMs: Ms,
    holeMs: z.number().positive(),
    roundTripMs: Ms,
  }),
  /** The rate falls from one to the other `afterMs` into the session. */
  z.object({
    kind: z.literal('dropping'),
    fromKbps: z.number().positive(),
    toKbps: z.number().positive(),
    afterMs: Ms,
    roundTripMs: Ms,
  }),
])
export type LiveTestLine = z.infer<typeof LiveTestLineSchema>

export const LiveTestScenarioSchema = z.object({
  /** What is opened: live pictures at a quality, or the sound alone. */
  watch: z.enum(['live-low', 'live-mid', 'live-high', 'live-auto', 'sound']),
  /** With the sound of the camera. `sound` has nothing else. */
  audio: z.boolean(),
  durationMs: z.number().positive().max(120_000),
  line: LiveTestLineSchema,
})
export type LiveTestScenario = z.infer<typeof LiveTestScenarioSchema>

/** How late something was, against the best of its run: the clocks of both ends need not agree. */
export const LiveLatenessSchema = z.object({ medianMs: Ms, p95Ms: Ms, maxMs: Ms })
export type LiveLateness = z.infer<typeof LiveLatenessSchema>

/** What was served, each time it changed. */
export const LiveServedStepSchema = z.object({
  atMs: Ms,
  served: z.string().nullable(),
  reduced: z.string().nullable(),
  /** Why "Automatic" stands where it does. `null`: a fixed quality. */
  why: z.string().nullable(),
})
export type LiveServedStep = z.infer<typeof LiveServedStepSchema>

/** What arrived, by the clock of who received it, in ms from its `open`. */
export const LiveReceivingSideSchema = z.object({
  /** `null`: the hub never answered the `open`. */
  openedMs: Ms.nullable(),
  firstPictureMs: Ms.nullable(),
  /** Pictures that were there to be shown, each at its time. Lateness and rate are theirs alone. */
  pictures: Count,
  /** Pictures sent to be decoded and not shown, as at the start of an attach, or as a still. */
  catchUp: Count,
  keyframes: Count,
  /** Runs the hub began: one, and one more for each time the source was dialled again. */
  runs: Count,
  pictureKbps: z.number().nonnegative().nullable(),
  /** Pictures the hub said it left out. */
  leftOut: Count,
  /**
   * Times no picture arrived for longer than half a second, up to the end of the stream, and the
   * longest of them. `null`: no picture came at all, so none could stand.
   */
  stoodStill: Count.nullable(),
  stoodStillLongestMs: Ms.nullable(),
  /** `null`: fewer than two pictures. */
  pictureLateness: LiveLatenessSchema.nullable(),
  soundFrames: Count,
  /** Places where frames of the sound are missing, and how much in all. `null`: no sound came. */
  soundHoles: Count.nullable(),
  soundMissingMs: Ms.nullable(),
  soundLateness: LiveLatenessSchema.nullable(),
  steps: z.array(LiveServedStepSchema).max(256),
  /** The hub's word for the end of the stream, for its refusal, or its goodbye to the connection. `null`: the test closed it. */
  ended: z.string().nullable(),
})
export type LiveReceivingSide = z.infer<typeof LiveReceivingSideSchema>

/** What the hub says of the same stream when it ends: the numbers of its own line in the log. */
export const LiveHubSideSchema = z.looseObject({
  carrier: z.enum(['web-socket', 'data-channel']),
  deviceId: z.number().int().positive(),
  stream: z.number().int().positive(),
  reason: z.string(),
  detail: z.string().nullable(),
  openMs: Ms.nullable(),
  stoodStill: Count.optional(),
  stoodStillLongestMs: Ms.optional(),
  stoodStillReason: z.string().nullable().optional(),
  /** Picture time that was handed to the carrier and never confirmed. */
  unconfirmedMs: Ms.optional(),
  sound: z
    .looseObject({ sent: Count, shed: Count, shedBy: z.record(z.string(), Count) })
    .optional(),
})
export type LiveHubSide = z.infer<typeof LiveHubSideSchema>

export const LiveTimelineEventSchema = z.object({
  atMs: Ms,
  side: z.enum(['hub', 'receiving', 'line']),
  what: z.string().max(64),
  detail: z.string().max(256).nullable(),
})
export type LiveTimelineEvent = z.infer<typeof LiveTimelineEventSchema>

export const LiveTestReportSchema = z.object({
  scenario: LiveTestScenarioSchema,
  /** How long the stream was followed. */
  followedMs: Ms,
  receiving: LiveReceivingSideSchema,
  /** `null`: the hub's side was not read, as from a machine that is not the hub. */
  hub: LiveHubSideSchema.nullable(),
  /** Both ends on the clock of the receiving one, in order. */
  timeline: z.array(LiveTimelineEventSchema).max(1_024),
})
export type LiveTestReport = z.infer<typeof LiveTestReportSchema>
