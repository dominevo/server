import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  createSessionDecodeCoordinator,
  type ForkedChildLike,
} from '../session-decode-coordinator.js'
import { SpsParseEpisodes, spsParseStreamOf } from '../sps-parse-episode.js'
import type { VideoFrameSource } from '../video-frame-generator.js'
import { isWorkerReply, type WorkerReply } from '../worker-protocol.js'
import { testLease } from './test-lease-knobs.js'

interface Said {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly deviceId: unknown
  readonly meta: Record<string, unknown> | undefined
}

function recording(said: Said[]): IScopedLogger {
  const at =
    (level: Said['level']) =>
    (
      message: string,
      extras?: { tags?: { deviceId?: unknown }; meta?: Record<string, unknown> },
    ) => {
      said.push({ level, message, deviceId: extras?.tags?.deviceId, meta: extras?.meta })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const CAM7 = { deviceId: 7, stream: 'a' }

describe('SpsParseEpisodes', () => {
  it('two streams of one camera have an episode each: one that parses does not end the other', () => {
    const said: Said[] = []
    const logger = recording(said)
    const episodes = new SpsParseEpisodes()
    const high = spsParseStreamOf({
      deviceId: 7,
      restreamUrl: 'rtsp://127.0.0.1:8554/tokHigh/muted-detection/preroll-0',
    })
    const low = spsParseStreamOf({ deviceId: 7, restreamUrl: 'rtsp://127.0.0.1:8554/tokLow/muted' })
    for (let i = 0; i < 5; i += 1) {
      episodes.record(high, { status: 'failed', code: -22 }, logger)
      episodes.record(low, { status: 'parsed' }, logger)
    }
    expect(said.map((l) => l.level)).toEqual(['warn', 'debug', 'debug', 'debug', 'debug'])
    // The same stream dialled with another intent is the same stream.
    episodes.record(
      spsParseStreamOf({ deviceId: 7, restreamUrl: 'rtsp://127.0.0.1:8554/tokHigh/muted' }),
      { status: 'parsed' },
      logger,
    )
    expect(said.at(-1)).toMatchObject({ level: 'info', meta: { failedDials: 5 } })
    expect(JSON.stringify(said)).not.toContain('tokHigh')
  })

  it('warns at the first failure, debugs the repeats, says info when it parses again', () => {
    const said: Said[] = []
    const logger = recording(said)
    const episodes = new SpsParseEpisodes()
    episodes.record(CAM7, { status: 'parsed' }, logger)
    expect(said).toEqual([])
    episodes.record(CAM7, { status: 'failed', code: -22 }, logger)
    episodes.record(CAM7, { status: 'failed', code: -22 }, logger)
    episodes.record(CAM7, { status: 'failed', code: -22 }, logger)
    expect(said.map((l) => l.level)).toEqual(['warn', 'debug', 'debug'])
    expect(said[0]?.message).toContain('SPS parse from SDP extradata failed (-22)')
    expect(said.every((l) => l.deviceId === 7)).toBe(true)
    episodes.record(CAM7, { status: 'failed', code: -1 }, logger)
    expect(said.at(-1)?.level).toBe('warn')
    episodes.record(CAM7, { status: 'parsed' }, logger)
    expect(said.at(-1)).toMatchObject({ level: 'info', deviceId: 7, meta: { failedDials: 4 } })
    episodes.record(CAM7, { status: 'parsed' }, logger)
    expect(said).toHaveLength(5)
  })

  it('each camera has its own episode', () => {
    const said: Said[] = []
    const logger = recording(said)
    const episodes = new SpsParseEpisodes()
    episodes.record(CAM7, { status: 'failed', code: -38 }, logger)
    episodes.record({ deviceId: 8, stream: 'a' }, { status: 'failed', code: -38 }, logger)
    episodes.record(CAM7, { status: 'failed', code: -38 }, logger)
    expect(said.map((l) => [l.level, l.deviceId])).toEqual([
      ['warn', 7],
      ['warn', 8],
      ['debug', 7],
    ])
  })

  it('says a long failure again, with how long and how many dials', () => {
    let t = 0
    const said: Said[] = []
    const logger = recording(said)
    const episodes = new SpsParseEpisodes(() => t)
    episodes.record(CAM7, { status: 'failed', code: -22 }, logger)
    t = 6 * 60 * 60 * 1000
    episodes.record(CAM7, { status: 'failed', code: -22 }, logger)
    expect(said.map((l) => l.level)).toEqual(['warn', 'warn'])
    expect(said[1]?.meta).toEqual({ stillFailingForMs: t, dials: 2 })
  })
})

describe('the SPS parse of a camera across decode workers', () => {
  const source: VideoFrameSource = { restreamUrl: 'rtsp://cam/7', deviceId: 7, codec: 'h264' }

  interface FakeChild {
    readonly child: ForkedChildLike
    emit(reply: WorkerReply): void
  }

  function fakeChild(): FakeChild {
    const handlers: Array<(m: unknown) => void> = []
    const child: ForkedChildLike = {
      send: () => undefined,
      on: (ev, cb) => {
        if (ev === 'message') handlers.push(cb)
      },
      kill: vi.fn(),
    }
    return { child, emit: (reply) => handlers.forEach((h) => h(reply)) }
  }

  /** One decode session: a new worker that dials once, reports its parse, yields a frame, ends. */
  async function session(
    said: Said[],
    spsParse: SpsParseEpisodes,
    outcome: Extract<WorkerReply, { kind: 'spsParse' }>['outcome'],
  ): Promise<void> {
    const fake = fakeChild()
    const coordinator = createSessionDecodeCoordinator({
      fork: () => fake.child,
      lease: testLease,
      hwaccel: () => null,
      logger: recording(said),
      spsParse,
    })
    const frames = coordinator.generateVideoFrames(source, { fps: 10, format: 'rgb' })
    const next = frames.next()
    fake.emit({ kind: 'spsParse', outcome })
    fake.emit({ kind: 'frame', frameId: 1, timestamp: 1, width: 64, height: 36, format: 'rgb' })
    await next
    await frames.return()
  }

  it('twenty sessions that fail the same way are one warning, and the recovery is said once', async () => {
    const said: Said[] = []
    const spsParse = new SpsParseEpisodes()
    for (let i = 0; i < 20; i += 1) await session(said, spsParse, { status: 'failed', code: -38 })
    const lines = (): Said[] =>
      said.filter((l) => l.message.includes('SPS parse from SDP extradata'))
    expect(lines().map((l) => l.level)).toEqual(['warn', ...Array<string>(19).fill('debug')])
    expect(lines().every((l) => l.deviceId === 7)).toBe(true)

    await session(said, spsParse, { status: 'parsed' })
    await session(said, spsParse, { status: 'parsed' })
    expect(lines().at(-1)).toMatchObject({ level: 'info', meta: { failedDials: 20, was: '-38' } })
    expect(lines()).toHaveLength(21)
  })

  it('the report is a valid worker reply; a malformed one is refused', () => {
    expect(isWorkerReply({ kind: 'spsParse', outcome: { status: 'parsed' } })).toBe(true)
    expect(isWorkerReply({ kind: 'spsParse', outcome: { status: 'failed', code: -38 } })).toBe(true)
    expect(isWorkerReply({ kind: 'spsParse', outcome: { status: 'failed' } })).toBe(false)
    expect(isWorkerReply({ kind: 'spsParse', outcome: { status: 'not-attempted' } })).toBe(false)
    expect(isWorkerReply({ kind: 'spsParse' })).toBe(false)
  })
})
