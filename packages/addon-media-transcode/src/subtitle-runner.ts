/**
 * One ffmpeg child that writes the text of one stretch of a film's subtitle tracks into files. It
 * reads that stretch and no more, and is killed when its stream ends or it takes too long.
 */
import { buildSubtitleExtractArgv, type SubtitleExtractJob } from '@dominevo/types'
import { ConverterFailed, type RunnerDeps, spawnLowest } from './runner.js'

/** A stretch of a minute and a half that is not read in this long never will be. */
export const SUBTITLE_TIMEOUT_MS = 60_000
const STDERR_TAIL_CHARS = 2_000

export async function extractSubtitles(
  deps: RunnerDeps & { readonly timeoutMs?: number },
  job: SubtitleExtractJob,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return
  const child = spawnLowest(deps, buildSubtitleExtractArgv(job))
  let stderrTail = ''
  child.stdout?.resume()
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARS)
  })
  const kill = (): void => void child.kill('SIGKILL')
  signal.addEventListener('abort', kill, { once: true })
  const timer = setTimeout(kill, deps.timeoutMs ?? SUBTITLE_TIMEOUT_MS)
  try {
    const code = await new Promise<number | null>((resolve) => {
      child.once('exit', (exitCode) => resolve(exitCode))
      child.once('error', (error) => {
        stderrTail = error.message
        resolve(null)
      })
    })
    if (code !== 0 && !signal.aborted)
      throw new ConverterFailed('the subtitles could not be read', code, stderrTail.trim())
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', kill)
  }
}
