/**
 * One ffmpeg child that makes the files of one job. It can be held (stopped where it is) and let go
 * again. Its words are answered without any path.
 */
import { buildOfflineCopyArgv, type OfflineCopyJob } from '@dominevo/types'
import type { SpawnedFfmpegProcess } from '@dominevo/types/node'
import { type RunnerDeps, spawnLowest } from '../runner.js'

/** A child that reports no progress for this long, while not held, is stuck. */
export const STUCK_CHILD_MS = 5 * 60_000
const STDERR_TAIL_CHARS = 1_000

export interface MakeOutcome {
  readonly ok: boolean
  readonly exitCode: number | null
  readonly words: string
}

export interface Making {
  /** Stop the child where it is; `false` when this system cannot. */
  hold(): boolean
  release(): void
  kill(): void
  /** How far the film was read, in seconds; `null` until it says. */
  readonly readSec: number | null
  readonly held: boolean
  readonly done: Promise<MakeOutcome>
}

export type Maker = (job: OfflineCopyJob) => Making

export interface MakerDeps extends RunnerDeps {
  readonly stuckMs?: number
  readonly platform?: NodeJS.Platform
}

const scrubbed = (words: string, job: OfflineCopyJob): string =>
  [job.path, job.video?.outputPath, ...job.subtitles.map((track) => track.outputPath)]
    .filter((path) => path !== undefined)
    .reduce((text, path) => text.replaceAll(path, '<file>'), words)
    .replaceAll(/\/[^\s:'"]+\/[^\s:'"]*/g, '<path>')
    .trim()

export function createMaker(deps: MakerDeps): Maker {
  const canHold = (deps.platform ?? process.platform) !== 'win32'
  return (job) => {
    const child: SpawnedFfmpegProcess = spawnLowest(deps, buildOfflineCopyArgv(job))
    let readSec: number | null = null
    let held = false
    let tail = ''
    let timer: NodeJS.Timeout | undefined
    const watch = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        tail = `${tail}\nno progress for too long`
        child.kill('SIGKILL')
      }, deps.stuckMs ?? STUCK_CHILD_MS)
      timer.unref()
    }
    watch()
    child.stdout?.on('data', (chunk: Buffer) => {
      const said = chunk.toString('utf8').match(/out_time_us=(\d+)/g)
      const last = said?.[said.length - 1]
      if (last !== undefined) readSec = Number(last.slice('out_time_us='.length)) / 1e6
      if (!held) watch()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      tail = (tail + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARS)
    })
    const done = new Promise<MakeOutcome>((resolve) => {
      const end = (exitCode: number | null): void => {
        clearTimeout(timer)
        resolve({ ok: exitCode === 0, exitCode, words: scrubbed(tail, job) })
      }
      child.once('exit', end)
      child.once('error', (error) => {
        tail = error.message
        end(null)
      })
    })
    return {
      hold: () => {
        if (!canHold || held) return held
        held = child.kill('SIGSTOP')
        if (held) clearTimeout(timer)
        return held
      },
      release: () => {
        if (!held) return
        held = false
        child.kill('SIGCONT')
        watch()
      },
      kill: () => void child.kill('SIGKILL'),
      get readSec() {
        return readSec
      },
      get held() {
        return held
      },
      done,
    }
  }
}
