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
import type { SubtitleFile } from '../stream-subtitles.js'
import { recordingLogger, type RecordingLogger } from './helpers.js'

const PATH = '/films/secret-folder/a.mkv'
const TOKEN = 'tok-0123456789'
const SLOTS = { of: 'everybody' as const, used: 2, limit: 2 }
const ANN = { userId: 'ann', isAdmin: false }

const streamOf = (index: number, kind: LibraryStream['kind'], codec: string): LibraryStream => ({
  ...{ index, kind, codec, profile: null, language: null, channels: null, bitDepth: null },
  ...{
    hdr: null,
    width: null,
    height: null,
    isDefault: false,
    isForced: false,
    title: null,
    isHearingImpaired: false,
  },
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
  subtitleFiles: SubtitleFile[] | 'unreadable'
  transcoder: 'up' | 'down' | 'busy' | 'encoders' | 'off'
  /** Smaller pictures the converter makes at once. */
  maxEncodes: number | 'unreadable'
  indexReads: number
  limitReads: number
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
      subtitleFiles: [],
      maxEncodes: 2,
      ...{
        stat: { size: 1000, mtimeMs: 7 },
        transcoder: 'up',
        indexReads: 0,
        limitReads: 0,
        starts: [],
      },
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
      subtitleFiles: async (userId) => {
        if (world.subtitleFiles === 'unreadable')
          throw Object.assign(new Error("EACCES: scandir '/films/secret-folder'"), {
            code: 'EACCES',
          })
        return userId === 'ann' ? world.subtitleFiles : []
      },
      logger,
      transcode: {
        start: async (input) => {
          world.starts.push(input)
          if (world.transcoder === 'down') throw new Error('no provider')
          if (world.transcoder === 'busy')
            return { ok: false, reason: 'converter-busy', slots: SLOTS }
          if (world.transcoder === 'off')
            return { ok: false, reason: 'conversion-off', slots: null }
          // Every encoder is taken: a film whose picture is copied still starts.
          if (world.transcoder === 'encoders' && input.plan.rendition !== undefined)
            return { ok: false, reason: 'encoder-busy', slots: SLOTS }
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
        limits: async () => {
          world.limitReads += 1
          if (world.maxEncodes === 'unreadable') throw new Error('no provider')
          return { maxEncodes: world.maxEncodes }
        },
      },
    }
    streams = createMediaStreams(deps)
  })

  const open = (more: Partial<Parameters<MediaStreams['openStream']>[0]> = {}) =>
    streams.openStream({ itemId: 'm', clientId: 'phone', player: 'ios', caller: ANN, ...more })

  it('a film the player takes as it is starts nothing and reads nothing', async () => {
    world.file = fileOf('mp4', 'h264', 'aac')
    expect(await open()).toMatchObject({ delivery: 'original' })
    expect(world.starts).toEqual([])
    expect(world.indexReads).toBe(0)
    // Nor is the converter asked what it makes, of a film with no smaller picture to offer.
    expect(world.limitReads).toBe(0)
  })

  describe('a smaller picture (D1347)', () => {
    /** Full HD, 20 seconds, 1000 bytes: 400 bits a second, which rounds up to one kilobit. */
    const large = (container = 'mp4', audio = 'aac'): PlayableFile => {
      const file = fileOf(container, 'h264', audio)
      const [video, sound] = file.row.streams
      if (video === undefined || sound === undefined) throw new Error('no streams')
      return {
        ...file,
        row: { ...file.row, streams: [{ ...video, width: 1920, height: 1080 }, sound] },
      }
    }
    const OFFERS = [
      { quality: 'original', kbps: 1 },
      { quality: '720p', kbps: 4000 },
      { quality: '480p', kbps: 2000 },
      { quality: '360p', kbps: 1000 },
    ]

    it('every answer says what the title can be watched as, with what each takes', async () => {
      world.file = large()
      expect(await open()).toEqual({ delivery: 'original', qualities: OFFERS })
      world.file = fileOf('mkv', 'h264', 'dts')
      // A size that is not known offers no smaller one.
      expect(await open()).toMatchObject({
        ...{ delivery: 'stream', quality: 'original' },
        qualities: [{ quality: 'original', kbps: 1 }],
      })
    })

    it('asked for, it is planned as a rendition, with the sound made again', async () => {
      world.file = large()
      expect(await open({ quality: '480p', positionMs: 8000 })).toMatchObject({
        ...{ delivery: 'stream', cause: 'quality', quality: '480p', soundConverted: true },
        ...{ audioStream: 1, qualities: OFFERS },
      })
      expect(world.starts[0]?.plan).toMatchObject({
        ...{ rendition: '480p', videoStream: 0, audioStream: 1, convertSound: true },
        ...{ cause: 'quality', startSec: 8, segmentStartsSec: [0, 7, 14] },
        resolution: { width: 1920, height: 1080 },
      })
    })

    it('a film that is not larger is the film itself, and starts nothing', async () => {
      world.file = fileOf('mp4', 'h264', 'aac')
      expect(await open({ quality: '720p' })).toEqual({
        delivery: 'original',
        qualities: [{ quality: 'original', kbps: 1 }],
      })
      expect(world.starts).toEqual([])
    })

    it('automatic is the film itself until a line is measured that does not carry it', async () => {
      const heavy = large()
      world.file = { ...heavy, row: { ...heavy.row, durationMs: 1 } }
      world.stat = { size: 1000, mtimeMs: 7 }
      // 1000 bytes in a millisecond: 8000 kilobits a second.
      expect(await open()).toMatchObject({ delivery: 'original' })
      expect(await open({ bandwidthKbps: 50_000 })).toMatchObject({ delivery: 'original' })
      expect(world.starts).toEqual([])
      expect(await open({ bandwidthKbps: 7000 })).toMatchObject({
        ...{ delivery: 'stream', quality: '720p' },
      })
      expect(await open({ bandwidthKbps: 1600 })).toMatchObject({ quality: '360p' })
      expect(world.starts.map((start) => start.plan.rendition)).toEqual(['720p', '360p'])
    })

    it('a measured line changes nothing for a quality the person chose', async () => {
      world.file = large()
      expect(await open({ quality: 'original', bandwidthKbps: 1 })).toMatchObject({
        delivery: 'original',
      })
      expect(await open({ quality: '720p', bandwidthKbps: 1 })).toMatchObject({ quality: '720p' })
    })

    it('no encoder free is refused by name, with the numbers', async () => {
      world.file = large()
      world.transcoder = 'encoders'
      expect(await open({ quality: '360p' })).toEqual({
        ...{ delivery: 'refused', reason: 'encoder-busy', cause: 'quality' },
        slots: SLOTS,
      })
    })

    describe('automatic, when the smaller picture it chose cannot be had', () => {
      /** 8000 kilobits a second: a line of 7000 is given its 720p. */
      const heavy = (container = 'mp4', audio = 'aac'): PlayableFile => {
        const film = large(container, audio)
        return { ...film, row: { ...film.row, durationMs: 1 } }
      }
      const slow = { bandwidthKbps: 7000 }
      const made = () => world.starts.map((start) => start.plan.rendition ?? 'copy')
      const fallbacks = () =>
        logger.lines.filter(
          (line) => line.message === 'automatic: no smaller picture, decided again',
        )

      it.each([
        ['every encoder is taken', 'encoders', 'encoder-busy'],
        ['conversion is off', 'off', 'conversion-off'],
        ['the converter does not answer', 'down', 'converter-unavailable'],
      ] as const)('%s: the film itself, and the log says why', async (_, transcoder, reason) => {
        world.file = heavy()
        world.transcoder = transcoder
        expect(await open(slow)).toMatchObject({ delivery: 'original' })
        expect(made()).toEqual(['720p'])
        expect(fallbacks()).toMatchObject([
          { tags: { itemId: 'm' }, meta: { reason, quality: '720p', player: 'ios' } },
        ])
      })

      it('every encoder is taken: a film that needs its sound made is copied instead', async () => {
        world.file = heavy('mkv', 'dts')
        world.transcoder = 'encoders'
        expect(await open(slow)).toMatchObject({
          ...{ delivery: 'stream', quality: 'original', cause: 'container' },
        })
        expect(made()).toEqual(['720p', 'copy'])
      })

      it('the copy it falls back to is refused on its own merits', async () => {
        world.file = heavy('mkv', 'dts')
        world.transcoder = 'off'
        expect(await open(slow)).toMatchObject({
          ...{ delivery: 'refused', reason: 'conversion-off', cause: 'container' },
        })
        world.transcoder = 'down'
        expect(await open(slow)).toMatchObject({
          ...{ delivery: 'refused', reason: 'converter-unavailable', cause: 'container' },
        })
        expect(made()).toEqual(['720p', 'copy', '720p', 'copy'])
      })

      it('a film whose keyframes cannot be read is the film itself too', async () => {
        world.file = heavy()
        world.index = { ok: false, reason: 'unreadable' }
        expect(await open(slow)).toMatchObject({ delivery: 'original' })
        expect(fallbacks()).toMatchObject([{ meta: { reason: 'file-unreadable' } }])
      })

      it.each([
        'encoders',
        'off',
        'down',
      ] as const)('a quality the person named keeps its refusal (%s)', async (transcoder) => {
        world.file = heavy()
        world.transcoder = transcoder
        expect(await open({ quality: '720p', ...slow })).toMatchObject({
          ...{ delivery: 'refused', cause: 'quality' },
        })
        expect(made()).toEqual(['720p'])
        expect(fallbacks()).toEqual([])
      })
    })

    describe('a hub that makes no smaller picture', () => {
      it('offers none, and automatic is the film itself on any line', async () => {
        world.file = large()
        world.maxEncodes = 0
        expect(await open({ bandwidthKbps: 1 })).toEqual({
          delivery: 'original',
          qualities: [{ quality: 'original', kbps: 1 }],
        })
        expect(world.starts).toEqual([])
      })

      it('a limit that cannot be read is not "none": the offers stay, and the log says so', async () => {
        world.file = large()
        world.maxEncodes = 'unreadable'
        expect(await open()).toEqual({ delivery: 'original', qualities: OFFERS })
        expect(
          logger.lines.filter((line) => line.message.includes('could not be read')),
        ).toMatchObject([{ level: 'warn', tags: { itemId: 'm' } }])
      })
    })
  })

  it('hands the converter the plan, for the person of the session, and never a path', async () => {
    expect(await open({ positionMs: 8_500 })).toEqual({
      ...{ delivery: 'stream', streamId: 's1', url: `/addon/x/stream/${TOKEN}/index.m3u8` },
      ...{ renewEveryMs: 9, cause: 'container', soundConverted: true, audioStream: 1 },
      ...{ quality: 'original', qualities: [{ quality: 'original', kbps: 1 }] },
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

  describe('the subtitles of a stream', () => {
    const beside: SubtitleFile = {
      ...{ id: 'f1', path: '/real/secret-folder/a.it.srt', format: 'srt' },
      ...{ language: 'it', forced: false },
    }
    const withTracks = () => {
      world.file = fileOf('mkv', 'h264', 'aac')
      const row = world.file.row
      world.file = {
        path: PATH,
        row: { ...row, streams: [...row.streams, streamOf(2, 'subtitle', 'ass')] },
      }
      world.subtitleFiles = [beside]
    }

    it('are planned by name, and answered to the app with what each one is', async () => {
      withTracks()
      expect(await open()).toMatchObject({
        subtitles: [
          { name: 'Subtitles', fileId: null, forced: false },
          { name: 'Italian (file)', fileId: 'f1', forced: false },
        ],
      })
      expect(world.starts[0]?.plan.subtitles).toEqual([
        {
          ...{ name: 'Subtitles', language: null, forced: false },
          source: { kind: 'embedded', stream: 2, format: 'ass' },
        },
        {
          ...{ name: 'Italian (file)', language: 'it', forced: false },
          source: { kind: 'file', id: 'f1' },
        },
      ])
      // The plan and the log carry no path of a subtitle.
      expect(JSON.stringify([world.starts, logger.lines])).not.toContain('secret-folder')
    })

    it('tell the app the title the file gives a track, and name it with it for the player', async () => {
      withTracks()
      const row = world.file?.row
      if (row === undefined) throw new Error('no file')
      world.file = {
        path: PATH,
        row: {
          ...row,
          streams: [{ ...streamOf(3, 'subtitle', 'ass'), title: 'chs[AAA]' }, ...row.streams],
        },
      }
      expect(await open()).toMatchObject({
        subtitles: [
          { name: 'Subtitles · chs[AAA]', title: 'chs[AAA]' },
          { name: 'Subtitles', title: null },
          { name: 'Italian (file)', title: null },
        ],
      })
    })

    it('a file list that cannot be read costs the files, not the film', async () => {
      withTracks()
      world.subtitleFiles = 'unreadable'
      expect(await open()).toMatchObject({ delivery: 'stream' })
      expect(world.starts[0]?.plan.subtitles).toHaveLength(1)
      expect(logger.lines.map((line) => line.message)).toContain(
        'the subtitle files of a film could not be listed',
      )
    })

    it('a list that failed is said to be unknown, not empty, and no path is logged', async () => {
      withTracks()
      world.subtitleFiles = 'unreadable'
      expect(await streams.conversionSource({ itemId: 'm', userId: 'ann' })).toMatchObject({
        state: 'visible',
        subtitleFilesUnknown: true,
      })
      expect(logger.lines.map((line) => line.message)).toContain(
        'the subtitle files of a film could not be listed',
      )
      expect(JSON.stringify(logger.lines)).not.toContain('secret-folder')
      expect(JSON.stringify(logger.lines)).toContain('EACCES')
    })

    it('the converter learns where the files are only for whoever may see the title', async () => {
      withTracks()
      expect(await streams.conversionSource({ itemId: 'm', userId: 'ann' })).toMatchObject({
        subtitleFiles: [beside],
      })
      expect(await streams.conversionSource({ itemId: 'm', userId: 'bob' })).toEqual({
        state: 'hidden',
      })
      world.mayUse = false
      expect(await streams.conversionSource({ itemId: 'm', userId: 'ann' })).toEqual({
        state: 'hidden',
      })
    })
  })

  describe('what the plan says of the picture', () => {
    const planWith = async (more: Partial<LibraryStream>) => {
      world.file = fileOf('mkv', 'hevc', 'aac')
      const { row } = world.file
      const [picture, ...others] = row.streams
      if (picture === undefined) throw new Error('no picture')
      world.file = { path: PATH, row: { ...row, streams: [{ ...picture, ...more }, ...others] } }
      await streams.openStream({ itemId: 'm', clientId: 'phone-0001', player: 'ios', caller: ANN })
      return world.starts.at(-1)?.plan
    }

    it('its size and range, only when the probe read them', async () => {
      const hdr = await planWith({ width: 3840, height: 2160, bitDepth: 10, hdr: 'hdr10' })
      expect(hdr).toMatchObject({ resolution: { width: 3840, height: 2160 }, videoRange: 'PQ' })
      expect(await planWith({ bitDepth: 8 })).toMatchObject({ videoRange: 'SDR' })
      expect(await planWith({ bitDepth: 10, hdr: 'hlg' })).toMatchObject({ videoRange: 'HLG' })
      // Ten bits with no transfer named, and Dolby Vision, whose base may be any of the three.
      for (const unknown of [{ bitDepth: 10 }, { bitDepth: 10, hdr: 'dolby-vision' as const }]) {
        const plan = await planWith(unknown)
        expect(plan).not.toHaveProperty('videoRange')
        expect(plan).not.toHaveProperty('resolution')
      }
    })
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
