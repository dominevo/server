/**
 * Every way out of a replay gives the camera's one playback slot back, and nobody dials before it is back
 * (planning#1751). A page that jumps quickly leaves a replay while it is still being opened: that replay
 * played for nobody and held the camera until its own timeout.
 */
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import type { HikvisionClipRow } from '../clip-catalog.js'
import { type ClipStreamSink, createClipStreamProducer } from '../clip-stream.js'
import { createReplayLane } from '../replay-lane.js'
import { openRtspReplay, type RtspReplaySession } from '../rtsp/rtsp-replay-session.js'

const sdp = readFileSync(join(import.meta.dirname, 'fixtures', 'replay-3833.sdp'), 'utf8')

const logger: IScopedLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

const ROW: HikvisionClipRow = {
  clipKey: 'c'.repeat(40),
  trackId: 101,
  fileName: 'ch01_00000000447001',
  startMs: Date.UTC(2026, 8, 22, 15, 27, 42),
  endMs: Date.UTC(2026, 8, 22, 15, 28, 1),
  playbackPath: '/Streaming/tracks/101/?starttime=x&endtime=y',
  sizeBytes: 1,
  recordTypes: ['motion'],
}

type Verb = 'DESCRIBE' | 'SETUP' | 'PLAY'

/** Answers as the camera does, except for the verb it is told to keep waiting. */
class QuietCamera {
  readonly verbs: string[] = []
  readonly heads: string[] = []
  readonly sockets = new Set<Socket>()
  /** Lets the answer that is held go. */
  release = (): void => {}
  private server: Server | null = null

  constructor(private readonly holds: Verb | null) {}

  async listen(): Promise<number> {
    const server = createServer((socket) => this.serve(socket))
    this.server = server
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address: AddressInfo | string | null = server.address()
    return address === null || typeof address === 'string' ? 0 : address.port
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    await new Promise<void>((done) =>
      this.server === null ? done() : this.server.close(() => done()),
    )
  }

  async sees(verb: string): Promise<void> {
    await vi.waitFor(() => expect(this.verbs).toContain(verb))
  }

  private serve(socket: Socket): void {
    this.sockets.add(socket)
    socket.on('close', () => this.sockets.delete(socket))
    socket.on('error', () => {})
    let buffer = ''
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('latin1')
      for (let end = buffer.indexOf('\r\n\r\n'); end !== -1; end = buffer.indexOf('\r\n\r\n')) {
        const head = buffer.slice(0, end)
        buffer = buffer.slice(end + 4)
        const verb = head.split(' ')[0] ?? ''
        this.verbs.push(verb)
        this.heads.push(head)
        const answer = (): void => {
          socket.write(this.answerTo(verb, /CSeq: (\d+)/.exec(head)?.[1] ?? '1'))
        }
        if (verb === this.holds) this.release = answer
        else answer()
      }
    })
  }

  private answerTo(verb: string, cseq: string): string {
    const ok = `RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\n`
    if (verb === 'DESCRIBE') return `${ok}Content-Length: ${String(sdp.length)}\r\n\r\n${sdp}`
    return `${ok}Session: 77;timeout=60\r\n\r\n`
  }
}

let camera: QuietCamera | null = null
afterEach(async () => {
  await camera?.close()
  camera = null
})

const start = async (holds: Verb | null) => {
  const made = new QuietCamera(holds)
  camera = made
  const port = await made.listen()
  const abort = new AbortController()
  const opening = openRtspReplay(
    { host: '127.0.0.1', port, username: 'u', password: 'p', playbackPath: ROW.playbackPath },
    { onVideo: () => {} },
    { logger, deviceId: 1, signal: abort.signal },
  )
  const outcome = opening.then(
    (session): RtspReplaySession | string => session,
    (err: unknown) => (err instanceof Error ? err.message : String(err)),
  )
  return { camera: made, abort, outcome }
}

describe('a replay that is given up while it is opened', () => {
  it('waits for the answer to its SETUP, and tears that session down', async () => {
    const { camera: made, abort, outcome } = await start('SETUP')
    await made.sees('SETUP')
    abort.abort()
    // Without the name of the session there is nothing to tear down yet.
    made.release()
    expect(await outcome).toContain('given up')
    expect(made.verbs).toEqual(['DESCRIBE', 'SETUP', 'TEARDOWN'])
    expect(made.heads.at(-1)).toContain('Session: 77')
    await vi.waitFor(() => expect(made.sockets.size).toBe(0))
  })

  it('leaves at once while there is no session yet', async () => {
    const { camera: made, abort, outcome } = await start('DESCRIBE')
    await made.sees('DESCRIBE')
    abort.abort()
    expect(await outcome).toContain('given up')
    await vi.waitFor(() => expect(made.sockets.size).toBe(0))
    expect(made.verbs).toEqual(['DESCRIBE'])
  })

  it('a camera that closes in the middle of the handshake is an answer, not a wait', async () => {
    const { camera: made, outcome } = await start('SETUP')
    await made.sees('SETUP')
    for (const socket of made.sockets) socket.destroy()
    expect(typeof (await outcome)).toBe('string')
  })

  it('a refusal is told only when the socket is gone', async () => {
    const { camera: made, outcome } = await start('PLAY')
    await made.sees('PLAY')
    for (const socket of made.sockets) socket.write('RTSP/1.0 500 Internal Server Error\r\n\r\n')
    expect(await outcome).toContain('PLAY answered 500')
    expect(made.verbs.at(-1)).toBe('TEARDOWN')
    await vi.waitFor(() => expect(made.sockets.size).toBe(0))
  })
})

interface Peer {
  readonly sink: ClipStreamSink
  leaves(): void
}

const peer = (): Peer => {
  let left = (): void => {}
  return {
    leaves: () => left(),
    sink: {
      begin: () => {},
      write: () => true,
      onceDrain: () => {},
      onceClose: (listener) => {
        left = listener
      },
      end: () => {},
      destroy: () => {},
    },
  }
}

describe('a peer that leaves while the replay is opened', () => {
  it('is over only when that replay is closed', async () => {
    const steps: string[] = []
    let opened = (_: RtspReplaySession): void => {}
    const producer = createClipStreamProducer({
      logger,
      resolveFfmpeg: async () => '/deps/ffmpeg-pinned',
      openReplay: () =>
        new Promise((resolve) => {
          opened = resolve
        }),
    })
    const { sink, leaves } = peer()
    const camera = { deviceId: 1, host: 'h', username: 'u', password: 'p' }
    const over = producer
      .stream({ camera, row: ROW, audio: 'none', sink })
      .then(() => steps.push('over'))
    await vi.waitFor(() => expect(opened.length).toBe(1))
    await new Promise((resolve) => setTimeout(resolve, 5))
    leaves()
    await new Promise((resolve) => setTimeout(resolve, 5))
    opened({
      ended: new Promise(() => {}),
      video: {
        ...{ kind: 'video', codec: 'h265', payloadType: 96, clockRate: 90_000 },
        ...{ control: 'trackID=1', parameterSets: [] },
      },
      hasAudio: false,
      close: async () => {
        steps.push('closed')
      },
    })
    await over
    expect(steps).toEqual(['closed', 'over'])
  })
})

describe('the asks that wait for a camera', () => {
  it('one that is given up never gets it, and the next one does not wait for it', async () => {
    const lane = createReplayLane({ logger, waitMs: 5_000 })
    const first = await lane.acquire(1, 'stream')
    const given: string[] = []
    const jumps = ['a', 'b', 'c'].map((name) => {
      const abort = new AbortController()
      const lease = lane.acquire(1, 'stream', undefined, abort.signal)
      void lease.then(({ kind }) => given.push(`${name} ${kind}`))
      return { abort, lease }
    })
    jumps[0]?.abort.abort()
    jumps[1]?.abort.abort()
    if (first.kind === 'held') first.release()
    expect(await jumps[2]?.lease).toMatchObject({ kind: 'held' })
    await Promise.all(jumps.map(({ lease }) => lease))
    expect(given.toSorted()).toEqual(['a abandoned', 'b abandoned', 'c held'])
  })

  it('goes from one to the next in the order they came', async () => {
    const lane = createReplayLane({ logger, waitMs: 5_000 })
    const first = await lane.acquire(1, 'stream')
    const second = lane.acquire(1, 'stream')
    const third = lane.acquire(1, 'file')
    if (first.kind === 'held') first.release()
    const got = await second
    // Nobody comes between a slot that is given back and whoever waits for it.
    expect(lane.held(1)).toBe(true)
    if (got.kind === 'held') got.release()
    expect(await third).toMatchObject({ kind: 'held' })
  })

  it('one that is gone before it asks is not given a free camera', async () => {
    const lane = createReplayLane({ logger })
    const lease = await lane.acquire(1, 'stream', undefined, AbortSignal.abort())
    expect(lease.kind).toBe('abandoned')
    expect(lane.held(1)).toBe(false)
  })
})
