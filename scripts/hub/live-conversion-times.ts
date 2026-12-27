#!/usr/bin/env tsx
/**
 * How long a converted live picture takes, and what it does to detection (planning#1368, D1293).
 *
 *   npx tsx scripts/hub/live-conversion-times.ts --server <host> --cameras 12,14 [--profile high]
 *   (optional) --rounds <n>  --rest <s>  --hold <s>  --json
 *
 * For a DEV hub: it opens cameras and starts conversions, and a sleeping battery camera would be woken.
 * The live socket must be switched on there. `--server` is REQUIRED: this script never picks a hub.
 * The session is the one of `dominevo login`; the token travels in a header and is never printed.
 *
 * It says that the device has no H.265, then, camera by camera and round by round:
 *   cold   the first viewer: the first picture, and the first one of the conversion;
 *   warm   a second viewer while the first watches;
 *   today  the same conversion asked for the way the WebRTC view does, up to its first packet.
 * At the end every camera is opened at once and held, and the detection of that time is compared with
 * the same time before. Between two of these it rests, so that the conversion is really gone.
 */
import * as path from 'node:path'
import { setTimeout as rest } from 'node:timers/promises'
import { createHubClient, type HubClient, resolveHubTls } from '@dominevo/develop'
import { type EgressTranscodeRequest, ProfileSlotSchema } from '@dominevo/types'
import { MEDIA_SOCKET_ROUTE, MEDIA_SUBPROTOCOL } from '@dominevo/types/media-protocol'
import WebSocket from 'ws'
import { z } from 'zod'
import { viewEncodeProfile } from '../../packages/addon-pipeline/src/stream-broker/encode-profile-resolver.js'
import { buildTranscodeEgressRequest } from '../../packages/addon-pipeline/src/stream-broker/webrtc/transcode-egress-leg.js'
import { resolveHubAuth } from './credentials.mjs'
import { Holding, letGoOnSignal } from './holding.js'
import {
  type Detection,
  DetectionSchema,
  detectionBetween,
  spread,
} from './live-conversion-figures.js'
import { type Opening, type OpeningSocket, openWithoutH265 } from './live-opening.js'

const OPENING_MAX_MS = 30_000
const ProfileSchema = z.enum(['high', 'mid', 'low'])
/** Read first and alone: whatever else the hub answers, this one can be released. */
const HeldSchema = z.looseObject({ pipelineKey: z.string() })
const EgressSchema = z.object({ transcoded: z.boolean() })
type Profile = z.infer<typeof ProfileSchema>

interface Args {
  readonly server: string
  readonly cameras: readonly number[]
  readonly profile: Profile
  readonly rounds: number
  readonly restMs: number
  readonly holdMs: number
  readonly json: boolean
}

const USAGE =
  'usage: live-conversion-times.ts --server <host> --cameras <id,id> [--profile high|mid|low] [--rounds n] [--rest s] [--hold s] [--json]'

function readArgs(argv: readonly string[]): Args {
  const valueOf = (name: string): string | undefined => {
    const at = argv.indexOf(name)
    return at < 0 ? undefined : argv[at + 1]
  }
  const wholeOf = (name: string, otherwise: number): number =>
    z.coerce
      .number()
      .int()
      .positive()
      .parse(valueOf(name) ?? otherwise)
  return {
    server: z.string().min(1).parse(valueOf('--server')),
    cameras: z
      .array(z.coerce.number().int().positive())
      .min(1)
      .parse(valueOf('--cameras')?.split(',')),
    profile: ProfileSchema.parse(valueOf('--profile') ?? 'high'),
    rounds: wholeOf('--rounds', 5),
    restMs: wholeOf('--rest', 15) * 1_000,
    holdMs: wholeOf('--hold', 60) * 1_000,
    json: argv.includes('--json'),
  }
}

/** The bearer goes in the header of the upgrade: no ticket, and nothing secret in an address. */
function dialer(server: string, token: string): () => Promise<OpeningSocket> {
  const { addonId, prefix } = MEDIA_SOCKET_ROUTE
  const url = `${server.replace(/^http/, 'ws').replace(/\/+$/, '')}/addon/${addonId}/${prefix}`
  const { ca } = resolveHubTls(server)
  return () =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(url, MEDIA_SUBPROTOCOL, {
        headers: { authorization: `Bearer ${token}` },
        ...(ca === undefined ? {} : { ca }),
      })
      ws.once('error', reject)
      ws.once('open', () =>
        resolve({
          send: (text) => ws.send(text),
          close: () => ws.close(),
          onMessage: (take) => {
            ws.on('message', (data, isBinary) => {
              if (Array.isArray(data)) return take(Buffer.concat(data))
              const bytes = data instanceof ArrayBuffer ? Buffer.from(data) : data
              take(isBinary ? bytes : bytes.toString('utf8'))
            })
          },
          onEnd: (told) => {
            ws.on('close', (code) => told(String(code)))
          },
        }),
      )
    })
}

interface Round {
  readonly camera: number
  readonly what: 'cold' | 'warm' | 'today'
  readonly firstMs: number | null
  readonly fullMs: number | null
  readonly note: string
}

const roundOf = (camera: number, what: 'cold' | 'warm', opening: Opening): Round => {
  if (opening.kind !== 'open') {
    const note = opening.kind === 'refused' ? `refused: ${opening.reason}` : 'asked again'
    return { camera, what, firstMs: null, fullMs: null, note }
  }
  const { firstMs, first, fullMs, attached } = opening.times
  return { camera, what, firstMs, fullMs, note: `${first}; ${attached.join(', ')}` }
}
const closeIt = (opening: Opening): void => {
  if (opening.kind === 'open') opening.close()
}

/** Acquires, measures and releases. It is released too when the script is stopped meanwhile. */
export function acquireAsToday(
  client: Pick<HubClient, 'call'>,
  request: EgressTranscodeRequest,
  holding: Holding,
): Promise<{ readonly ms: number; readonly transcoded: boolean }> {
  const askedAt = performance.now()
  return holding.using(
    async () =>
      HeldSchema.parse(await client.call('POST', 'streamBroker.acquireEgressTranscode', request)),
    ({ pipelineKey }) =>
      client.call('POST', 'streamBroker.releaseEgressTranscode', { pipelineKey }),
    (answer) => {
      const ms = performance.now() - askedAt
      return { ms, transcoded: EgressSchema.parse(answer).transcoded }
    },
  )
}

/** What the WebRTC view asks for, up to the first packet of the conversion. */
async function today(
  client: HubClient,
  camera: number,
  profile: Profile,
  holding: Holding,
): Promise<Round> {
  const slots = z
    .array(ProfileSlotSchema)
    .parse(await client.call('GET', 'streamBroker.listAllProfileSlots'))
  const slot = slots.find((one) => one.deviceId === camera && one.profile === profile)
  const camStreamId = slot?.sourceCamStreamId ?? null
  if (slot === undefined || camStreamId === null) {
    return { camera, what: 'today', firstMs: null, fullMs: null, note: 'no such stream' }
  }
  const { resolution } = slot
  const video = resolution === undefined ? undefined : { codec: 'h264' as const, ...resolution }
  const request = buildTranscodeEgressRequest({
    ...{ deviceId: camera, camStreamId, sessionId: 'live-conversion-times' },
    profile: viewEncodeProfile(video && { video, audio: 'passthrough' }),
  })
  const { ms, transcoded } = await acquireAsToday(client, request, holding)
  const note = transcoded ? 'first packet' : 'copied, not converted'
  return { camera, what: 'today', firstMs: null, fullMs: ms, note }
}

async function main(): Promise<void> {
  const args = readArgs(process.argv.slice(2))
  const { server, token } = await resolveHubAuth({ server: args.server })
  const client = createHubClient({ baseUrl: server, token, tls: resolveHubTls(server) })
  const dial = dialer(server, token)
  const detection = async (): Promise<Detection> =>
    DetectionSchema.parse(await client.call('GET', 'pipelineRunner.getAllCameraMetrics'))
  const { profile, cameras, restMs, holdMs } = args
  const holding = new Holding()
  letGoOnSignal(holding, {
    signals: process,
    exit: (code) => process.exit(code),
    failed: (why) => void process.stderr.write(`${why}\n`),
  })
  const asked = (camera: number) => ({ camera, profile, maxMs: OPENING_MAX_MS })
  const progress = (line: string): void => void process.stderr.write(`${line}\n`)

  const quietFrom = await detection()
  await rest(holdMs)
  const quiet = detectionBetween(quietFrom, await detection())

  let rounds: readonly Round[] = []
  const add = (round: Round): void => {
    rounds = [...rounds, round]
    const { camera, what, firstMs, fullMs, note } = round
    const ms = (value: number | null): string => (value === null ? '-' : String(Math.round(value)))
    progress(`camera ${camera} ${what}: first ${ms(firstMs)} ms, full ${ms(fullMs)} ms (${note})`)
  }
  for (const camera of cameras) {
    // The answers for its strings first: no round is about asking for them.
    const learnt = await openWithoutH265(dial, asked(camera))
    closeIt(learnt.opening)
    await rest(restMs)
    for (let i = 0; i < args.rounds; i += 1) {
      const cold = await openWithoutH265(dial, asked(camera), learnt.accept)
      add(roundOf(camera, 'cold', cold.opening))
      const warm = await openWithoutH265(dial, asked(camera), learnt.accept)
      add(roundOf(camera, 'warm', warm.opening))
      closeIt(warm.opening)
      closeIt(cold.opening)
      await rest(restMs)
      add(await today(client, camera, profile, holding))
      await rest(restMs)
    }
  }

  const together = await Promise.all(
    cameras.map(async (camera) => ({ camera, ...(await openWithoutH265(dial, asked(camera))) })),
  )
  const heldFrom = await detection()
  await rest(holdMs)
  const held = detectionBetween(heldFrom, await detection())
  for (const { opening } of together) closeIt(opening)

  const figures = {
    cold: {
      first: spread(valuesOf(rounds, 'cold', 'firstMs')),
      full: spread(valuesOf(rounds, 'cold', 'fullMs')),
    },
    warm: { full: spread(valuesOf(rounds, 'warm', 'fullMs')) },
    today: { firstPacket: spread(valuesOf(rounds, 'today', 'fullMs')) },
    detection: { quiet, held },
    together: together.map(({ camera, opening }) => roundOf(camera, 'cold', opening)),
  }
  process.stdout.write(`${JSON.stringify(args.json ? { ...figures, rounds } : figures, null, 2)}\n`)
}

const valuesOf = (
  rounds: readonly Round[],
  what: Round['what'],
  value: 'firstMs' | 'fullMs',
): readonly number[] =>
  rounds.flatMap((round) => {
    const ms = round.what === what ? round[value] : null
    return ms === null ? [] : [ms]
  })

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? '')
) {
  main().catch((err: unknown) => {
    const usage = err instanceof z.ZodError
    process.stderr.write(`${usage ? USAGE : err instanceof Error ? err.message : String(err)}\n`)
    process.exit(usage ? 2 : 1)
  })
}
