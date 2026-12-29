/**
 * The hub side of `bench-media-channel.mts --local`: the real media plane and the hub's real call to
 * it, in a process of its own, with cameras that are only sizes. Camera 8 gives 8 Mbit/s, camera 16
 * gives 16. Forked by the bench; ends with it.
 */
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  type AddonDataPlaneServeOptions,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  CONNECTION_ID_HEADER,
  encodeMediaReach,
  type IScopedLogger,
  MEDIA_REACH_HEADER,
} from '@dominevo/types'
import { MEDIA_SOCKET_DEFAULTS } from '../../packages/addon-pipeline/src/stream-broker/media-socket/limits.js'
import type { MediaLiveSources } from '../../packages/addon-pipeline/src/stream-broker/media-socket/live-sources.js'
import { serveMediaSocket } from '../../packages/addon-pipeline/src/stream-broker/media-socket/serve-media-socket.js'
import type {
  GopAttachHandle,
  GopAttachHandlers,
  GopAttachPhase,
} from '../../packages/addon-pipeline/src/stream-broker/stream-broker/gop-attach/gop-attachment.js'
import { WEBRTC_FALLBACK_PROFILE } from '../../packages/addon-pipeline/src/stream-broker/webrtc/webrtc-fallback-profile.js'
import { offerUpstreamConnection } from '../../packages/system/src/http/offer-upstream-connection.js'

const CAMERAS = [8, 16] as const
const GOP = 50
const STEP_MS = 40
/** Pictures held at the attach. */
const HELD = 5

const START_CODE = Buffer.from([0, 0, 0, 1])
/** The parameter sets of an ordinary encoder, 640x360. */
const SETS = ['6742c01eda0280bfe5c04400000fa40003a9823c58ba80', '68ce3c80'].map((hex) =>
  Buffer.from(hex, 'hex'),
)

function pictureOf(keyframe: boolean, bytes: number): Buffer {
  const slice = Buffer.alloc(bytes, 0xa5)
  slice[0] = keyframe ? 0x65 : 0x41
  const nals = keyframe ? [...SETS, slice] : [slice]
  return Buffer.concat(nals.flatMap((nal) => [START_CODE, nal]))
}

/** 25 pictures a second, a keyframe every 2 s ten times the size of a picture. */
function attach(mbit: number, handlers: GopAttachHandlers): GopAttachHandle {
  const bytes = Math.round((mbit * 1_000_000 * 2) / 8 / (GOP - 1 + 10))
  const key = pictureOf(true, bytes * 10)
  const other = pictureOf(false, bytes)
  let phase: GopAttachPhase = 'waiting-keyframe'
  let count = 0
  const handle: GopAttachHandle = {
    get phase() {
      return phase
    },
    close: () => {
      phase = 'closed'
      clearInterval(timer)
    },
  }
  const next = (burst: boolean): void => {
    const keyframe = count % GOP === 0
    const unit = { data: keyframe ? key : other, keyframe, mediaMs: count * STEP_MS, burst }
    count += 1
    handlers.onUnit(unit, handle)
  }
  const start = {
    run: 1,
    source: 'current-gop',
    codec: 'h264',
    reordering: 'none',
    reorderingBasis: 'pictures',
    parameterSets: 'in-band',
  } as const
  const began = performance.now()
  // Late timers are made up for, so the rate holds on a busy machine.
  const timer = setInterval(() => {
    while (phase === 'live' && (count - HELD) * STEP_MS < performance.now() - began) next(false)
  }, STEP_MS / 2)
  setImmediate(() => {
    if (phase === 'closed') return
    phase = 'live'
    handlers.onStart(start, handle)
    for (let held = 0; held < HELD && handle.phase === 'live'; held += 1) next(true)
    if (handle.phase !== 'live') return
    handlers.onAttached?.({
      ...start,
      requestedMs: 0,
      burstUnits: HELD,
      burstBytes: key.byteLength + (HELD - 1) * other.byteLength,
      burstMs: (HELD - 1) * STEP_MS,
      waitedMs: 0,
      drainMs: 0,
      skippedUnits: 0,
    })
  })
  return handle
}

const notHere = async (): Promise<never> => {
  throw new Error('this bench converts nothing')
}

const sources: MediaLiveSources = {
  slots: async (deviceId) => [
    {
      deviceId,
      profile: 'high',
      sourceCamStreamId: 'high',
      brokerId: `${String(deviceId)}/high`,
      status: 'streaming',
    },
  ],
  admit: async () => ({ admit: true }),
  broker: async (deviceId) => ({
    getStats: () => ({ codec: 'h264' }),
    onSdpParameterSets: () => () => {},
    attachFromCurrentGop: (handlers) => attach(deviceId, handlers),
  }),
  releaseUnused: async () => {},
  viewProfile: () => WEBRTC_FALLBACK_PROFILE,
  rungKbps: () => null,
  conversions: {
    acquire: notHere,
    open: notHere,
    release: async () => {},
    isRunning: () => false,
    startsReduced: () => false,
    startedReduced: () => {},
    brokerOf: () => undefined,
    untilFull: async () => true,
  },
}

const told = (message: string, extra?: { readonly meta?: unknown }): void => {
  process.stderr.write(`[hub] ${message} ${JSON.stringify(extra?.meta ?? {})}\n`)
}
const logger: IScopedLogger = {
  debug: () => {},
  info: (message, extra) => {
    if (process.env['BENCH_LOG'] === '1') told(message, extra)
  },
  warn: told,
  error: told,
  child: () => logger,
  withTags: () => logger,
}

let plane: AddonDataPlaneServeOptions | null = null
let dials = 0

async function listen(server: ReturnType<typeof createServer>, host: string): Promise<number> {
  await new Promise<void>((done) => server.listen(0, host, done))
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('not listening')
  return address.port
}

async function textOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

await serveMediaSocket({
  logger,
  dataPlane: {
    serve: async (options) => {
      plane = options
      return { baseUrl: '', prefix: options.prefix, dispose: async () => {} }
    },
  },
  manager: { mediaLiveSources: () => sources, setSessionViewerCounts: () => {} },
  settings: () => ({ ...MEDIA_SOCKET_DEFAULTS, enabled: true }),
})

const inner = createServer((req, res) => void plane?.mediaReach?.offer?.(req, res))
const innerPort = await listen(inner, '127.0.0.1')

/** The hub's call, without its sign-in: this process has one user. */
const outer = createServer((req, res) => {
  void (async () => {
    const reach = new Set<number>(CAMERAS)
    const upstream = offerUpstreamConnection(
      { baseUrl: `http://127.0.0.1:${String(innerPort)}`, secret: '', prefix: 'live-ws' },
      {
        [CALLER_USER_ID_HEADER]: 'bench',
        [CALLER_USERNAME_HEADER]: 'bench',
        [CALLER_IS_ADMIN_HEADER]: '0',
        [CONNECTION_ID_HEADER]: `bench-${String((dials += 1))}`,
        [MEDIA_REACH_HEADER]:
          encodeMediaReach({ live: reach, recordings: reach, clips: reach }) ?? '',
      },
    )
    const answered = await upstream.send(await textOf(req))
    res.writeHead(answered.ok ? 200 : answered.status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(answered))
  })()
})
const port = await listen(outer, '127.0.0.1')

process.on('message', () => process.send?.({ cpuUs: process.cpuUsage() }))
process.on('disconnect', () => process.exit(0))
process.send?.({ port })
