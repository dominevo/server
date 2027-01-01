/**
 * `support` tools for the hub's own live protocol (planning#1792): whether it is offered and at which
 * addresses, a test of it against a camera, and the connections that are open or ended last.
 *
 * The two reads are plain. The test costs the hub a real viewer of the camera for its length, so it
 * goes through the mutation gate, two steps. Nothing here carries a ticket, a credential or the
 * address of somebody's network: the hub's answers hold none.
 */
import {
  confirmationCaller,
  type DryRunOutcome,
  type GatedResult,
  type GatedToolSpec,
  type HubClient,
  runGated,
} from '@dominevo/develop'
import {
  LIVE_TEST_DEFAULT_S,
  LIVE_TEST_MAX_S,
  LiveProtocolDefaultAnswerSchema,
  type LiveSessionConnection,
  type LiveSessionStream,
  LiveSessionsAnswerSchema,
  LiveTestLineNameSchema,
  type LiveTestReport,
  type LiveTestRequest,
  LiveTestResultSchema,
} from '@dominevo/types'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { type FetchFn, type McpContext, THIS_COMPUTER, type ToolTextResult } from './context.js'
import { AddressBookSchema } from './network-addresses.js'
import {
  type NoSessionResult,
  noSessionResult,
  type RefusedResult,
  readQuery,
  reasonOf,
  withHub,
} from './ops-hub.js'
import { text } from './tool-result.js'

export const LIVE_PROTOCOL_CHECK_TOOL = 'live_protocol_check'
export const LIVE_PROTOCOL_TEST_TOOL = 'live_protocol_test'
export const LIVE_PROTOCOL_SESSIONS_TOOL = 'live_protocol_sessions'

const SESSIONS = 'streamBroker.listLiveProtocolSessions'
const TEST = 'streamBroker.runLiveProtocolTest'
const PROBE_MAX_MS = 5_000
const OPEN_LISTED = 20
const ENDED_LISTED = 10

// ── check ────────────────────────────────────────────────────────────

export interface AddressVerdict {
  readonly address: string
  readonly roles: readonly string[]
  /** `null`: it was not tried. */
  readonly answers: boolean | null
  readonly certificate: string
  /** What a page at this address opens for the live protocol. */
  readonly connection: string
  readonly problem: string | null
}

export interface LiveProtocolCheck {
  readonly offered: boolean | 'unknown'
  readonly whenNothingIsChosen: string
  readonly probedFrom: typeof THIS_COMPUTER
  readonly addresses: readonly AddressVerdict[]
  readonly unknown: readonly string[]
  readonly next: string
}

const CHOSEN = {
  hub: 'the own live protocol: no TURN relay is configured, so WebRTC would not pass every network',
  webrtc:
    'WebRTC: a TURN relay is configured. The own live protocol is offered all the same, and a person can choose it in the app',
} as const

/** The error code of a failed request, where the runtime names one (a certificate, a refused port). */
function codeOf(err: unknown): string | null {
  const cause = typeof err === 'object' && err !== null ? Reflect.get(err, 'cause') : null
  const code = typeof cause === 'object' && cause !== null ? Reflect.get(cause, 'code') : null
  return typeof code === 'string' ? code : null
}

const isCertificateCode = (code: string): boolean => /CERT|SELF_SIGNED|ALTNAME|ISSUER/.test(code)

async function probe(fetchFn: FetchFn, address: string, roles: readonly string[]) {
  const isTls = address.startsWith('https://')
  const connection = isTls
    ? 'a web socket over TLS'
    : 'a data channel, which the hub opens only for a caller at home or on the mesh'
  const base = { address, roles, connection }
  try {
    await fetchFn(address, { signal: AbortSignal.timeout(PROBE_MAX_MS) })
    const certificate = isTls ? 'trusted by this computer' : 'none: a plain address'
    return { ...base, answers: true, certificate, problem: null }
  } catch (err) {
    const code = codeOf(err)
    if (isTls && code !== null && isCertificateCode(code)) {
      return {
        ...base,
        answers: true,
        certificate: `not trusted by this computer (${code})`,
        problem:
          'a browser opens no socket to a certificate it does not trust: the live protocol fails here until the certificate is trusted or replaced',
      }
    }
    return {
      ...base,
      answers: false,
      certificate: isTls ? 'not read: no answer' : 'none: a plain address',
      problem: `no answer from here (${code ?? reasonOf(err)}); it may still answer from the network it is meant for`,
    }
  }
}

export async function liveProtocolCheck(
  ctx: McpContext,
): Promise<LiveProtocolCheck | NoSessionResult> {
  return withHub(ctx, async ({ client }) => {
    const [word, book, sessions] = await Promise.all([
      readQuery(
        client,
        'streamBroker.getLiveProtocolDefault',
        undefined,
        LiveProtocolDefaultAnswerSchema,
      ),
      readQuery(client, 'localNetwork.getAddresses', {}, AddressBookSchema),
      readQuery(client, SESSIONS, undefined, LiveSessionsAnswerSchema),
    ])
    const unknown = [word, book, sessions].flatMap((read) => (read.ok ? [] : [read.reason]))
    const rolesOf = new Map<string, string[]>()
    const note = (address: string | null, role: string): void => {
      if (address === null) return
      rolesOf.set(address, [...(rolesOf.get(address) ?? []), role])
    }
    if (book.ok) {
      for (const address of book.value.roles.appConnections.resolved)
        note(address, 'appConnections')
      note(book.value.roles.publicEndpoint.resolved, 'publicEndpoint')
      note(book.value.roles.notificationTaps.resolved, 'notificationTaps')
    }
    const addresses = await Promise.all(
      [...rolesOf].map(([address, roles]) => probe(ctx.fetch, address, roles)),
    )
    const problems = addresses.filter(({ problem }) => problem !== null).length
    return {
      offered: sessions.ok ? sessions.value.served : 'unknown',
      whenNothingIsChosen: word.ok ? CHOSEN[word.value.liveProtocolDefault] : 'unknown',
      probedFrom: THIS_COMPUTER,
      addresses,
      unknown,
      next:
        problems > 0
          ? `${String(problems)} address(es) have a problem from here. ${LIVE_PROTOCOL_TEST_TOOL} tests the protocol inside the hub, whatever the address; ${LIVE_PROTOCOL_SESSIONS_TOOL} shows who is connected now.`
          : `Every address answers from here. ${LIVE_PROTOCOL_TEST_TOOL} tests a camera; ${LIVE_PROTOCOL_SESSIONS_TOOL} shows who is connected now.`,
    }
  })
}

// ── sessions ─────────────────────────────────────────────────────────

const sizeOf = ({ width, height }: LiveSessionStream): string | null =>
  width === null || height === null ? null : `${String(width)}x${String(height)}`

function streamLine(stream: LiveSessionStream): { readonly [key: string]: unknown } {
  return {
    camera: stream.deviceId,
    shows: stream.shows,
    quality: stream.served,
    codec: stream.codec,
    size: sizeOf(stream),
    ...(stream.reduced === null ? {} : { reduced: stream.reduced }),
    sound: stream.sound,
    sourceDialledAgain: Math.max(0, stream.runs - 1),
    pictures: stream.pictures,
    leftOut: stream.leftOut,
    stoodStill: stream.stoodStill,
    stoodStillLongestMs: stream.stoodStillLongestMs,
    ...(stream.stoodStillReason === null ? {} : { stoodStillReason: stream.stoodStillReason }),
    unconfirmedPictureMs: stream.unconfirmedMs,
    ...(stream.ended === null ? {} : { ended: stream.ended.reason }),
  }
}

function connectionLine(
  connection: LiveSessionConnection,
  now: number,
): { readonly [key: string]: unknown } {
  const until = connection.endedAt ?? now
  return {
    who: connection.test ? 'a test of the hub' : (connection.username ?? connection.userId),
    connectionId: connection.connectionId,
    over:
      connection.carrier === 'web-socket'
        ? 'web socket (an address with TLS)'
        : 'data channel (a plain address at home or on the mesh)',
    ...(connection.place === 'live-view' ? { place: 'the live view of a notification' } : {}),
    ...(connection.soundAlone ? { soundOnly: 'the sound of a page, beside its pictures' } : {}),
    openForS: Math.max(0, Math.round((until - connection.openedAt) / 1_000)),
    ...(connection.endReason === null ? {} : { ended: connection.endReason }),
    roundTripMs: connection.roundTripMs,
    waitingBytes: connection.waitingBytes,
    streams: connection.streams.map(streamLine),
  }
}

export async function liveProtocolSessions(
  ctx: McpContext,
): Promise<{ readonly [key: string]: unknown } | NoSessionResult> {
  return withHub(ctx, async ({ client }) => {
    const read = await readQuery(client, SESSIONS, undefined, LiveSessionsAnswerSchema)
    if (!read.ok) return { status: 'unknown', reason: read.reason }
    const { served, observedAt, open, ended } = read.value
    if (!served) return { status: 'not-served', reason: 'this hub serves no media plane' }
    return {
      status: 'ok',
      open: open.slice(0, OPEN_LISTED).map((one) => connectionLine(one, observedAt)),
      openLeftOut: Math.max(0, open.length - OPEN_LISTED),
      endedLast: ended.slice(0, ENDED_LISTED).map((one) => connectionLine(one, observedAt)),
      note: 'null means not measured, never zero. The ended ones are kept in memory: a hub restart forgets them.',
    }
  })
}

// ── test ─────────────────────────────────────────────────────────────

export const LiveProtocolTestArgsShape = {
  deviceId: z.number().int().positive().describe('The camera.'),
  profile: z.enum(['low', 'mid', 'high', 'auto']).optional().describe('Default low.'),
  line: LiveTestLineNameSchema.optional().describe(
    'good (as it is, default), or loss-1 / loss-3 / loss-5: that share of packets lost on a 40 ms line, modelled for this test alone.',
  ),
  audio: z.boolean().optional(),
  durationS: z.number().int().positive().max(LIVE_TEST_MAX_S).optional(),
}

function requestOf(args: LiveTestRequest): LiveTestRequest {
  return {
    deviceId: args.deviceId,
    ...(args.profile === undefined ? {} : { profile: args.profile }),
    ...(args.line === undefined ? {} : { line: args.line }),
    ...(args.audio === undefined ? {} : { audio: args.audio }),
    ...(args.durationS === undefined ? {} : { durationS: args.durationS }),
  }
}

/** A hub of a version before the travel of the sound was reported. */
const SOUND_NOT_REPORTED = 'not reported by this hub'

/** Where the sound travelled, and what each of the two places brought. `null`: a test without it. */
function soundSummary({
  sound,
}: LiveTestReport): { readonly [key: string]: unknown } | string | null {
  if (sound === undefined) return SOUND_NOT_REPORTED
  if (sound === null) return null
  const { place, moves, lateSigns, connection, beside, apart } = sound
  const carried = (one: typeof beside): { readonly [key: string]: unknown } => ({
    frames: one.frames,
    lateness: one.lateness,
    holes: one.holes,
    missingMs: one.missingMs,
  })
  return {
    travelled: place,
    moves: moves.map(({ atMs, to }) => ({ atMs: Math.round(atMs), to })),
    seenLate: lateSigns,
    ownConnection: connection,
    besidePictures: carried(beside),
    onItsOwnConnection: apart === null ? null : carried(apart),
  }
}

/** What a model needs of a report: the numbers that decide, and a verdict in plain words. */
export function reportSummary(report: LiveTestReport): { readonly [key: string]: unknown } {
  const { receiving, hub, scenario } = report
  const problems = [
    receiving.openedMs === null && receiving.ended === null
      ? 'the hub never answered the open'
      : null,
    receiving.ended === null ? null : `the stream ended by itself: ${receiving.ended}`,
    receiving.openedMs !== null && receiving.firstPictureMs === null && scenario.watch !== 'sound'
      ? 'no picture arrived'
      : null,
    (receiving.stoodStill ?? 0) > 0
      ? `the picture stood still ${String(receiving.stoodStill)} time(s), longest ${String(receiving.stoodStillLongestMs)} ms`
      : null,
    receiving.leftOut > 0 ? `${String(receiving.leftOut)} picture(s) were left out` : null,
    (receiving.soundHoles ?? 0) > 0
      ? `${String(receiving.soundHoles)} hole(s) in the sound, ${String(receiving.soundMissingMs)} ms in all`
      : null,
    (report.sound?.apart?.holes ?? 0) > 0
      ? `${String(report.sound?.apart?.holes)} hole(s) in the sound on its own connection, ${String(report.sound?.apart?.missingMs)} ms in all`
      : null,
    report.sound?.connection === 'not-made'
      ? 'the sound arrived late, and no connection of its own could be made for it'
      : null,
  ].filter((problem) => problem !== null)
  return {
    verdict: problems.length === 0 ? 'fine on this line' : problems.join('; '),
    line: scenario.line,
    followedMs: Math.round(report.followedMs),
    openedMs: receiving.openedMs,
    firstPictureMs: receiving.firstPictureMs,
    pictures: receiving.pictures,
    pictureKbps: receiving.pictureKbps === null ? null : Math.round(receiving.pictureKbps),
    pictureLateness: receiving.pictureLateness,
    sound: soundSummary(report),
    sourceDialledAgain: Math.max(0, receiving.runs - 1),
    qualitySteps: receiving.steps.map(({ atMs, served, reduced, why }) => ({
      atMs: Math.round(atMs),
      served,
      ...(reduced === null ? {} : { reduced }),
      ...(why === null ? {} : { why }),
    })),
    hubSide:
      hub === null
        ? null
        : {
            ended: hub.reason,
            stoodStill: hub.stoodStill ?? null,
            stoodStillReason: hub.stoodStillReason ?? null,
            unconfirmedPictureMs: hub.unconfirmedMs ?? null,
          },
    note: 'The test ran inside the hub: it measures camera, hub and protocol, and the named line is modelled. It does not measure the network of a person.',
  }
}

export async function liveTestDryRun(args: LiveTestRequest): Promise<DryRunOutcome> {
  return {
    confirmable: true,
    describe: {
      action: 'open one real stream of the camera on a connection of the hub and follow it',
      camera: args.deviceId,
      profile: args.profile ?? 'low',
      line: args.line ?? 'good',
      seconds: args.durationS ?? LIVE_TEST_DEFAULT_S,
      impact: [
        'The camera is dialled as for a viewer for that long, unless somebody watches it already.',
        'It takes the place of no viewer, opens no talk, wakes no battery camera that sleeps, and ends by itself.',
        'One test at a time: a second one is answered busy.',
      ],
    },
  }
}

export async function liveTestExecute(
  client: HubClient,
  args: LiveTestRequest,
): Promise<{ readonly [key: string]: unknown }> {
  const answer = LiveTestResultSchema.safeParse(await client.call('POST', TEST, requestOf(args)))
  if (!answer.success) throw new Error(`${TEST} answered something unexpected`)
  if (answer.data.ok) return { ran: true, ...reportSummary(answer.data.report) }
  return {
    ran: false,
    reason: answer.data.reason,
    next:
      answer.data.reason === 'busy'
        ? 'Another test runs. Ask again when it is over (at most 30 s), with a new preview.'
        : 'This hub serves no media plane: see the stream broker in its logs.',
  }
}

export function liveTestSpec(client: HubClient): GatedToolSpec<LiveTestRequest> {
  return {
    tool: LIVE_PROTOCOL_TEST_TOOL,
    dryRun: (args) => liveTestDryRun(args),
    execute: (args) => liveTestExecute(client, args),
  }
}

export async function liveProtocolTest(
  ctx: McpContext,
  args: LiveTestRequest,
  confirmToken: string | undefined,
): Promise<GatedResult | NoSessionResult | RefusedResult> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  if (outcome.connection.tier !== 'admin') {
    return {
      status: 'refused',
      reason: outcome.connection.adminHint ?? 'this credential is not admin-scoped',
    }
  }
  const spec = liveTestSpec(outcome.connection.client)
  return runGated(
    ctx.gate,
    spec,
    requestOf(args),
    confirmToken,
    confirmationCaller(outcome.connection),
  )
}

export function registerLiveProtocol(server: McpServer, ctx: McpContext): void {
  server.tool(
    LIVE_PROTOCOL_CHECK_TOOL,
    "Read-only. Is the hub's own live protocol offered, which of the hub's addresses answer from this computer and with what certificate, which connection a page opens at each (a web socket over TLS, or a data channel at a plain address at home or on the mesh), and which protocol a player takes when the person chose none, and why. A read that failed is listed as unknown, never as a no. Needs an admin `dominevo login`.",
    {},
    async (): Promise<ToolTextResult> => text(await liveProtocolCheck(ctx)),
  )
  server.tool(
    LIVE_PROTOCOL_SESSIONS_TOOL,
    "Read-only. The connections of the hub's own live protocol: the open ones as they are now and the last that ended. Per connection who, over what, round trip and bytes waiting; per stream the camera, quality, codec and size, sound, how often the source was dialled again, pictures sent and left out, standstills and their reason, and how it ended. Use it while a phone stutters. No ticket, credential or address is in it. Needs an admin `dominevo login`.",
    {},
    async (): Promise<ToolTextResult> => text(await liveProtocolSessions(ctx)),
  )
  server.tool(
    LIVE_PROTOCOL_TEST_TOOL,
    `Test the hub's own live protocol against a camera: a real stream on a connection of the hub's own, over the line that is named, followed from both ends; with sound its page moves the sound to a connection of its own where the line carries it badly, as a page does, and the report says where it travelled and how late it was in each place. It runs for ${String(LIVE_TEST_DEFAULT_S)} s by default (${String(LIVE_TEST_MAX_S)} at most), and a short report with a verdict. It costs the hub one viewer of that camera for its length; it takes nobody's place, opens no talk, wakes no sleeping battery camera, ends by itself, and runs one at a time. Two steps: call without confirm_token for the plan and a one-shot token, then again with the SAME arguments and that token. Needs an admin \`dominevo login\`.`,
    { ...LiveProtocolTestArgsShape, confirm_token: z.string().optional() },
    async ({ confirm_token, ...args }): Promise<ToolTextResult> =>
      text(await liveProtocolTest(ctx, requestOf(args), confirm_token)),
  )
}
