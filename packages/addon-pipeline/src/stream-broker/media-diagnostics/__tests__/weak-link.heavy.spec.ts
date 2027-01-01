/**
 * The two ends of the live protocol on a line that is shaped outside them, for numbers of a real
 * kernel: the hub's end (`serveMediaSocket`, a synthetic camera and its sound) and the receiving end
 * (`runLiveTest`, the page's own code over real web sockets, or over a data channel of the real
 * WebRTC stack with `WEAK_LINK_CARRIER=channel`) are two processes, each started by
 * `scripts/weak-link-rig.sh` in a network namespace of its own.
 *
 * It asserts nothing about the line: it writes what was measured. Without `WEAK_LINK_ROLE` it does
 * not run, and it is a heavy spec, so no gate starts it.
 */
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import {
  type AddonDataPlaneServeOptions,
  CALLER_CREDENTIAL_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  CONNECTION_ID_HEADER,
  CONNECTION_PLACE_HEADER,
  encodeMediaReach,
  type LiveTestReport,
  type LiveTestScenario,
  MEDIA_REACH_HEADER,
  MEDIA_SUBPROTOCOL,
  SOUND_CONNECTION_QUERY,
} from '@dominevo/types'
import type {
  ConnectionPurpose,
  DialCarrier,
} from '@dominevo/ui-library/media-player/without-screen'
import { describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { FakeSounds } from '../../camera-sound/__tests__/fixtures/fake-sounds.js'
import { ChannelCaller, realWerift } from '../../media-channel/__tests__/fixtures/channel-client.js'
import { SctpWatch } from '../../media-channel/__tests__/fixtures/sctp-watch.js'
import { FakeClock } from '../../media-session/__tests__/fixtures/fake-clock.js'
import { linesOf } from '../../media-session/__tests__/fixtures/session-rig.js'
import {
  type CameraShape,
  PARAMETER_SETS,
  SyntheticCamera,
} from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { configOf, SOUND_FRAME_MS } from '../../media-session/__tests__/fixtures/synthetic-sound.js'
import { TrackedFrameBus } from '../../media-session/__tests__/fixtures/tracked-frame-bus.js'
import { codecStringOf } from '../../media-session/codec-string.js'
import { FakeConversions } from '../../media-socket/__tests__/fixtures/fake-sources.js'
import { MEDIA_SOCKET_DEFAULTS } from '../../media-socket/limits.js'
import type { MediaLiveSources } from '../../media-socket/live-sources.js'
import { serveMediaSocket } from '../../media-socket/serve-media-socket.js'
import { WEBRTC_FALLBACK_PROFILE } from '../../webrtc/webrtc-fallback-profile.js'
import { runLiveTest } from '../live-test.js'

const env = (name: string, otherwise = ''): string => process.env[`WEAK_LINK_${name}`] ?? otherwise
const ROLE = env('ROLE')
const HOST = env('HOST', '127.0.0.1')
const PORT = Number(env('PORT', '18080'))
/** Where the rows are written, one JSON object a line. */
const OUT = env('OUT', '/tmp/weak-link.jsonl')
const CAMERA = 101
const ACCEPT = { yes: [codecStringOf('h264', PARAMETER_SETS[0] ?? Buffer.alloc(0)) ?? ''], no: [] }

/** 25 pictures a second, a keyframe every 2 s ten times the size of a picture. */
function shapeOf(kbps: number): CameraShape {
  const pictureBytes = Math.round((kbps * 1000 * 2) / 8 / 59)
  return { gop: 50, pictureBytes, keyframeBytes: pictureBytes * 10 }
}

/** The streams of the camera, by quality, in kbit/s: `low:300` or `high:1400,low:300`. */
const STREAMS: ReadonlyMap<string, number> = new Map(
  env('STREAMS', 'low:1400')
    .split(',')
    .map((one) => one.split(':'))
    .map(([profile, kbps]): readonly [string, number] => [profile ?? 'low', Number(kbps)]),
)

const write = (row: object): void => appendFileSync(OUT, `${JSON.stringify(row)}\n`)

let dials = 0

/** Who asks, as the hub stamps it on a connection it hands on. */
function callerHeaders(): Record<string, string> {
  return {
    [CALLER_USER_ID_HEADER]: 'ann',
    [CALLER_USERNAME_HEADER]: 'ann',
    [CALLER_CREDENTIAL_HEADER]: 'login-of-ann',
    [CALLER_IS_ADMIN_HEADER]: '0',
    [CONNECTION_ID_HEADER]: `c-${String(process.pid)}-${String((dials += 1))}`,
    [CONNECTION_PLACE_HEADER]: 'app',
    [MEDIA_REACH_HEADER]:
      encodeMediaReach({
        live: new Set([CAMERA]),
        recordings: new Set([CAMERA]),
        clips: new Set([CAMERA]),
        talk: new Set([CAMERA]),
      }) ?? '',
  }
}

describe.skipIf(ROLE !== 'hub')('the hub end of a weak line', () => {
  it('serves its camera until it is told to stop', { timeout: 0 }, async () => {
    const logger = specLogger()
    const clock = new FakeClock()
    const sounds = new FakeSounds(new Set(STREAMS.keys()))
    let plane: AddonDataPlaneServeOptions | null = null
    const sctp = new SctpWatch()
    const sources: MediaLiveSources = {
      slots: async (deviceId) =>
        [...STREAMS.keys()].flatMap((profile) =>
          profile === 'high' || profile === 'mid' || profile === 'low'
            ? [
                {
                  deviceId,
                  profile,
                  sourceCamStreamId: profile,
                  brokerId: `${String(deviceId)}/${profile}`,
                  status: 'streaming' as const,
                },
              ]
            : [],
        ),
      admit: async () => ({ admit: true }),
      broker: async (_deviceId, camStreamId) => ({
        getStats: () => ({ codec: 'h264' }),
        onSdpParameterSets: () => () => {},
        attachFromCurrentGop: (handlers) =>
          new SyntheticCamera(clock, shapeOf(STREAMS.get(camStreamId) ?? 300), 5).attach(handlers),
      }),
      releaseUnused: async () => {},
      viewProfile: () => WEBRTC_FALLBACK_PROFILE,
      rungKbps: (_deviceId, camStreamId) => STREAMS.get(camStreamId) ?? null,
      conversions: new FakeConversions(),
      sounds,
    }
    const served = await serveMediaSocket({
      logger,
      dataPlane: {
        serve: async (options) => {
          plane = options
          return { baseUrl: '', prefix: options.prefix, dispose: async () => {} }
        },
      },
      manager: { mediaLiveSources: () => sources, setSessionViewerCounts: () => {} },
      settings: () => MEDIA_SOCKET_DEFAULTS,
      liveProtocolDefault: () => 'hub',
      eventBus: new TrackedFrameBus().bus,
      channel: { werift: async () => sctp.of(await realWerift()), addresses: () => [HOST] },
    })
    // A request that is no upgrade is the offer of a data channel.
    const server = createServer((req, res) => void plane?.mediaReach?.offer?.(req, res))
    server.on('upgrade', (req: IncomingMessage, socket, head) => {
      void plane?.upgrade?.(req, socket, head)
    })
    await new Promise<void>((done) => server.listen(PORT, HOST, done))

    // The camera and its sound follow the real clock, whatever the timers of this process do.
    const began = performance.now()
    const config = configOf(16_000)
    let frames = 0
    const ticker = setInterval(() => {
      const nowMs = performance.now() - began
      clock.advance(Math.floor(nowMs) - clock.now())
      for (; frames * SOUND_FRAME_MS <= nowMs; frames += 1) {
        sounds.gives({
          data: new Uint8Array(250).fill(frames & 0xff),
          config,
          heardAtMs: began + frames * SOUND_FRAME_MS,
          durationMs: SOUND_FRAME_MS,
        })
        sounds.held.splice(0, Math.max(0, sounds.held.length - 4))
      }
    }, 4)

    const stopFile = env('STOP', '/tmp/weak-link.stop')
    let told = 0
    let toldOver = 0
    while (!existsSync(stopFile)) {
      await new Promise((next) => setTimeout(next, 250))
      // What the hub says of each stream that ended, as it ends.
      const ended = linesOf(logger, 'media stream ended')
      for (const line of ended.slice(told)) write({ side: 'hub', cell: env('CELL'), ...line })
      told = ended.length
      // And of each connection, with what the sender of a data channel did under it.
      const over = linesOf(logger, 'media session ended')
      for (const { meta } of over.slice(toldOver)) {
        write({ side: 'hub-connection', cell: env('CELL'), meta, sctp: sctp.take() })
      }
      toldOver = over.length
    }
    clearInterval(ticker)
    await served?.dispose()
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    expect(plane).not.toBeNull()
  })
})

/**
 * The page's end of a connection as the hub hands it on. What is said before the socket is open
 * waits for it.
 */
function dial(purpose?: ConnectionPurpose): DialCarrier {
  if (env('CARRIER') === 'channel') return dialChannel(purpose)
  return (events) => {
    const headers = callerHeaders()
    const asked = purpose === 'sound' ? `?${SOUND_CONNECTION_QUERY}=1` : ''
    const url = `ws://${HOST}:${String(PORT)}/${asked}`
    const ws = new WebSocket(url, [MEDIA_SUBPROTOCOL], { headers })
    let waiting: readonly (string | Uint8Array)[] = []
    ws.on('error', () => {})
    ws.on('open', () => {
      for (const message of waiting) ws.send(message)
      waiting = []
    })
    ws.on('message', (data: Buffer, binary: boolean) =>
      events.message(binary ? data : data.toString('utf8')),
    )
    ws.on('close', (code) => events.closed(code))
    return {
      kind: 'websocket',
      get waitingBytes() {
        return ws.bufferedAmount
      },
      send: (data) => {
        if (ws.readyState === ws.OPEN) ws.send(data)
        else if (ws.readyState === ws.CONNECTING) waiting = [...waiting, data]
      },
      close: () => ws.terminate(),
    }
  }
}

/** The first line of an answer that stays open for as long as the connection does. */
async function firstLineOf(res: Response): Promise<string> {
  const reader = res.body?.getReader()
  const decoder = new TextDecoder()
  let text = ''
  while (reader !== undefined && !text.includes('\n')) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  return text.split('\n')[0] ?? ''
}

function answerOf(line: string): string {
  const read: unknown = JSON.parse(line)
  if (typeof read === 'object' && read !== null && 'answer' in read) {
    if (typeof read.answer === 'string') return read.answer
  }
  throw new Error(`no answer: ${line}`)
}

/** The same end over one data channel of the real WebRTC stack, as an app makes it at home. */
function dialChannel(purpose?: ConnectionPurpose): DialCarrier {
  return (events) => {
    const caller = new ChannelCaller()
    const { channel } = caller
    const asked = purpose === 'sound' ? `?${SOUND_CONNECTION_QUERY}=1` : ''
    const line = new AbortController()
    let waiting: readonly (string | Uint8Array)[] = []
    let over = false
    const end = (): void => {
      if (over) return
      over = true
      events.closed(null)
      line.abort()
      void caller.close()
    }
    channel.onMessage.subscribe((data) =>
      events.message(typeof data === 'string' ? data : new Uint8Array(data)),
    )
    channel.stateChanged.subscribe((state) => {
      if (state === 'closed') return end()
      if (state !== 'open') return
      for (const message of waiting) channel.send(toSend(message))
      waiting = []
    })
    void (async () => {
      const res = await fetch(`http://${HOST}:${String(PORT)}/${asked}`, {
        method: 'POST',
        headers: callerHeaders(),
        body: await caller.offer(),
        signal: line.signal,
      })
      await caller.take(answerOf(await firstLineOf(res)))
    })().catch(end)
    return {
      kind: 'datachannel',
      get waitingBytes() {
        return channel.bufferedAmount
      },
      send: (data) => {
        if (channel.readyState === 'open') channel.send(toSend(data))
        else if (channel.readyState === 'connecting') waiting = [...waiting, data]
      },
      close: end,
    }
  }
}

const toSend = (message: string | Uint8Array): string | Buffer =>
  typeof message === 'string' ? message : Buffer.from(message)

const realClock = {
  now: () => performance.now(),
  after: (ms: number, run: () => void) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

/** @param movesSound the page may make its connection for sound alone, as on a weak line. */
function follow(scenario: LiveTestScenario, movesSound = false): Promise<LiveTestReport> {
  return runLiveTest({
    scenario,
    camera: CAMERA,
    accept: ACCEPT,
    dial: (purpose) => (purpose === 'sound' && !movesSound ? null : dial(purpose)),
    clock: realClock,
  })
}

/** The numbers of one end, and the moments that explain them. */
function rowOf(what: string, rep: number, { receiving, timeline }: LiveTestReport): object {
  const { steps: _steps, ...numbers } = receiving
  const told = timeline
    .filter(({ what: event }) => event !== 'state' && event !== 'run')
    .map(({ atMs, what: event, detail }) => `${String(Math.round(atMs))} ${event} ${detail ?? ''}`)
  return {
    side: what,
    cell: env('CELL'),
    variant: env('VARIANT'),
    rep,
    ...numbers,
    told: told.slice(0, 60),
  }
}

describe.skipIf(ROLE !== 'receiver')('the receiving end of a weak line', () => {
  it('follows its streams and writes what arrived', { timeout: 0 }, async () => {
    const durationMs = Number(env('SECONDS', '20')) * 1000
    const watch = env('WATCH', 'live-low') === 'live-auto' ? 'live-auto' : 'live-low'
    /** The sound on a connection of its own, beside the one of the pictures. */
    const apart = env('SOUND') === 'apart'
    vi.setConfig({ testTimeout: 0 })
    for (let rep = 0; rep < Number(env('REPS', '1')); rep += 1) {
      // The moment the line may begin to change, for who shapes it.
      writeFileSync(`${env('MARK', '/tmp/weak-link.mark')}.${String(rep)}`, '')
      if (env('SOUND') === 'moved') {
        // The sound of a page: with the pictures until the page's own rule sees it arrive late for
        // them. It may never move; the `sound` row says where it travelled and what each place brought.
        const moved = await follow(
          { watch, audio: true, durationMs, line: { kind: 'as-is' } },
          true,
        )
        write(rowOf('pictures', rep, moved))
        write({ side: 'sound', cell: env('CELL'), variant: env('VARIANT'), rep, ...moved.sound })
        await new Promise((next) => setTimeout(next, 2_000))
        continue
      }
      const pictures = follow({ watch, audio: !apart, durationMs, line: { kind: 'as-is' } })
      const sound = apart
        ? follow({ watch: 'sound', audio: true, durationMs, line: { kind: 'as-is' } })
        : null
      write(rowOf('pictures', rep, await pictures))
      if (sound !== null) write(rowOf('sound', rep, await sound))
      await new Promise((next) => setTimeout(next, 2_000))
    }
    expect(existsSync(OUT)).toBe(true)
  })
})
