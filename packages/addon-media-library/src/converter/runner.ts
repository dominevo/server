/**
 * One ffmpeg child that copies a stretch of a film to its standard output, as an async iteration of
 * whole boxes. The reader sets the pace: while it does not ask for the next piece nothing is read,
 * the pipe fills and the child waits. Leaving the iteration, or aborting it, kills the child, and
 * the iteration ends only once it is gone.
 */
import { buildFfmpegArgs, Fmp4BoxSplitter, type MediaTranscodePlan } from '@dominevo/types'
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
  >
  /** Seek here; the child begins at a keyframe at or before it. `null`: from the first picture. */
  readonly seekSec: number | null
}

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

/** The picture is always copied: no plan of this addon can name a video encoder. */
export function filmArgs(job: FilmJob): string[] {
  const { videoStream, videoCodec, audioStream, convertSound } = job.plan
  return buildFfmpegArgs({
    logLevel: 'error',
    decodeHwAccel: null,
    input: {
      url: job.path,
      ...(job.seekSec === null ? {} : { startSec: job.seekSec }),
      // A file can name others, and addresses, for ffmpeg to open: only files, whatever it says.
      extraArgs: ['-protocol_whitelist', 'file'],
    },
    streamMaps: {
      video: `0:${String(videoStream)}`,
      audio: audioStream === null ? null : `0:${String(audioStream)}`,
    },
    video: { kind: 'copy', ...(videoCodec === 'hevc' ? { codecTag: 'hvc1' as const } : {}) },
    audio:
      audioStream === null
        ? { kind: 'none' }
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
    threadCount: 2,
    outputArgs: ['-map_metadata', '-1', '-map_chapters', '-1'],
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
