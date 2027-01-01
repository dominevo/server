/**
 * The two ends of the live protocol on a line that is shaped outside them, for numbers of a real
 * kernel: the hub's end (`serveMediaSocket`, a synthetic camera and its sound) and the receiving end
 * (`runLiveTest` over a real web socket) are two processes, each started by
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
  encodeMediaText,
  type LiveTestReport,
  type LiveTestScenario,
  MEDIA_REACH_HEADER,
  MEDIA_SUBPROTOCOL,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { FakeSounds } from '../../camera-sound/__tests__/fixtures/fake-sounds.js'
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
import { type LiveTestLink, runLiveTest } from '../live-test.js'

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

describe.skipIf(ROLE !== 'hub')('the hub end of a weak line', () => {
  it('serves its camera until it is told to stop', { timeout: 0 }, async () => {
    const logger = specLogger()
    const clock = new FakeClock()
    const sounds = new FakeSounds(new Set(STREAMS.keys()))
    let plane: AddonDataPlaneServeOptions | null = null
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
    })
    const server = createServer()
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
    while (!existsSync(stopFile)) {
      await new Promise((next) => setTimeout(next, 250))
      // What the hub says of each stream that ended, as it ends.
      const ended = linesOf(logger, 'media stream ended')
      for (const line of ended.slice(told)) write({ side: 'hub', cell: env('CELL'), ...line })
      told = ended.length
    }
    clearInterval(ticker)
    await served?.dispose()
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    expect(plane).not.toBeNull()
  })
})

let dials = 0

/** A connection as the hub hands it on, past its `hello` and `welcome`. */
async function dial(): Promise<{ readonly link: LiveTestLink; close(): void }> {
  const headers = {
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
  const ws = new WebSocket(`ws://${HOST}:${String(PORT)}/`, [MEDIA_SUBPROTOCOL], { headers })
  ws.on('error', () => {})
  // Listened for from the start: on a slow line the first message can come with the answer itself.
  const welcomed = new Promise<void>((done, failed) => {
    ws.once('message', () => done())
    ws.once('close', () => failed(new Error('closed before its welcome')))
  })
  await new Promise<void>((done, failed) => {
    ws.once('open', () => done())
    ws.once('error', failed)
  })
  ws.send(encodeMediaText({ t: 'hello', caps: [] }))
  await welcomed
  return {
    link: {
      say: (message) => {
        if (ws.readyState === ws.OPEN) ws.send(encodeMediaText(message))
      },
      listen: (heard) => {
        const told = (data: Buffer, binary: boolean): void =>
          heard(binary ? data : data.toString('utf8'))
        ws.on('message', told)
        return () => void ws.off('message', told)
      },
    },
    close: () => ws.terminate(),
  }
}

const realClock = {
  now: () => performance.now(),
  after: (ms: number, run: () => void) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

/**
 * The sound of a page that moves it: with the pictures at first, then on a connection of its own,
 * and no longer with the pictures from the first frame that arrives there.
 */
async function followMoved(
  watch: LiveTestScenario['watch'],
  durationMs: number,
  moveAfterMs: number,
): Promise<readonly [pictures: LiveTestReport, sound: LiveTestReport]> {
  const first = await dial()
  let stream: number | null = null
  const beside: LiveTestLink = {
    say: (message) => {
      if (message.t === 'open') stream = message.stream
      first.link.say(message)
    },
    listen: first.link.listen,
  }
  const pictures = runLiveTest({
    scenario: { watch, audio: true, durationMs, line: { kind: 'as-is' } },
    camera: CAMERA,
    accept: ACCEPT,
    link: beside,
    clock: realClock,
  }).finally(() => first.close())
  await new Promise((next) => setTimeout(next, moveAfterMs))
  const second = await dial()
  // The first frame of sound is the second message in bytes: its config comes before it.
  let heard = 0
  const stop = second.link.listen((data) => {
    if (typeof data === 'string' || (heard += 1) < 2) return
    stop()
    if (stream !== null) first.link.say({ t: 'setAudio', stream, on: false })
  })
  const sound = runLiveTest({
    scenario: {
      watch: 'sound',
      audio: true,
      durationMs: durationMs - moveAfterMs - 500,
      line: { kind: 'as-is' },
    },
    camera: CAMERA,
    accept: ACCEPT,
    link: second.link,
    clock: realClock,
  }).finally(() => second.close())
  return [await pictures, await sound]
}

async function follow(scenario: LiveTestScenario): Promise<LiveTestReport> {
  const { link, close } = await dial()
  const report = await runLiveTest({
    scenario,
    camera: CAMERA,
    accept: ACCEPT,
    link,
    clock: realClock,
  })
  close()
  return report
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
        const moveAfterMs = Number(env('MOVE_AFTER', '3')) * 1000
        const [beside, moved] = await followMoved(watch, durationMs, moveAfterMs)
        write(rowOf('pictures', rep, beside))
        write(rowOf('sound', rep, moved))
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
