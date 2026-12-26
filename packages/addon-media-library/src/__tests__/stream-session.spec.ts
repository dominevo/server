import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LibraryStream, MediaTranscodePlan } from '@dominevo/types'
import type { KeyframeIndexResult } from '../keyframe-index.js'
import type { PlayableFile } from '../library-store.js'
import {
  createMediaStreams,
  fileVersionOf,
  type MediaStreams,
  type StreamDeps,
} from '../stream-session.js'
import { recordingLogger, type RecordingLogger } from './helpers.js'

const PATH = '/films/secret-folder/a.mkv'
const TOKEN = 'tok-0123456789'
const SLOTS = { of: 'everybody' as const, used: 2, limit: 2 }
const ANN = { userId: 'ann', isAdmin: false }

const streamOf = (index: number, kind: LibraryStream['kind'], codec: string): LibraryStream => ({
  ...{ index, kind, codec, profile: null, language: null, channels: null, bitDepth: null },
  ...{ hdr: null, width: null, height: null, isDefault: false, isForced: false },
})

const fileOf = (container: string, video: string, audio: string): PlayableFile => ({
  path: PATH,
  row: {
    ...{ path: PATH, sizeBytes: 900, mtimeMs: 5, probedAt: 1, probeOk: true, container },
    ...{ durationMs: 20_000, chapters: [], probeError: null },
    streams: [streamOf(0, 'video', video), streamOf(1, 'audio', audio)],
  },
})

interface World {
  file: PlayableFile | null
  servable: string | null
  stat: { size: number; mtimeMs: number } | null
  index: KeyframeIndexResult
  mayUse: boolean
  transcoder: 'up' | 'down' | 'busy'
  indexReads: number
  starts: { itemId: string; userId: string; clientId: string; plan: MediaTranscodePlan }[]
}

describe('media streams', () => {
  let world: World
  let logger: RecordingLogger
  let streams: MediaStreams

  beforeEach(() => {
    logger = recordingLogger()
    world = {
      ...{ file: fileOf('mkv', 'h264', 'dts'), servable: '/real/a.mkv', mayUse: true },
      ...{ stat: { size: 1000, mtimeMs: 7 }, transcoder: 'up', indexReads: 0, starts: [] },
      index: { ok: true, index: { timesSec: [0, 3, 7, 14], durationSec: 21, bytesRead: 1 } },
    }
    const deps: StreamDeps = {
      file: async (userId) => (userId === 'ann' ? world.file : null),
      servable: async () => world.servable,
      stat: async () => world.stat,
      readIndex: async () => {
        world.indexReads += 1
        return world.index
      },
      mayUseMedia: async () => world.mayUse,
      logger,
      transcode: {
        start: async (input) => {
          world.starts.push(input)
          if (world.transcoder === 'down') throw new Error('no provider')
          if (world.transcoder === 'busy')
            return { ok: false, reason: 'converter-busy', slots: SLOTS }
          return {
            ok: true,
            streamId: 's1',
            url: `/addon/x/stream/${TOKEN}/index.m3u8`,
            renewEveryMs: 9,
          }
        },
        renew: async ({ userId }) => ({
          state: userId === 'ann' ? 'running' : 'ended',
          endReason: null,
          waitingFor: null,
        }),
        close: async () => ({ state: 'ended', endReason: 'closed', waitingFor: null }),
      },
    }
    streams = createMediaStreams(deps)
  })

  const open = (more: Partial<Parameters<MediaStreams['openStream']>[0]> = {}) =>
    streams.openStream({ itemId: 'm', clientId: 'phone', player: 'ios', caller: ANN, ...more })

  it('a film the player takes as it is starts nothing and reads nothing', async () => {
    world.file = fileOf('mp4', 'h264', 'aac')
    expect(await open()).toEqual({ delivery: 'original' })
    expect(world.starts).toEqual([])
    expect(world.indexReads).toBe(0)
  })

  it('hands the converter the plan, for the person of the session, and never a path', async () => {
    expect(await open({ positionMs: 8_500 })).toEqual({
      ...{ delivery: 'stream', streamId: 's1', url: `/addon/x/stream/${TOKEN}/index.m3u8` },
      ...{ renewEveryMs: 9, cause: 'container', soundConverted: true, audioStream: 1 },
    })
    expect(world.starts).toEqual([
      {
        ...{ itemId: 'm', userId: 'ann', clientId: 'phone' },
        plan: {
          ...{ videoStream: 0, videoCodec: 'h264', audioStream: 1, convertSound: true },
          ...{ segmentStartsSec: [0, 7, 14], durationSec: 21, startSec: 8.5 },
          ...{ size: 1000, mtimeMs: 7, cause: 'container' },
        },
      },
    ])
    expect(JSON.stringify(world.starts)).not.toContain('secret-folder')
  })

  it('logs why, and neither the address nor the path', async () => {
    await open()
    const text = JSON.stringify(logger.lines)
    expect(text).toContain('container')
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('secret-folder')
  })

  it('an unknown or hidden title is null, for an original as for a stream', async () => {
    expect(await open({ caller: { userId: 'bob', isAdmin: true } })).toBeNull()
    world.servable = null
    expect(await open()).toBeNull()
    expect(world.starts).toEqual([])
  })

  it.each([
    ['no-index', 'no-keyframe-index'],
    ['damaged', 'no-keyframe-index'],
    ['unsupported-container', 'no-keyframe-index'],
    ['unreadable', 'file-unreadable'],
  ] as const)('an index that is %s refuses as %s', async (reason, refusal) => {
    world.index = { ok: false, reason }
    expect(await open()).toEqual({
      delivery: 'refused',
      reason: refusal,
      cause: 'container',
      slots: null,
    })
    expect(world.starts).toEqual([])
  })

  it('the index is read once per version of the file; a refusal is read again', async () => {
    await open()
    await open()
    expect(world.indexReads).toBe(1)
    world.stat = { size: 1000, mtimeMs: 8 }
    world.index = { ok: false, reason: 'unreadable' }
    await open()
    await open()
    expect(world.indexReads).toBe(3)
  })

  it('a converter that is not there and one that is full are two answers', async () => {
    world.transcoder = 'down'
    expect(await open()).toMatchObject({
      ...{ delivery: 'refused', reason: 'converter-unavailable', slots: null },
    })
    world.transcoder = 'busy'
    expect(await open()).toEqual({
      ...{ delivery: 'refused', reason: 'converter-busy', cause: 'container', slots: SLOTS },
    })
  })

  it('a stream is renewed as the caller, whoever asks', async () => {
    expect(await streams.renewStream({ streamId: 's1', caller: ANN })).toMatchObject({
      state: 'running',
    })
    expect(
      await streams.renewStream({ streamId: 's1', caller: { userId: 'bob', isAdmin: true } }),
    ).toMatchObject({ state: 'ended' })
  })

  describe('what the converter is told', () => {
    const source = (userId = 'ann') => streams.conversionSource({ itemId: 'm', userId })
    it('the real path and the file as it is on the disk NOW', async () => {
      expect(await source()).toEqual({
        ...{ state: 'visible', path: '/real/a.mkv', size: 1000, mtimeMs: 7 },
      })
    })
    it('hidden for whoever may not see it, and for a person who may not use Media any more', async () => {
      expect(await source('bob')).toEqual({ state: 'hidden' })
      world.mayUse = false
      expect(await source()).toEqual({ state: 'hidden' })
    })
    it('a file that is not there is gone, not hidden', async () => {
      world.stat = null
      expect(await source()).toEqual({ state: 'gone' })
      world.servable = null
      expect(await source()).toEqual({ state: 'gone' })
    })
  })
})

describe('the version of a file', () => {
  it('is whole numbers, null when the file is not there, and an error for anything else', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dominevo-stream-version-'))
    try {
      const file = join(dir, 'a.mkv')
      writeFileSync(file, '12345')
      utimesSync(file, 1_700_000_000.1234, 1_700_000_000.1234)
      expect(await fileVersionOf(file)).toEqual({ size: 5, mtimeMs: 1_700_000_000_123 })
      expect(await fileVersionOf(join(dir, 'b.mkv'))).toBeNull()
      await expect(fileVersionOf(join(file, 'c.mkv'))).rejects.toThrow('ENOTDIR')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
