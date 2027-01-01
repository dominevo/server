import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import type { AddonApi, AddonContext, IScopedLogger, MediaTranscodePlan } from '@dominevo/types'

/** The build every node runs when the caller names it, else a developer's own (D622). */
export const FFMPEG = process.env['DOMINEVO_FFMPEG_PATH'] ?? 'ffmpeg'

export const ffmpeg = (args: readonly string[]): string =>
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })

export interface Film {
  readonly path: string
  readonly codec: 'h264' | 'hevc'
  /** Segment starts, from the real keyframes. */
  readonly starts: readonly number[]
  readonly durationSec: number
}

/** Presentation times of the pictures (every one, or the keyframes) of a file, in its own time. */
export function pictureTimes(path: string, keysOnly = false): number[] {
  const report = ffmpeg([
    ...['-copyts', '-i', path, '-map', '0:v:0', '-c', 'copy'],
    ...(keysOnly ? ['-bsf:v', 'noise=drop=not(key)'] : []),
    ...['-f', 'framecrc', '-'],
  ])
  const base = /#tb 0: (\d+)\/(\d+)/.exec(report)
  if (base === null) throw new Error('no time base in the packet report')
  return report
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => (Number(line.split(',')[2]) * Number(base[1])) / Number(base[2]))
    .sort((a, b) => a - b)
}

const PICTURE = {
  h264: ['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '3', '-g', '48'],
  hevc: [
    ...['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params'],
    'bframes=4:b-adapt=0:open-gop=1:keyint=48:min-keyint=24:log-level=error',
  ],
} as const

export function makeFilm(
  dir: string,
  codec: 'h264' | 'hevc',
  options: {
    readonly seconds?: number
    readonly minSegmentSec?: number
    readonly keys?: string
    readonly container?: 'mkv' | 'mp4'
    /** Kilobits of picture a second, for a film that must weigh something. */
    readonly kbps?: number
    readonly name?: string
    /** Pictures between two keyframes at most. */
    readonly gop?: number
  } = {},
): Film {
  const { seconds = 40, minSegmentSec = 4, keys, container = 'mkv', kbps } = options
  const path = join(dir, `${options.name ?? codec}.${container}`)
  const size = kbps === undefined ? '160x90' : '640x360'
  ffmpeg([
    ...['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=24000/1001:duration=${String(seconds)}`],
    ...['-f', 'lavfi', '-i', `sine=duration=${String(seconds)}`],
    ...(kbps === undefined ? [] : ['-vf', 'noise=alls=100:allf=t', '-b:v', `${String(kbps)}k`]),
    ...PICTURE[codec],
    ...(options.gop === undefined ? [] : ['-g', String(options.gop)]),
    ...(keys === undefined ? [] : ['-force_key_frames', keys]),
    ...['-c:a', 'ac3', '-shortest', path],
  ])
  const starts = [0]
  for (const key of pictureTimes(path, true))
    if (key - (starts.at(-1) ?? 0) >= minSegmentSec) starts.push(key)
  return { path, codec, starts, durationSec: seconds }
}

export function planOf(film: Film, more: Partial<MediaTranscodePlan> = {}): MediaTranscodePlan {
  const { size, mtimeMs } = statSync(film.path)
  return {
    videoStream: 0,
    videoCodec: film.codec,
    audioStream: 1,
    convertSound: true,
    segmentStartsSec: [...film.starts],
    durationSec: film.durationSec,
    startSec: 0,
    size,
    mtimeMs: Math.trunc(mtimeMs),
    cause: 'container',
    ...more,
  }
}

export interface LoggedLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly tags: Readonly<Record<string, string | number | undefined>>
  readonly meta: Readonly<Record<string, unknown>>
}

export type RecordingLogger = IScopedLogger & { readonly lines: LoggedLine[] }

export function recordingLogger(): RecordingLogger {
  const lines: LoggedLine[] = []
  const write =
    (level: LoggedLine['level']): IScopedLogger['info'] =>
    (message, extras) => {
      lines.push({ level, message, tags: extras?.tags ?? {}, meta: extras?.meta ?? {} })
    }
  const logger: RecordingLogger = {
    lines,
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** Real films through a real child: on a busy machine a test takes far longer than vitest's 5 s. */
export const REAL_FFMPEG = { timeout: 60_000 } as const

export async function until(what: () => boolean, message: string, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!what()) {
    if (Date.now() > deadline) throw new Error(`never happened: ${message}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/**
 * When every picture of a fragmented file is shown, straight from its boxes. ffmpeg's own reader
 * moves such a file to begin at 0 in decode order, which hides exactly the error looked for here.
 */
export function shownTimes(file: Buffer): number[] {
  interface Found {
    readonly type: string
    readonly body: Buffer
  }
  const inside = (data: Buffer): Found[] => {
    const found: Found[] = []
    for (let at = 0; at + 8 <= data.length; ) {
      const size = data.readUInt32BE(at)
      if (size < 8) throw new Error('a box this reader does not know')
      found.push({
        type: data.toString('latin1', at + 4, at + 8),
        body: data.subarray(at + 8, at + size),
      })
      at += size
    }
    return found
  }
  const one = (data: Buffer, type: string): Buffer => {
    const box = inside(data).find((candidate) => candidate.type === type)
    if (box === undefined) throw new Error(`no ${type} box`)
    return box.body
  }
  const moov = one(file, 'moov')
  const track = inside(moov)
    .filter((box) => box.type === 'trak')
    .find((box) => one(one(box.body, 'mdia'), 'hdlr').toString('latin1', 8, 12) === 'vide')
  if (track === undefined) throw new Error('no picture')
  const id = one(track.body, 'tkhd').readUInt32BE(12)
  const timescale = one(one(track.body, 'mdia'), 'mdhd').readUInt32BE(12)

  const times: number[] = []
  for (const { type, body } of inside(file)) {
    if (type !== 'moof') continue
    for (const traf of inside(body).filter((box) => box.type === 'traf')) {
      const tfhd = one(traf.body, 'tfhd')
      if (tfhd.readUInt32BE(4) !== id) continue
      const headFlags = tfhd.readUInt32BE(0) & 0xffffff
      const defaultLength = headFlags & 0x8 ? tfhd.readUInt32BE(8 + (headFlags & 0x2 ? 4 : 0)) : 0
      let decode = Number(one(traf.body, 'tfdt').readBigUInt64BE(4))
      for (const run of inside(traf.body).filter((box) => box.type === 'trun')) {
        const flags = run.body.readUInt32BE(0) & 0xffffff
        let at = 8 + (flags & 0x1 ? 4 : 0) + (flags & 0x4 ? 4 : 0)
        for (let left = run.body.readUInt32BE(4); left > 0; left -= 1) {
          const length = flags & 0x100 ? run.body.readUInt32BE(at) : defaultLength
          at += (flags & 0x100 ? 4 : 0) + (flags & 0x200 ? 4 : 0) + (flags & 0x400 ? 4 : 0)
          times.push((decode + (flags & 0x800 ? run.body.readInt32BE(at) : 0)) / timescale)
          at += flags & 0x800 ? 4 : 0
          decode += length
        }
      }
    }
  }
  return times.sort((a, b) => a - b)
}

/** What outlives a restart of the addon, and what its host tells it. */
export interface AddonWorld {
  readonly dataDir: string
  /** The addon's own settings row. */
  store: Record<string, unknown>
  ffmpegPath: string
  /** Set: the binary cannot be had, and asking for it fails with this. */
  ffmpegFault?: string
  /** Set: the plane cannot be served, and serving it fails with this. */
  serveFault?: string
  /** Called when the addon serves its plane. */
  onServe: () => void
  /** What the runner of a node answers; the node asked is in the call's own options. */
  detection?: (options: unknown) => Promise<unknown>
}

/**
 * TYPE BOUNDARY: `AddonApi` is the generated client of every capability. The addon calls two methods
 * of it; any other fails at the call, by name.
 */
const apiStub = (stub: Readonly<Record<string, unknown>>): AddonApi => stub as unknown as AddonApi

const unavailable = (what: string): never => {
  throw new Error(`${what} is not available in this test`)
}

export function addonContext(world: AddonWorld): {
  readonly context: AddonContext
  readonly logger: RecordingLogger
} {
  const logger = recordingLogger()
  const nothing = async (): Promise<Record<string, unknown>> => ({})
  const ignored = async (): Promise<void> => undefined
  const refuse = async (): Promise<never> => unavailable('the device factory')
  const context: AddonContext = {
    id: 'media-transcode',
    logger,
    debug: () => undefined,
    eventBus: { emit: () => undefined, subscribe: () => () => undefined, getRecent: () => [] },
    addonConfig: {},
    dataDir: world.dataDir,
    nodeDataDir: world.dataDir,
    kernel: {
      devices: {
        ...{ create: refuse, allocateDeviceId: refuse, loadConfig: refuse, setName: refuse },
        ...{ persistInitialConfig: refuse, setLocation: refuse, setDisabled: refuse },
        ...{ register: refuse, remove: refuse, decommission: refuse, applyDerivedSpec: refuse },
        ...{ getAll: refuse, getChildren: refuse },
        createContext: () => unavailable('the device factory'),
      },
    },
    settings: {
      readAddonStore: async () => ({ ...world.store }),
      writeAddonStore: async (patch) => {
        world.store = { ...world.store, ...patch }
      },
      ...{ readDeviceStore: nothing, readDeviceRuntimeState: nothing, getSection: nothing },
      ...{ writeDeviceStore: ignored, clearDeviceStore: ignored, setSection: ignored },
      ...{ writeDeviceRuntimeState: ignored, clearDeviceRuntimeState: ignored },
      readDeviceStoreBatch: async () => new Map(),
      listDeviceStoreIds: async () => [],
    },
    api: apiStub({
      pipelineRunner: {
        getAllCameraMetrics: {
          query: async (_input: undefined, options: unknown) =>
            world.detection?.(options) ?? unavailable('detection'),
        },
      },
      mediaLibrary: {
        conversionSource: {
          query: async () => ({ state: 'visible', path: '/films/a.mkv', size: 5, mtimeMs: 1 }),
        },
      },
    }),
    deps: {
      ensureBinary: async () => unavailable('ensureBinary'),
      ensureFfmpeg: async () => {
        if (world.ffmpegFault !== undefined) throw new Error(world.ffmpegFault)
        return world.ffmpegPath
      },
      ensurePython: async () => null,
      installPythonPackages: ignored,
      installPythonRequirements: ignored,
      getDepsDir: () => world.dataDir,
    },
    dataPlane: {
      serve: async ({ prefix }) => {
        if (world.serveFault !== undefined) throw new Error(world.serveFault)
        world.onServe()
        return { prefix, baseUrl: 'http://127.0.0.1:0', dispose: ignored }
      },
      proxy: async () => unavailable('dataPlane.proxy'),
    },
    getNativeProvider: () => unavailable('getNativeProvider'),
    fetchDevice: async () => unavailable('fetchDevice'),
    useCapability: () => unavailable('useCapability'),
    acquireCapability: async () => unavailable('acquireCapability'),
    onCapabilityStateChange: () => () => undefined,
    addDisposer: () => () => undefined,
  }
  return { context, logger }
}
