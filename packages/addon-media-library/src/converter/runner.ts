/**
 * One ffmpeg child that copies a stretch of a film to its standard output, or makes a smaller
 * picture of it (a rendition, D1347), as an async iteration of whole boxes. The reader sets the
 * pace: while it does not ask for the next piece nothing is read,
 * the pipe fills and the child waits. Leaving the iteration, or aborting it, kills the child, and
 * the iteration ends only once it is gone.
 */
import {
  buildFfmpegArgs,
  type FfmpegVideoPlan,
  Fmp4BoxSplitter,
  keyframesAt,
  type MediaRendition,
  type MediaTranscodePlan,
  mediaRenditionOf,
  RENDITION_THREADS,
  renditionAudioPlan,
  renditionFilter,
  renditionVideoPlan,
} from '@dominevo/types'
import {
  defaultFfmpegSpawn,
  type FfmpegSpawnFn,
  type SpawnedFfmpegProcess,
} from '@dominevo/types/node'
import {
  type FragmentTime,
  fragmentTimeOf,
  type PictureTrack,
  pictureTrackOf,
} from './fragment-time.js'

/** A child that says nothing for this long while it is being read is stuck. */
export const SILENT_CHILD_MS = 20_000
const FRAGMENT_MS = 500
/** One fragment is half a second of film: this is far above the fastest disc. */
const MAX_FRAGMENT_BYTES = 32 * 1024 * 1024
const STDERR_TAIL_CHARS = 2_000

export type FilmPiece =
  | { readonly kind: 'init'; readonly bytes: Uint8Array }
  /** `time` is `null` for a fragment that carries no picture. */
  | { readonly kind: 'fragment'; readonly bytes: Uint8Array; readonly time: FragmentTime | null }

export interface FilmJob {
  readonly path: string
  readonly plan: Pick<
    MediaTranscodePlan,
    'videoStream' | 'videoCodec' | 'audioStream' | 'convertSound'
  > &
    Partial<Pick<MediaTranscodePlan, 'rendition' | 'videoRange' | 'segmentStartsSec'>>
  /**
   * Seek here; `null`: from the first picture. A copy begins at a keyframe at or before it; a
   * rendition begins at the first picture at or after it.
   */
  readonly seekSec: number | null
}

/** A command line takes so much: further starts than these are not named (over twenty hours). */
export const KEYFRAMES_NAMED = 10_000

export interface RunnerDeps {
  readonly ffmpegPath: string
  readonly spawnFn?: FfmpegSpawnFn
  readonly silentMs?: number
}

/** The child ended badly, with what it said. */
export class ConverterFailed extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderrTail: string,
  ) {
    super(message)
    this.name = 'ConverterFailed'
  }
}

/**
 * The words of a smaller picture: its filter, and a keyframe where each later segment starts, so
 * that a child started anywhere cuts the film at the same pictures as every other.
 */
function renditionWords(job: FilmJob, rendition: MediaRendition): string[] {
  const { videoRange, segmentStartsSec = [] } = job.plan
  const from = job.seekSec ?? 0
  // The first picture is a keyframe by itself; a time already passed would cost one more each.
  const later = segmentStartsSec.filter((start) => start > from + 0.002).slice(0, KEYFRAMES_NAMED)
  return [
    ...['-vf', renditionFilter(rendition, videoRange === 'PQ' || videoRange === 'HLG')],
    ...(later.length === 0 ? [] : ['-force_key_frames', keyframesAt(later)]),
  ]
}

/** The picture is copied, unless the plan names a rendition: then it is made, by the one encoder. */
export function filmArgs(job: FilmJob): string[] {
  const { videoStream, videoCodec, audioStream, convertSound } = job.plan
  const rendition = job.plan.rendition === undefined ? null : mediaRenditionOf(job.plan.rendition)
  const video: FfmpegVideoPlan =
    rendition === null
      ? { kind: 'copy', ...(videoCodec === 'hevc' ? { codecTag: 'hvc1' as const } : {}) }
      : renditionVideoPlan(rendition, 'watched')
  return buildFfmpegArgs({
    logLevel: 'error',
    decodeHwAccel: null,
    input: {
      url: job.path,
      ...(job.seekSec === null ? {} : { startSec: job.seekSec }),
      ...(rendition === null
        ? {}
        : { exactStart: true, decodeThreadCount: RENDITION_THREADS.watched.decode }),
      // A file can name others, and addresses, for ffmpeg to open: only files, whatever it says.
      extraArgs: ['-protocol_whitelist', 'file'],
    },
    streamMaps: {
      video: `0:${String(videoStream)}`,
      audio: audioStream === null ? null : `0:${String(audioStream)}`,
    },
    video,
    audio:
      audioStream === null
        ? { kind: 'none' }
        : rendition !== null
          ? renditionAudioPlan(rendition)
          : convertSound
            ? {
                kind: 'encode',
                codec: 'aac',
                bitrateKbps: 192,
                channels: 2,
                sampleRateHz: 48_000,
                dropBeforeZero: true,
              }
            : { kind: 'copy', dropBeforeZero: true },
    threadCount: rendition === null ? 2 : RENDITION_THREADS.watched.encode,
    ...(rendition === null ? {} : { filterThreadCount: RENDITION_THREADS.watched.filter }),
    outputArgs: [
      ...(rendition === null ? [] : renditionWords(job, rendition)),
      ...['-map_metadata', '-1', '-map_chapters', '-1'],
    ],
    sink: {
      kind: 'stdout',
      container: 'mp4',
      fragmentMs: FRAGMENT_MS,
      cut: 'part',
      timeline: 'source',
    },
  })
}

export function spawnLowest(deps: RunnerDeps, args: readonly string[]): SpawnedFfmpegProcess {
  const spawnFn = deps.spawnFn ?? defaultFfmpegSpawn
  const stdio: ['ignore', 'pipe', 'pipe'] = ['ignore', 'pipe', 'pipe']
  return process.platform === 'win32'
    ? spawnFn(deps.ffmpegPath, args, { stdio })
    : spawnFn('nice', ['-n', '19', deps.ffmpegPath, ...args], { stdio })
}

export async function* readFilm(
  deps: RunnerDeps,
  job: FilmJob,
  signal: AbortSignal,
): AsyncGenerator<FilmPiece> {
  if (signal.aborted) return
  const child = spawnLowest(deps, filmArgs(job))
  const { stdout } = child
  let stderrTail = ''
  let silent = false
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARS)
  })
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => resolve(code))
    child.once('error', (error) => {
      stderrTail = error.message
      resolve(null)
    })
  })
  const kill = (): void => void child.kill('SIGKILL')
  signal.addEventListener('abort', kill, { once: true })
  const failed = async (message: string): Promise<ConverterFailed> => {
    kill()
    return new ConverterFailed(message, await exited, stderrTail.trim())
  }

  try {
    if (stdout === null) throw await failed('the converter has no output')
    const splitter = new Fmp4BoxSplitter({ maxUnitBytes: MAX_FRAGMENT_BYTES })
    let track: PictureTrack | null = null
    const chunks = stdout[Symbol.asyncIterator]()
    for (;;) {
      // Counted only while something is asked of the child: a reader that waits is not its silence.
      const timer = setTimeout(() => {
        silent = true
        kill()
      }, deps.silentMs ?? SILENT_CHILD_MS)
      const next = await chunks.next().finally(() => clearTimeout(timer))
      if (next.done === true || signal.aborted) break
      const chunk = typeof next.value === 'string' ? Buffer.from(next.value) : next.value
      for (const unit of splitter.push(chunk)) {
        if (unit.kind === 'init') {
          track = pictureTrackOf(unit.data)
          if (track === null) throw await failed('the converted stream has no picture')
          yield { kind: 'init', bytes: unit.data }
        } else if (track !== null) {
          const time = fragmentTimeOf(unit.data, track)
          yield { kind: 'fragment', bytes: unit.data, time }
        }
        if (signal.aborted) return
      }
      if (splitter.fault !== null) throw await failed(splitter.fault)
    }
    if (signal.aborted) return
    const code = await exited
    if (silent) throw await failed('the converter stopped answering')
    if (code !== 0) throw await failed('the converter failed')
  } finally {
    signal.removeEventListener('abort', kill)
    kill()
    await exited
  }
}
