/**
 * The addon stops: every replay it has open is ended, and the stop waits for it (planning#1751). A replay
 * that loses its `TEARDOWN` with the process holds the camera until the camera gives up by itself.
 */
import { mkdtemp } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { HikvisionClipRow } from '../clip-catalog.js'
import type { HikvisionClipCamera } from '../clip-service.js'
import { openRtspReplay } from '../rtsp/rtsp-replay-session.js'
import { QuietCamera, type Verb } from './quiet-camera.js'

const ROW: HikvisionClipRow = {
  clipKey: 'd'.repeat(40),
  trackId: 101,
  fileName: 'ch01_1',
  startMs: 1_790_000_000_000,
  endMs: 1_790_000_019_000,
  playbackPath: '/Streaming/tracks/101/?starttime=x&endtime=y',
  sizeBytes: 1,
  recordTypes: ['motion'],
}

vi.mock('../clip-catalog.js', () => ({
  readStorageState: async () => ({ kind: 'present' }),
  readArchivedTracks: async () => [{ id: 101, enabled: true, isVideo: true }],
  listClipRows: async () => ({ kind: 'ok', rows: [ROW], pages: 1 }),
}))

const { createClipService } = await import('../clip-service.js')
type ClipService = ReturnType<typeof createClipService>

const quiet = (): void => {}
const logger: IScopedLogger = {
  ...{ info: quiet, warn: quiet, error: quiet, debug: quiet },
  child: () => logger,
  withTags: () => logger,
}

let camera: QuietCamera | null = null
afterEach(async () => {
  await camera?.close()
  camera = null
})

const DEVICE = 1436

const serve = async (
  holds: Verb | null,
  isSlowToClose = false,
): Promise<{ service: ClipService; made: QuietCamera }> => {
  const made = new QuietCamera(holds, isSlowToClose)
  camera = made
  const port = await made.listen()
  // A documented test boundary, as in `clip-service-replay-lane.spec.ts`: this path never calls it.
  const client = {} as unknown as HikvisionClipCamera['client']
  const service = createClipService({
    resolveFfmpeg: async () => '/deps/ffmpeg-pinned',
    dataDir: await mkdtemp(join(tmpdir(), 'hik-stop-')),
    logger,
    resolveCamera: async () => ({
      ...{ deviceId: DEVICE, host: '127.0.0.1', username: 'u', password: 'p', client },
    }),
    openReplay: (target, handlers, deps) => openRtspReplay({ ...target, port }, handlers, deps),
    spawnMux: () => {
      throw new Error('no picture comes, so nothing is muxed')
    },
  })
  await service.provider.listClips?.({
    ...{ deviceId: DEVICE, since: ROW.startMs - 1, until: ROW.endMs + 1 },
    provider: 'provider-hikvision',
  })
  return { service, made }
}

const answer = (): ServerResponse => {
  const res = {
    ...{ headersSent: false, write: () => true },
    ...{ writeHead: () => res, once: () => res, end: () => res, destroy: () => res },
  }
  return res as unknown as ServerResponse
}
const ask = (extension: string): IncomingMessage =>
  ({
    ...{ method: 'GET', url: `/${String(DEVICE)}/${ROW.clipKey}${extension}`, headers: {} },
  }) as unknown as IncomingMessage

const WAYS: readonly [string, (service: ClipService) => Promise<void>][] = [
  ['a stream', (service) => service.streamHandler(ask('.mp4'), answer())],
  ['a file', (service) => service.mediaHandler(ask('.mp4'), answer())],
  ['a still', (service) => service.thumbHandler(ask(''), answer())],
]

describe('the stop of the clips', () => {
  it.each(WAYS)('ends the replay of %s that plays, and waits for it', async (_name, begin) => {
    const { service, made } = await serve(null)
    const asked = begin(service)
    await made.sees('PLAY')
    await service.dispose()
    expect(made.verbs.at(-1)).toBe('TEARDOWN')
    await asked
  })

  it.each(WAYS)('ends the replay of %s that waits for its SETUP', async (_name, begin) => {
    const { service, made } = await serve('SETUP')
    const asked = begin(service)
    await made.sees('SETUP')
    const stopped = service.dispose()
    await new Promise((resolve) => setTimeout(resolve, 50))
    made.release()
    await stopped
    expect(made.verbs).toEqual(['DESCRIBE', 'SETUP', 'TEARDOWN'])
    await asked
  })

  it('is done before the hub kills the runner, with a camera as slow as it is waited for', async () => {
    const { service, made } = await serve('SETUP', true)
    const asked = service.streamHandler(ask('.mp4'), answer())
    await made.sees('SETUP')
    const startedAt = performance.now()
    const stopped = service.dispose()
    await new Promise((resolve) => setTimeout(resolve, 1_700))
    made.release()
    await stopped
    // A hub that stops as a whole gives its runners 3 s.
    expect(performance.now() - startedAt).toBeLessThan(2_800)
    await vi.waitFor(() => expect(made.verbs.at(-1)).toBe('TEARDOWN'))
    await asked
  })

  it('opens none after it', async () => {
    const { service, made } = await serve(null)
    await service.dispose()
    for (const [, begin] of WAYS) await begin(service)
    expect(made.verbs).toEqual([])
  })

  it('an ask that waits for the camera leaves', async () => {
    const { service, made } = await serve(null)
    const playing = service.streamHandler(ask('.mp4'), answer())
    await made.sees('PLAY')
    const waiting = service.mediaHandler(ask('.mp4'), answer())
    await service.dispose()
    await Promise.all([playing, waiting])
    expect(made.verbs.filter((verb) => verb === 'PLAY')).toHaveLength(1)
  })
})
