/**
 * A clip stream that begins at a position (planning#1751): what the dial says, what the camera is asked
 * for, and what the answer names as its beginning. Over the real dial listener; the camera and the mux
 * are made up.
 */
import { ChildProcess } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { get, type IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HikvisionClipRow } from '../clip-catalog.js'
import { clipKeyFor } from '../clip-identity.js'
import type { openRtspReplay, RtspReplayTarget } from '../rtsp/rtsp-replay-session.js'

const START = Date.UTC(2026, 8, 22, 15, 27, 42)
const ROW: HikvisionClipRow = {
  clipKey: clipKeyFor(101, 'ch01_00000000447001'),
  trackId: 101,
  fileName: 'ch01_00000000447001',
  startMs: START,
  endMs: START + 19_000,
  playbackPath: '/Streaming/tracks/101/?starttime=20260922T152742Z&endtime=20260922T152801Z',
  sizeBytes: 1,
  recordTypes: ['motion'],
}

vi.mock('../clip-catalog.js', () => ({
  readStorageState: async () => ({ kind: 'present' }),
  readArchivedTracks: async () => [{ id: 101, enabled: true, isVideo: true }],
  listClipRows: async () => ({ kind: 'ok', rows: [ROW], pages: 1 }),
}))
const { createClipService } = await import('../clip-service.js')
const { HikvisionIsapiClient } = await import('../../hikvision-isapi-client.js')

const warn = vi.fn()
const logger: IScopedLogger = {
  info: vi.fn(),
  warn,
  error: vi.fn(),
  debug: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

/** Gives back what it takes, and ends with its input. */
function mux(): ChildProcess {
  const [input, output, errors, sound] = [0, 1, 2, 3].map(() => new PassThrough())
  if (!input || !output || !errors || !sound) throw new Error('no pipes')
  const child = Object.assign(new ChildProcess(), {
    ...{ stdin: input, stdout: output, stderr: errors, kill: () => true },
  })
  Object.defineProperty(child, 'stdio', { value: [input, output, errors, sound, null] })
  input.on('data', (chunk) => output.write(chunk))
  input.on('end', () => {
    output.end()
    output.on('end', () => child.emit('close', 0))
  })
  return child
}

afterEach(() => void vi.clearAllMocks())

/** Plays `deliveredMs` of pictures, 10 a second. */
async function rig(deliveredMs: number) {
  const targets: RtspReplayTarget[] = []
  const openReplay: typeof openRtspReplay = async (target, handlers) => {
    targets.push(target)
    setImmediate(() => {
      for (let atMs = 0; atMs <= 1_000; atMs += 100) {
        handlers.onVideo({ bytes: Buffer.alloc(64), timestamp: atMs * 90, keyframe: atMs === 0 })
      }
    })
    return {
      ended: new Promise((resolve) => {
        setTimeout(() => resolve({ kind: 'complete', deliveredMs }), 30)
      }),
      video: {
        ...{ kind: 'video', codec: 'h265', payloadType: 96, clockRate: 90_000 },
        ...{ control: 'trackID=1', parameterSets: [] },
      },
      hasAudio: false,
      close: async () => {},
    }
  }
  const service = createClipService({
    resolveFfmpeg: async () => '/none',
    dataDir: await mkdtemp(join(tmpdir(), 'hik-pos-')),
    logger,
    resolveCamera: async () => ({
      ...{ deviceId: 7, host: '203.0.113.1', username: 'u', password: 'p' },
      client: new HikvisionIsapiClient({
        ...{ host: '203.0.113.1', port: 80, https: false, username: 'u', password: 'p' },
      }),
    }),
    openReplay,
    spawnMux: mux,
  })
  const provider = 'provider-hikvision'
  const clips = await service.provider.listClips({
    ...{ deviceId: 7, since: START - 1, until: START + 20_000, provider },
  })
  const clipId = clips[0]?.id ?? ''
  return {
    targets,
    dial: (startMs?: number) =>
      service.provider.dialClipStream?.({
        ...{ deviceId: 7, clipId, provider },
        ...(startMs === undefined ? {} : { startMs }),
      }),
  }
}

const headersOf = (url: string): Promise<IncomingHttpHeaders> =>
  new Promise((resolve, reject) => {
    get(url, (res) => {
      res.resume()
      res.on('end', () => resolve(res.headers))
    }).on('error', reject)
  })

describe('a clip stream that begins at a position', () => {
  it('says on every dial that it can, and asks the camera for the whole second before', async () => {
    const { targets, dial } = await rig(9_000)
    const whole = await dial()
    expect(whole).toMatchObject({ startsAnywhere: true })
    expect(await headersOf(whole?.url ?? '')).not.toHaveProperty('x-dominevo-clip-start-ms')
    const later = await dial(10_700)
    const headers = await headersOf(later?.url ?? '')
    expect(headers['x-dominevo-clip-start-ms']).toBe('10000')
    expect(targets.map(({ range }) => range)).toEqual([undefined, 'clock=20260922T152752Z-'])
  })

  it('never asks behind the end: a camera ends the whole session for that', async () => {
    const { targets, dial } = await rig(1_000)
    const headers = await headersOf((await dial(90_000))?.url ?? '')
    expect(headers['x-dominevo-clip-start-ms']).toBe('18000')
    expect(targets[0]?.range).toBe('clock=20260922T152800Z-')
  })

  it('is short only when what comes after its beginning is', async () => {
    const { dial } = await rig(9_000)
    const short = (): number =>
      warn.mock.calls.filter(([, extras]) => extras?.meta?.branch === 'stream-short').length
    await headersOf((await dial(10_000))?.url ?? '')
    expect(short()).toBe(0)
    await headersOf((await dial(5_000))?.url ?? '')
    expect(short()).toBe(1)
  })
})
